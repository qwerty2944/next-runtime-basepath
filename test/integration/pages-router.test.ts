import fs from "node:fs";
import path from "node:path";
import { type Browser, chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_PATHS, FIXTURES, listFiles, type RunningServer, standaloneAppDir, startServer, TOKEN_NAME } from "./helpers.ts";

const fixture = "pages-router";
const appDir = standaloneAppDir(fixture);

describe.runIf(FIXTURES.includes(fixture))("pages router, CommonJS standalone server", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(async () => {
    await browser?.close();
  });

  it("is the CommonJS flavour of server.js", () => {
    expect(fs.readFileSync(path.join(appDir, "server.js"), "utf8")).toMatch(/require\(['"]path['"]\)/);
  });

  describe.each(BASE_PATHS)("BASE_PATH=%j", (basePath) => {
    let server: RunningServer;
    const get = (route: string, init?: RequestInit) => fetch(`${server.url}${route === "/" && basePath !== "" ? "" : route}`, { redirect: "manual", ...init });

    beforeAll(async () => {
      server = await startServer({ fixture, basePath });
    });
    afterAll(async () => {
      await server?.stop();
    });

    it.each(["/", "/posts/first", "/ssr", "/ko", "/ko/posts/first"])("serves %s without a placeholder", async (route) => {
      const response = await get(route);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).not.toContain(TOKEN_NAME);
      expect(html).toContain(`${basePath}/_next/static/`);
    });

    it.runIf(basePath !== "")("answers 404 without the prefix", async () => {
      expect((await fetch(`${server.origin}/ssr`, { redirect: "manual" })).status).toBe(404);
    });

    it("gives getStaticProps, getServerSideProps and API routes the real base path", async () => {
      expect(await (await get("/posts/first")).text()).toContain(`>${basePath}/posts/first</span>`);
      expect(await (await get("/ssr")).text()).toMatch(new RegExp(`\\[(<!-- -->)?${basePath}(<!-- -->)?\\]`));
      const info = (await (await get("/api/info")).json()) as Record<string, string>;
      expect(info).toMatchObject({ basePath, about: `${basePath}/about` });
      const go = await get("/api/go");
      expect(go.headers.get("location")).toBe(`${basePath}/ssr`);
    });

    it("serves the data route of a prerendered and of a fallback page", async () => {
      const buildId = fs.readFileSync(path.join(appDir, ".next", "BUILD_ID"), "utf8").trim();
      for (const slug of ["first", "made-at-runtime"]) {
        const response = await get(`/_next/data/${buildId}/en/posts/${slug}.json`);
        expect(response.status, slug).toBe(200);
        const data = (await response.json()) as { pageProps: { link: string } };
        expect(data.pageProps.link).toBe(`${basePath}/posts/${slug}`);
      }
    });

    it("serves every file of .next/static, none with a placeholder", async () => {
      for (const file of listFiles(path.join(appDir, ".next", "static"))) {
        const response = await get(`/_next/static/${file}`);
        expect(response.status, file).toBe(200);
        expect(Buffer.from(await response.arrayBuffer()).includes(TOKEN_NAME), file).toBe(false);
      }
    });

    it("hydrates and navigates in a browser", async () => {
      const page = await browser.newPage();
      const problems: string[] = [];
      page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
      page.on("pageerror", (error) => problems.push(String(error)));
      page.on("response", (response) => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`));
      try {
        await page.goto(server.url || `${server.origin}/`, { waitUntil: "networkidle" });
        expect(await page.getByTestId("aspath").textContent()).toBe("/");
        expect(await page.getByTestId("router-base").textContent()).toBe(`[${basePath}]`);
        expect(await page.getByTestId("base").textContent()).toBe(`[${basePath}]`);

        await page.getByTestId("nav-post").click();
        await expect.poll(() => page.getByTestId("title").textContent()).toBe("post first");
        expect(new URL(page.url()).pathname).toBe(`${basePath}/posts/first`);
        expect(await page.getByTestId("link").textContent()).toBe(`${basePath}/posts/first`);

        await page.getByTestId("nav-home").click();
        await expect.poll(() => page.getByTestId("title").textContent()).toBe("home");
        await page.getByTestId("nav-ssr").click();
        await expect.poll(() => page.getByTestId("title").textContent()).toBe("ssr");
        expect(await page.getByTestId("ssr-base").textContent()).toBe(`[${basePath}]`);
        expect(await page.getByTestId("resolved").textContent()).toBe("/ssr");
        expect(problems).toEqual([]);
      } finally {
        await page.close();
      }
    });
  });
});
