import { expect, type Page, test } from "@playwright/test";
import { apiOf, look, mine, signIn, visit } from "./people";

/* One browser, one address, several people: each tab has its own sign-in, see server/people/tabs.py. */
test("tabs: an Owner, a Manager, a Cashier and a Chef side by side in one browser", async ({ browser, baseURL }) => {
  const { page: owner, problems } = await visit(browser, "desktop", "/");
  const context = owner.context();
  const asked: string[] = [];
  context.on("request", (request) => asked.push(request.url()));
  const newTab = async (path = "/") => {
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(error.message));
    await page.goto(path);
    return page;
  };
  const landing = async (page: Page) => {
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByRole("banner").getByRole("link", { name: "Staff login" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Neem & Clay" })).toBeVisible();
  };
  const who = (page: Page, api: string) => page.evaluate(async (api) => (await (await fetch(`${api}session`)).json()).me?.username ?? null, api);
  const enter = async (page: Page, username: string) => {
    await landing(page);
    await page.getByRole("banner").getByRole("link", { name: "Staff login" }).click();
    await signIn(page, username);
    await expect(page.getByRole("heading", { level: 1, name: /workspace$/ })).toBeVisible();
  };

  const tabs: Record<string, { page: Page; title: string; name: string }> = {};
  const all = async (people = Object.keys(tabs)) => {
    for (const username of people) {
      const { page, title, name } = tabs[username]!;
      await page.bringToFront();
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole("banner").getByRole("button", { name })).toBeVisible();
      expect(await who(page, await apiOf(page))).toBe(username);
    }
  };

  await test.step("Each opens the first page in a tab of their own and signs in there", async () => {
    for (const [username, title, name] of [
      ["asha", "Owner workspace", "Asha"],
      ["vikram", "Manager workspace", "Vikram"],
      ["meera", "Cashier workspace", "Meera"],
      ["farah", "Kitchen workspace", "Farah"],
    ] as const) {
      const page = username === "asha" ? owner : await newTab();
      await enter(page, username);
      tabs[username] = { page, name, title: await page.locator("h1").first().innerText() };
      expect(tabs[username].title.length, title).toBeGreaterThan(0);
      await all();
    }
    expect(new Set(Object.values(tabs).map(({ title }) => title)).size).toBe(4);
    for (const [username, { page }] of Object.entries(tabs)) await look(page, `tabs-${username}`);
  });
  const [o, m, c, k] = ["asha", "vikram", "meera", "farah"].map((username) => tabs[username]!.page) as [Page, Page, Page, Page];

  await test.step("Everybody stays who they are after loading again, and with Back and Forward", async () => {
    await Promise.all(Object.values(tabs).map(({ page }) => page.reload()));
    await all();
    for (const [page, path] of [
      [o, "dashboard"],
      [m, "inventory"],
      [c, "pos"],
      [k, "kds"],
    ] as const) {
      await page.goto(`/staff/${path}`); // the address of a page, typed in by hand
      await expect(page).toHaveURL(new RegExp(`/staff/${path}$`));
      await expect(page.locator("h1").first()).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/staff\/workspace$/);
      await page.goForward();
      await expect(page).toHaveURL(new RegExp(`/staff/${path}$`));
    }
    await o.waitForTimeout(3000); // each asks every second whether something changed
    for (const [page, path] of [
      [o, "dashboard"],
      [m, "inventory"],
      [c, "pos"],
      [k, "kds"],
    ] as const)
      await expect(page).toHaveURL(new RegExp(`/staff/${path}$`));
    for (const { page } of Object.values(tabs)) await page.goto("/staff/workspace");
    await all();
  });

  await test.step("The first page stays the first page, also where somebody is signed in, and leads back to their own work", async () => {
    await o.goto("/");
    await landing(o);
    await o.waitForTimeout(1500);
    await landing(o);
    await look(o, "tabs-first-page");
    await o.getByRole("banner").getByRole("link", { name: "Staff login" }).click();
    await all();
  });

  await test.step("The server decides by the session of the tab what each may do", async () => {
    const status = async (page: Page, path: string) => (await context.request.get(`${await apiOf(page)}${path}`)).status();
    expect([await status(o, "audit"), await status(c, "audit"), await status(k, "audit")]).toEqual([200, 403, 403]);
    const { reports } = await (await context.request.get(`${await apiOf(o)}reports`)).json();
    const file = `reports/files/${reports[0].code}.csv`;
    expect([await status(o, file), await status(k, file)]).toEqual([200, 403]); // a file has no header, only its cookie
    for (const api of ["/api/", `/api/t/${"0".repeat(32)}/`]) {
      expect(await who(o, api)).toBeNull(); // no tab, no session
      expect((await context.request.get(`${api}pulse`)).status()).toBe(401);
    }
    await c.goto("/staff/settings/staff");
    await expect(c).toHaveURL(/\/staff\/workspace$/);
    // Without the token of this very tab nothing is written.
    const api = await apiOf(c);
    const tokenOf = async (page: Page) => page.evaluate(async (api) => (await (await fetch(`${api}session`)).json()).csrf as string, await apiOf(page));
    const write = (csrf: string) =>
      c.evaluate(async ([api, csrf]) => (await fetch(`${api}sign-out`, { method: "POST", headers: { "X-CSRFToken": csrf! } })).status, [api, csrf]);
    expect([await write(""), await write(await tokenOf(o))]).toEqual([403, 403]);
    await all();
  });

  await test.step("No script and no address ever has the key of a session", async () => {
    expect((await context.cookies([o, m, c, k].map((page) => page.url()))).filter(({ name }) => name.startsWith("rf_session"))).toEqual([]); // none is sent to the pages themselves
    const keys = (await context.storageState()).cookies.filter(({ name }) => name.startsWith("rf_session"));
    expect(keys.length).toBeGreaterThanOrEqual(4);
    expect(keys.every(({ httpOnly, sameSite, path, name }) => httpOnly && sameSite === "Lax" && path === `/api/t/${name.replace("rf_session_", "")}/`)).toBe(
      true,
    );
    const seen =
      (
        await Promise.all(
          [o, m, c, k].map((page) =>
            page.evaluate(() => [document.cookie, JSON.stringify(localStorage), JSON.stringify(sessionStorage), document.documentElement.outerHTML].join()),
          ),
        )
      ).join() + asked.join();
    for (const { value } of keys) expect(seen).not.toContain(value);
  });

  await test.step("A link opened in a new tab goes on as the same person, and so does a copy of a tab; both then stand on their own", async () => {
    const [linked] = await Promise.all([context.waitForEvent("page"), m.locator('aside nav a[href$="/tables"]').click({ modifiers: ["ControlOrMeta"] })]);
    await expect(linked.getByRole("banner").getByRole("button", { name: "Vikram" })).toBeVisible();
    await expect(linked).toHaveURL(/\/staff\/tables$/);
    const [copy] = await Promise.all([context.waitForEvent("page"), m.evaluate(() => void window.open("/staff/workspace"))]);
    await expect(copy.getByRole("banner").getByRole("button", { name: "Vikram" })).toBeVisible();
    expect(new Set([await apiOf(m), await apiOf(linked), await apiOf(copy)]).size).toBe(3);
    await mine(copy, "Vikram", "Sign out");
    await signIn(copy, "ravi");
    await expect(copy.getByRole("heading", { level: 1, name: "Waiter workspace" })).toBeVisible();
    await linked.reload();
    await expect(linked.getByRole("banner").getByRole("button", { name: "Vikram" })).toBeVisible();
    await all();
    await copy.close();
    await linked.close();
  });

  await test.step("An address typed into a new tab asks who is there", async () => {
    const page = await newTab("/staff/dashboard");
    await expect(page.getByLabel("Email or phone number")).toBeVisible();
    await page.close();
  });

  await test.step("The Manager signs out, and nobody else does", async () => {
    await m.bringToFront();
    const api = await apiOf(m);
    const old = (await context.storageState()).cookies.filter(({ path, name }) => path === api && name.startsWith("rf_session"));
    await mine(m, "Vikram", "Sign out");
    await expect(m.getByLabel("Email or phone number")).toBeVisible();
    await o.reload();
    await c.reload();
    await all(["asha", "meera", "farah"]);
    await context.addCookies(old); // the old key opens nothing any more
    expect(await who(m, api)).toBeNull();
    await m.reload();
    await expect(m.getByLabel("Email or phone number")).toBeVisible();
    await look(m, "tabs-manager-out");
    await signIn(m, "vikram");
    await all();
  });

  await test.step("A session that has ended asks for a sign-in in its own tab only", async () => {
    await context.clearCookies({ name: `rf_session_${(await apiOf(c)).split("/")[3]}` });
    await expect(c.getByLabel("Email or phone number")).toBeVisible({ timeout: 15_000 }); // its next question every second finds out
    await all(["asha", "vikram", "farah"]);
    await signIn(c, "meera");
    await all();
  });
  expect(problems).toEqual([]);
});
