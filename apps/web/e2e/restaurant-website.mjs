// RestroFlow: renders the public restaurant website at "/" from mocked public API answers, so it
// needs a running web app but no particular data in the backend:
//   STAFF_URL=http://localhost:3055 CHROME=/opt/pw-browsers/chromium NODE_PATH=... node e2e/restaurant-website.mjs
// Checks: every section and its empty state, real data in every section, the closure banner,
// thumbnails in grids, no internal file paths, no software-marketing or sign-up content, and a
// separate Staff login entry.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const base = process.env.STAFF_URL ?? 'http://localhost:3055';
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox'] });

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const plus = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const empty = {
  name: 'Test Kitchen', logoUrl: null, heroImageUrl: null, tagline: null, about: null,
  address: { line1: null, line2: null, city: null, region: null, postalCode: null, country: null },
  phone: null, email: null, location: null, directions: null, socialLinks: {},
  reservationsNote: null, takeawayNote: null, timezone: 'Asia/Kolkata', currency: 'INR',
  openingHours: [], specialHours: [], closures: [], openNow: null, foodPhotos: [], gallery: [],
};
const full = {
  ...empty,
  logoUrl: '/api/uploads/11111111-1111-1111-1111-111111111111.png',
  heroImageUrl: '/api/uploads/22222222-2222-2222-2222-222222222222.webp',
  tagline: 'Wood-fired breads and slow curries',
  about: 'We opened in 1998.\n\nEverything is cooked to order.',
  address: { line1: '12 Market Road', line2: null, city: 'Pune', region: 'Maharashtra', postalCode: '411001', country: 'India' },
  phone: '+91 20 5555 0101', email: 'hello@example.test',
  location: { latitude: 18.5204, longitude: 73.8567 }, directions: 'Opposite the clock tower.',
  socialLinks: { instagram: 'https://instagram.com/example' },
  reservationsNote: 'Tables for up to 12.', takeawayNote: 'Ready in 20 minutes.',
  openingHours: [{ dayOfWeek: 3, opensAt: '12:00', closesAt: '15:00' }, { dayOfWeek: 3, opensAt: '19:00', closesAt: '23:00' }],
  specialHours: [{ date: plus(10), closed: false, opensAt: '18:00', closesAt: '22:00', note: 'Festival dinner' }],
  closures: [{ startsOn: today, endsOn: plus(3), note: 'Renovation' }, { startsOn: plus(20), endsOn: plus(21), note: null }],
  openNow: false,
  foodPhotos: [{ id: 'f1', url: '/api/uploads/33333333-3333-3333-3333-333333333333.webp', thumbnailUrl: '/api/uploads/33333333-3333-3333-3333-333333333333-thumb.webp', caption: 'Paneer tikka', altText: 'Paneer tikka on a plate' }],
  gallery: [{ id: 'g1', url: '/api/uploads/44444444-4444-4444-4444-444444444444.webp', thumbnailUrl: null, caption: null, altText: 'Dining room' }],
};
const menu = {
  currency: 'INR',
  categories: [{ id: 'c1', name: 'Mains', items: [
    { id: 'i1', name: 'Dal makhani', description: 'Black lentils, slow cooked.', price: '320.00', imageUrl: '/api/uploads/55555555-5555-5555-5555-555555555555.webp', thumbnailUrl: '/api/uploads/55555555-5555-5555-5555-555555555555-thumb.webp', isVeg: true, availableFrom: null, availableTo: null },
    { id: 'i2', name: 'Lunch thali', description: null, price: '250.00', imageUrl: null, thumbnailUrl: null, isVeg: false, availableFrom: '12:00', availableTo: '15:00' },
  ] }],
};

async function open(profile, menuBody, width = 1280) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.route('**/api/v1/auth/setup-status', (r) => r.fulfill({ json: { isSetup: true, signupOpen: false } }));
  await page.route('**/api/v1/public/restaurant', (r) => r.fulfill({ json: profile }));
  await page.route('**/api/v1/public/restaurant/menu', (r) => r.fulfill({ json: menuBody }));
  await page.route('**/api/uploads/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.route('**/_next/image**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.goto(`${base}/`);
  await page.getByRole('heading', { level: 1, name: profile.name }).waitFor();
  return page;
}

function assertNoMarketing(raw) {
  // The licence credit in the footer ("based on OrderRestro (AGPL-3.0)") is required attribution, not marketing.
  const text = raw.replace(/based on OrderRestro \(AGPL-3\.0\)/i, '');
  for (const word of [/pricing/i, /free trial/i, /subscription/i, /sign up/i, /register your restaurant/i, /OrderRestro/]) {
    assert.doesNotMatch(text, word, `no marketing or sign-up text (${word})`);
  }
}

try {
  // 1. Nothing configured yet: every section shows its empty state, nothing is invented.
  {
    const page = await open(empty, { currency: 'INR', categories: [] });
    const text = await page.locator('main').innerText();
    for (const s of ['Our story will be shared here soon.', 'Our menu will appear here soon.', 'Photos will be added soon.', 'Opening hours will be published soon.', 'Our address will be published soon.', 'Contact details will be published soon.']) {
      assert.ok(text.includes(s), `empty state: ${s}`);
    }
    assert.equal(await page.getByText('Open now').count(), 0, 'no open/closed badge without hours');
    assert.equal(await page.getByRole('status').count(), 0, 'no closure banner');
    assertNoMarketing(await page.locator('body').innerText());
    await page.close();
  }

  // 2. Everything configured, on desktop and phone widths.
  for (const width of [1280, 390]) {
    const page = await open(full, menu, width);
    const body = await page.locator('body').innerText();
    const main = await page.locator('main').innerText();
    for (const s of ['Wood-fired breads and slow curries', 'We opened in 1998.', 'Everything is cooked to order.', 'Dal makhani', 'Black lentils, slow cooked.', 'Served 12:00–15:00', 'Prices include tax.', 'Paneer tikka', '12 Market Road', 'Opposite the clock tower.', 'Tables for up to 12.', 'Ready in 20 minutes.', 'hello@example.test', 'Festival dinner', 'Temporary closures', 'Renovation']) {
      assert.ok(main.includes(s), `shows: ${s} (${width}px)`);
    }
    assert.match(await page.getByRole('status').innerText(), /temporarily closed until .*Renovation/, 'closure banner');
    assert.ok(main.includes('Closed now'), 'closed badge');
    assert.match(main, /Wednesday\s+12:00–15:00, 19:00–23:00/, 'weekly hours');
    assert.match(main, /Monday\s+Closed/, 'day off');
    // Grids use thumbnails; the full picture is used when there is none.
    const srcs = await page.locator('main img').evaluateAll((els) => els.map((e) => decodeURIComponent(e.getAttribute('src') ?? '')));
    assert.ok(srcs.some((s) => s.includes('33333333-3333-3333-3333-333333333333-thumb.webp')), 'food photo thumbnail');
    assert.ok(srcs.some((s) => s.includes('55555555-5555-5555-5555-555555555555-thumb.webp')), 'menu thumbnail');
    assert.ok(srcs.some((s) => s.includes('44444444-4444-4444-4444-444444444444.webp')), 'gallery full picture without thumbnail');
    assert.ok(!srcs.some((s) => s.includes('internal-files')), 'no internal files');
    // Directions and calls.
    assert.match(await page.getByRole('link', { name: 'Get directions' }).getAttribute('href'), /destination=18\.5204%2C73\.8567/);
    assert.equal(await page.locator('a[href="tel:+912055550101"]').count() >= 1, true, 'call link');
    assert.equal(await page.getByRole('link', { name: 'Instagram' }).getAttribute('href'), 'https://instagram.com/example');
    // Staff login is a separate entry that leads to the staff app.
    const staff = page.getByRole('link', { name: 'Staff login' }).first();
    assert.equal(await staff.getAttribute('href'), '/login');
    assertNoMarketing(body);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/website-${width}.png`, fullPage: true });
    await page.close();
  }

  // 3. The API failing shows a retry, never a broken page, and keeps the Staff login reachable.
  {
    const page = await browser.newPage();
    await page.route('**/api/v1/auth/setup-status', (r) => r.fulfill({ json: { isSetup: true, signupOpen: false } }));
    await page.route('**/api/v1/public/restaurant', (r) => r.fulfill({ status: 500, json: {} }));
    await page.goto(`${base}/`);
    await page.getByRole('button', { name: 'Try again' }).waitFor({ timeout: 20000 });
    assert.equal(await page.getByRole('link', { name: 'Staff login' }).getAttribute('href'), '/login');
    await page.close();
  }
  console.log('restaurant-website: OK');
} finally {
  await browser.close();
}
