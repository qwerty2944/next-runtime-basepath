/**
 * What only a browser can show: the client router works with the rewritten chunks, pages
 * hydrate without errors, and client navigation reads intact RSC payloads.
 */
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_PATHS, FIXTURES, type RunningServer, startServer, TOKEN_NAME } from "./helpers.ts";

const fixture = "app-router";

describe.runIf(FIXTURES.includes(fixture))("app router in a browser", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  describe.each(BASE_PATHS)("BASE_PATH=%j", (basePath) => {
    let server: RunningServer;
    let page: Page;
    const problems: string[] = [];
    const failedRequests: string[] = [];

    beforeAll(async () => {
      server = await startServer({ fixture, basePath });
      page = await browser.newPage();
      page.on("console", (message) => {
        if (message.type() === "error") problems.push(message.text());
      });
      page.on("pageerror", (error) => problems.push(String(error)));
      page.on("response", (response) => {
        if (response.status() >= 400) failedRequests.push(`${response.status()} ${response.url()}`);
        if (response.url().includes(TOKEN_NAME)) failedRequests.push(`placeholder in URL ${response.url()}`);
      });
    });
    afterAll(async () => {
      await page?.close();
      await server?.stop();
    });

    const testId = (id: string) => page.getByTestId(id);

    it("hydrates the home page and reports the app pathname", async () => {
      await page.goto(server.url || `${server.origin}/`, { waitUntil: "networkidle" });
      await expect.poll(() => testId("stripped").textContent()).toBe("/");
      expect(await testId("pathname").textContent()).toBe("/");
      expect(await testId("base").textContent()).toBe(`[${basePath}]`);
      // withBasePath("/") in a minified client chunk: the bare base path, "/" at the root.
      expect(await testId("home").textContent()).toBe(basePath || "/");
      expect(await page.evaluate(() => (document.querySelector('[data-testid="image"]') as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    });

    it("navigates on the client with <Link>", async () => {
      await testId("nav-about").click();
      await expect.poll(() => testId("title").textContent()).toBe("about");
      expect(new URL(page.url()).pathname).toBe(`${basePath}/about`);
      expect(await testId("pathname").textContent()).toBe("/about");
      await expect.poll(() => testId("stripped").textContent()).toBe("/about");
    });

    it("reads the long text row through client navigation", async () => {
      await testId("nav-long").click();
      await expect.poll(() => testId("title").textContent()).toBe("long");
      const text = (await testId("long").textContent()) ?? "";
      expect(text.endsWith(`[docs: ${basePath}/docs] [한글 ${basePath}/about] end`)).toBe(true);
    });

    it("hydrates the page whose inlined payload has a long text row", async () => {
      await page.goto(`${server.url}/long`, { waitUntil: "networkidle" });
      await expect.poll(() => testId("stripped").textContent()).toBe("/long");
      const text = (await testId("long").textContent()) ?? "";
      expect(text.endsWith(`[docs: ${basePath}/docs] [한글 ${basePath}/about] end`)).toBe(true);
      // Hydration ran: the effect-only element exists and the links still work.
      await testId("nav-home").click();
      await expect.poll(() => testId("title").textContent()).toBe("home");
      expect(new URL(page.url()).pathname).toBe(basePath || "/");
    });

    it("a hand-written link built with withBasePath() lands in the app", async () => {
      await testId("raw-about").click();
      await expect.poll(() => testId("title").textContent()).toBe("about");
      expect(new URL(page.url()).pathname).toBe(`${basePath}/about`);
    });

    it("produced no console errors and no failed requests", () => {
      expect(problems).toEqual([]);
      expect(failedRequests).toEqual([]);
    });
  });
});
