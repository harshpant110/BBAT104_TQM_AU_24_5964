// RestroFlow: renders the public restaurant website from mocked public API answers. Start the web app without a
// backend, so the first render has no restaurant of its own and every answer comes from here:
//   BACKEND_URL=http://127.0.0.1:9 PORT=3056 HOSTNAME=127.0.0.1 node .next/standalone/apps/web/server.js
//   STAFF_URL=http://127.0.0.1:3056 CHROME=/opt/pw-browsers/chromium NODE_PATH=... node e2e/restaurant-website.mjs
// Checks: every page and its empty state, real data on every page, the closure banner, thumbnails in
// grids, no internal file paths, no software marketing, a separate Staff login entry, and that ordering
// asks a signed-out visitor to sign in and never offers a list of tables.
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
  foodPhotos: [{ id: 'f1', url: '/api/uploads/33333333-3333-3333-3333-333333333333.webp', thumbnailUrl: '/api/uploads/33333333-3333-3333-3333-333333333333-thumb.webp', caption: 'Paneer tikka', altText: 'Paneer tikka on a plate' }, { id: 'f2', url: '/api/uploads/66666666-6666-6666-6666-666666666666.webp', thumbnailUrl: null, caption: null, altText: 'Naan' }],
  gallery: [{ id: 'g1', url: '/api/uploads/44444444-4444-4444-4444-444444444444.webp', thumbnailUrl: null, caption: null, altText: 'Dining room' }],
};
const menu = {
  currency: 'INR',
  categories: [{ id: 'c1', name: 'Mains', items: [
    { id: 'i1', name: 'Dal makhani', description: 'Black lentils, slow cooked.', price: '320.00', imageUrl: '/api/uploads/55555555-5555-5555-5555-555555555555.webp', thumbnailUrl: '/api/uploads/55555555-5555-5555-5555-555555555555-thumb.webp', isVeg: true, availableFrom: null, availableTo: null, options: [{ name: 'Size', required: true, choices: [{ name: 'Half', price: 0 }, { name: 'Full', price: 120 }] }] },
    { id: 'i2', name: 'Lunch thali', description: null, price: '250.00', imageUrl: null, thumbnailUrl: null, isVeg: false, availableFrom: '12:00', availableTo: '15:00', options: [] },
  ] }],
};

async function open(profile, menuBody, width = 1280, path = '/') {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.route('**/api/v1/auth/setup-status', (r) => r.fulfill({ json: { isSetup: true, signupOpen: false } }));
  await page.route('**/api/v1/public/restaurant', (r) => r.fulfill({ json: profile }));
  await page.route('**/api/v1/public/restaurant/menu', (r) => r.fulfill({ json: menuBody }));
  await page.route('**/api/v1/customer/session', (r) => r.fulfill({ json: { customer: null } }));
  await page.route('**/api/uploads/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.route('**/_next/image**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }));
  await page.goto(`${base}${path}`);
  await page.locator('main').getByRole('heading', { level: 1 }).waitFor();
  return page;
}

function assertNoMarketing(raw) {
  // The licence credit in the footer ("Based on OrderRestro by … (AGPL-3.0)") is required attribution, not marketing.
  const text = raw.replace(/based on OrderRestro by [\w ]+ \(AGPL-3\.0\)/i, '');
  for (const word of [/pricing/i, /free trial/i, /subscription/i, /sign up/i, /register your restaurant/i, /OrderRestro/]) {
    assert.doesNotMatch(text, word, `no marketing or sign-up text (${word})`);
  }
}

const PAGES = {
  '/': {
    empty: ['Our story will be shared here soon.', 'Our menu will appear here soon.', 'Opening hours will be published soon.', 'Our address will be published soon.', 'Contact details will be published soon.'],
    full: ['Test Kitchen', 'Wood-fired breads and slow curries', 'We opened in 1998.', 'Dal makhani', 'Paneer tikka', '12 Market Road', 'Closed now'],
  },
  '/our-menu': { empty: ['Our menu will appear here soon.'], full: ['Prices include tax.', 'Mains', 'Dal makhani', 'Black lentils, slow cooked.', 'Lunch thali', 'Served 12:00–15:00', 'Options available'] },
  '/about': { empty: ['Our story will be shared here soon.', 'Photos will be added soon.'], full: ['We opened in 1998.', 'Everything is cooked to order.', 'Paneer tikka'] },
  '/contact': {
    empty: ['Opening hours will be published soon.', 'Our address will be published soon.', 'Contact details will be published soon.'],
    full: ['12 Market Road', 'Opposite the clock tower.', 'Tables for up to 12.', 'Ready in 20 minutes.', 'hello@example.test', 'Festival dinner', 'Temporary closures', 'Renovation'],
  },
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const images = (page) => page.locator('main img').evaluateAll((els) => els.map((e) => decodeURIComponent(e.getAttribute('src') ?? '')));

try {
  // 1. Nothing configured yet: every page shows its empty state, nothing is invented.
  await Promise.all(Object.entries(PAGES).map(async ([path, want]) => {
    const page = await open(empty, { currency: 'INR', categories: [] }, 1280, path);
    for (const s of want.empty) await page.locator('main').getByText(s).first().waitFor();
    assert.equal(await page.getByText('Open now').count(), 0, `${path}: no open/closed badge without hours`);
    assert.equal(await page.getByText('temporarily closed').count(), 0, `${path}: no closure banner`);
    assertNoMarketing(await page.locator('body').innerText());
    await page.close();
  }));

  // 2. Everything configured, on desktop, tablet and phone widths.
  for (const width of [1280, 820, 390]) {
    await Promise.all(Object.entries(PAGES).map(async ([path, want]) => {
      const page = await open(full, menu, width, path);
      for (const s of want.full) await page.locator('main').getByText(s).first().waitFor();
      assert.match(await page.getByText(/temporarily closed until/).innerText(), /Renovation/, `${path}: closure banner`);
      assert.ok((await overflow(page)) <= 0, `${path}: no sideways scrolling at ${width}px`);
      const srcs = await images(page);
      assert.ok(!srcs.some((s) => s.includes('internal-files')), 'no internal files');
      // Small pictures use thumbnails; the full picture is used when there is none and for a large one.
      if (path === '/about') {
        assert.ok(srcs.some((s) => s.includes('33333333-3333-3333-3333-333333333333-thumb.webp')), 'food photo thumbnail');
        assert.ok(srcs.some((s) => s.includes('44444444-4444-4444-4444-444444444444.webp')), 'gallery full picture without thumbnail');
      }
      if (path === '/our-menu') {
        assert.ok(srcs.some((s) => s.includes('55555555-5555-5555-5555-555555555555-thumb.webp')), 'menu thumbnail');
        await page.getByRole('button', { name: /Dal makhani/ }).click();
        const dish = await page.getByRole('dialog').innerText();
        for (const s of ['Dal makhani', 'Size', 'Half', 'Full']) assert.ok(dish.includes(s), `dish details: ${s}`);
        await page.keyboard.press('Escape');
      }
      if (path === '/contact') {
        const main = await page.locator('main').innerText();
        assert.match(main, /Wednesday\s+12:00–15:00, 19:00–23:00/, 'weekly hours');
        assert.match(main, /Monday\s+Closed/, 'day off');
        assert.match(await page.locator('main').getByRole('link', { name: 'Get directions' }).getAttribute('href'), /destination=18\.5204%2C73\.8567/);
        assert.ok((await page.locator('a[href="tel:+912055550101"]').count()) >= 1, 'call link');
      }
      assert.equal(await page.getByRole('link', { name: 'Instagram' }).getAttribute('href'), 'https://instagram.com/example');
      // Staff login is a separate entry that leads to the staff app.
      assert.equal(await page.getByRole('link', { name: 'Staff login' }).first().getAttribute('href'), '/login');
      assertNoMarketing(await page.locator('body').innerText());
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/website-${width}-${path.slice(1) || 'home'}.png`, fullPage: true });
      await page.close();
    }));
  }

  // 3. Ordering starts with signing in; dine-in then sends people to the code on their table.
  {
    const page = await open(full, menu, 390, '/order-online');
    await page.route('**/api/v1/public/takeaway', (r) => r.fulfill({ json: { open: true, currency: 'INR', categories: [], payment: { methods: ['UPI', 'CARD'], test: false } } }));
    for (const way of ['Dine-in', 'Takeaway']) {
      await page.getByText(way, { exact: true }).click();
      await page.getByRole('heading', { name: 'Sign in to order' }).waitFor();
      assert.match(await page.locator('main').getByRole('link', { name: 'Sign in' }).getAttribute('href'), /^\/account\/login\?next=/, way);
    }
    await page.route('**/api/v1/customer/session', (r) => r.fulfill({ json: { customer: { name: 'Asha', phone: '+919800000000', email: null } } }));
    await page.reload();
    await page.getByText('Dine-in', { exact: true }).click();
    await page.getByText('Scan the code on your table').waitFor();
    assert.equal(await page.locator('main select, main [role=listbox]').count(), 0, 'no list of tables to choose from');
    await page.close();
  }

  // 4. The API failing shows a retry, never a broken page, and keeps the Staff login reachable.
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
