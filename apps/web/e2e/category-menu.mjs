// Category menu regression on the guest takeaway page, with a synthetic menu (no backend or login needed):
// STAFF_URL=http://localhost:3055 NODE_PATH=/path/to/playwright-core/node_modules node e2e/category-menu.mjs
// Optional CHROME=/usr/bin/google-chrome. The POS, table QR and kiosk menus use the same component.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const base = process.env.STAFF_URL ?? 'http://localhost:3055';
const names = ['Soups', 'Starters', 'A very long category name that must not push anything off the screen', 'Mains', 'Breads', 'Rice', 'Desserts', 'Drinks'];
const image = (w, h) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"/>`);
const item = (id, name, over = {}) => ({
  id, name, description: null, imageUrl: null, price: '100', taxRatePercent: '0', pausedUntil: null, isVeg: true, modifierGroups: [], ...over,
});
const menu = {
  open: true, reason: null, restaurantName: 'Test', branchName: 'Main', logoUrl: null, currency: 'INR', country: 'IN', timezone: 'Asia/Kolkata',
  taxMode: 'INCLUSIVE', taxLabel: 'GST', splitGst: true, pricesBeforeTax: true, collectsGst: true, minOrderAmount: 0, payment: { methods: [], test: false }, services: { dineIn: false, takeaway: true },
  categories: [
    ...names.map((name, c) => ({
      id: `c${c}`, name,
      // The last categories are too short to ever scroll up to the bar.
      items: Array.from({ length: c > 5 ? 1 : 9 }, (_, i) => item(`i${c}-${i}`, `${name.slice(0, 10)} dish ${i}`, {
        imageUrl: [image(900, 300), image(300, 900), '/api/uploads/missing.webp', null][i % 4], isVeg: i % 2 === 0,
      })),
    })),
    { id: 'empty', name: 'Empty', items: [] },
  ],
};
menu.categories[3].items.push(item('sold', 'Sold out special', { pausedUntil: new Date(Date.now() + 3_600_000).toISOString() }));
menu.categories[4].items.push(item('sp', 'Garlic special'));

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
try {
  for (const viewport of [{ width: 360, height: 740 }, { width: 1440, height: 900 }]) {
    const page = await (await browser.newContext({ viewport, locale: 'en-US' })).newPage();
    await page.route('**/api/v1/public/takeaway/menu', (route) => route.fulfill({ json: menu }));
    await page.goto(`${base}/takeaway`);
    const bar = page.getByRole('navigation', { name: 'Categories' });
    const active = () => bar.locator('[aria-current=true]').innerText();
    const sections = page.locator('[data-menu-section]');
    await sections.first().waitFor();

    assert.deepEqual(await bar.getByRole('button').allInnerTexts(), names, 'one button per category that has dishes, in order');
    assert.equal(await sections.count(), names.length);
    assert.equal(await active(), 'Soups');
    const outside = await page.evaluate(() => [...document.querySelectorAll('nav, input[type=search], [data-menu-section] li')]
      .filter((el) => el.getBoundingClientRect().right > innerWidth + 1).length);
    assert.equal(outside, 0, 'nothing is pushed off the screen');
    const pictures = await sections.locator('.aspect-square').evaluateAll((els) => els.map((el) => [el.offsetWidth, el.offsetHeight, getComputedStyle(el.querySelector('img') ?? el).objectFit]));
    assert.ok(pictures.every(([w, h]) => Math.abs(w - h) <= 1), 'every picture box is square');
    assert.ok(pictures.some(([, , fit]) => fit === 'contain') && pictures.every(([, , fit]) => fit !== 'cover'), 'pictures are never cropped');

    // A tap highlights only its target, also when the page cannot scroll far enough to bring it to the bar.
    for (const name of ['Mains', 'Starters', 'Drinks', 'Desserts']) {
      await page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label=Categories]');
        window.seen = new Set();
        window.watcher?.disconnect();
        window.watcher = new MutationObserver(() => window.seen.add(nav.querySelector('[aria-current=true]').textContent));
        window.watcher.observe(nav, { subtree: true, attributes: true, attributeFilter: ['aria-current'] });
      });
      await bar.getByRole('button', { name, exact: true }).click();
      await page.waitForTimeout(1300);
      assert.deepEqual(await page.evaluate(() => [...window.seen]), [name], `only ${name} is highlighted on the way`);
      const heading = await page.getByRole('heading', { level: 2, name: new RegExp(`^${name}`) }).boundingBox();
      const box = await bar.boundingBox();
      assert.ok(heading.y >= box.y + box.height && heading.y < viewport.height, `${name} heading is visible below the bar`);
    }

    // Scrolling by hand walks through every category, and the bar follows.
    await sections.first().evaluate((el) => el.parentElement.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.mouse.move(150, 450);
    const visited = [];
    for (let end = false; !end;) {
      await page.mouse.wheel(0, 90);
      await page.waitForTimeout(20);
      const now = await active();
      if (visited.at(-1) !== now) visited.push(now);
      end = await sections.first().evaluate((el) => el.parentElement.scrollTop >= el.parentElement.scrollHeight - el.parentElement.clientHeight - 1);
    }
    assert.deepEqual(visited, names);
    await page.waitForTimeout(600);
    const chip = await bar.locator('[aria-current=true]').boundingBox();
    assert.ok(chip.x >= 0 && chip.x + chip.width <= viewport.width, 'the active category is scrolled into view');

    // Search spans categories, keeps only matching headings, and clearing brings the whole menu back.
    const search = page.getByRole('searchbox');
    await search.fill('special');
    await page.waitForTimeout(300);
    assert.deepEqual(await bar.getByRole('button').allInnerTexts(), ['Mains', 'Breads']);
    assert.ok(await page.getByRole('button', { name: 'Add Sold out special' }).isDisabled());
    await page.getByRole('button', { name: 'Add Garlic special' }).click();
    assert.match(await page.getByRole('button', { name: 'Add Garlic special' }).innerText(), /×1/);
    await search.fill('nothing like this');
    await page.getByText('No results for').waitFor();
    await page.getByRole('button', { name: 'Clear search' }).last().click();
    await page.waitForTimeout(300);
    assert.equal(await sections.count(), names.length);
    assert.equal(await active(), 'Soups');
    await page.close();
  }
  console.log('category menu: OK');
} finally {
  await browser.close();
}
