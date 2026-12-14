import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_PATHS, decodeHtml, FIXTURES, inlinedFlight, listFiles, parseFlight, rawRequest, type RunningServer, runToExit, standaloneAppDir, startServer, TOKEN_NAME } from "./helpers.ts";

const fixture = "app-router";
const appDir = standaloneAppDir(fixture);
const treeHash = () => execFileSync("sh", ["-c", "find .next -type f ! -path '.next/cache/*' -print0 | sort -z | xargs -0 shasum | shasum"], { cwd: appDir, encoding: "utf8" });

describe.runIf(FIXTURES.includes(fixture))("app router, standalone", () => {
  let before = "";
  beforeAll(() => {
    before = treeHash();
  });

  it("the build really contains every placeholder form this suite is about", () => {
    const server = path.join(appDir, ".next", "server", "app");
    expect(fs.readFileSync(path.join(server, "index.html"), "utf8")).toContain(`%2F${TOKEN_NAME}`);
    expect(fs.readFileSync(path.join(server, "long.html"), "utf8")).toMatch(/[0-9a-f]+:T[0-9a-f]+,/);
    expect(fs.readFileSync(path.join(server, "long.rsc"), "latin1")).toMatch(/[0-9a-f]+:T[0-9a-f]+,/);
  });

  describe.each(BASE_PATHS)("BASE_PATH=%j", (basePath) => {
    let server: RunningServer;
    // Under a prefix the index is `<basePath>`; `<basePath>/` redirects to it.
    const get = (route: string, init?: RequestInit) => fetch(`${server.url}${route === "/" && basePath !== "" ? "" : route}`, { redirect: "manual", ...init });
    // Next answers an RSC request without its cache-busting query with a redirect that adds it.
    const rsc = (route: string) => fetch(`${server.url}${route}`, { headers: { RSC: "1" } });
    const text = async (route: string, init?: RequestInit) => (await get(route, init)).text();

    beforeAll(async () => {
      server = await startServer({ fixture, basePath });
    });
    afterAll(async () => {
      await server?.stop();
    });

    it.each(["/", "/about", "/long", "/dynamic"])("serves %s without a placeholder", async (route) => {
      const response = await get(route);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).not.toContain(TOKEN_NAME);
      expect(html).toContain(`${basePath}/_next/static/`);
    });

    it.runIf(basePath !== "")("answers 404 without the prefix", async () => {
      expect((await fetch(`${server.origin}/about`, { redirect: "manual" })).status).toBe(404);
    });

    it("gives server code the real base path", async () => {
      const info = (await (await get("/api/info")).json()) as Record<string, string>;
      expect(info.basePath).toBe(basePath);
      expect(info.about).toBe(`${basePath}/about`);
      // The home page is the bare base path; `<basePath>/` would be redirected.
      expect(info.home).toBe(basePath || "/");
      expect(await text("/dynamic")).toMatch(new RegExp(`dynamic \\[(<!-- -->)?${basePath}(<!-- -->)?\\]`));
    });

    it("prefixes redirects from the config, the proxy and a route handler", async () => {
      for (const route of ["/legacy", "/old", "/api/go"]) {
        const response = await get(route);
        expect(response.status, route).toBeGreaterThanOrEqual(300);
        expect(new URL(response.headers.get("location") as string, server.origin).pathname, route).toBe(`${basePath}/about`);
      }
    });

    it("keeps the 404 page and its RSC payload clean", async () => {
      const response = await get("/no-such-page");
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain(TOKEN_NAME);
      expect(await (await rsc("/no-such-page")).text()).not.toContain(TOKEN_NAME);
    });

    it("keeps the length-prefixed text row intact in the RSC payload", async () => {
      const response = await rsc("/long");
      expect(response.headers.get("content-type")).toBe("text/x-component");
      const payload = Buffer.from(await response.arrayBuffer());
      expect(payload.includes(TOKEN_NAME)).toBe(false);
      const row = parseFlight(payload).find((candidate) => candidate.tag === "T");
      expect(row?.body.toString("utf8")).toContain(`[docs: ${basePath}/docs] [한글 ${basePath}/about] end`);
    });

    it("keeps the length-prefixed text row intact in the prerendered HTML", async () => {
      const html = await text("/long");
      const row = parseFlight(inlinedFlight(html)).find((candidate) => candidate.tag === "T");
      expect(row?.body.toString("utf8")).toContain(`[docs: ${basePath}/docs] [한글 ${basePath}/about] end`);
      expect(row?.body.toString("utf8").endsWith(" end")).toBe(true);
    });

    it("serves the optimized image of a static import", async () => {
      const html = await text("/");
      const src = decodeHtml(/<img[^>]+data-testid="image"[^>]*>/.exec(html)?.[0].match(/ src="([^"]+)"/)?.[1] ?? "");
      expect(src.startsWith(`${basePath}/_next/image?url=${encodeURIComponent(`${basePath}/_next/static/media/`)}`)).toBe(true);
      const response = await fetch(server.origin + src);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^image\//);
    });

    it("serves every file of .next/static, none with a placeholder", async () => {
      const files = listFiles(path.join(appDir, ".next", "static"));
      expect(files.length).toBeGreaterThan(5);
      let rewritten = 0;
      for (const file of files) {
        const onDisk = fs.readFileSync(path.join(appDir, ".next", "static", file));
        const response = await get(`/_next/static/${file}`);
        expect(response.status, file).toBe(200);
        const body = Buffer.from(await response.arrayBuffer());
        expect(body.includes(TOKEN_NAME), file).toBe(false);
        if (onDisk.includes(TOKEN_NAME)) rewritten += 1;
        else expect(body.equals(onDisk), file).toBe(true);
      }
      expect(rewritten).toBeGreaterThan(0);
    });

    describe("a rewritten chunk behaves like a file served by Next", () => {
      let chunk = "";
      beforeAll(() => {
        const files = listFiles(path.join(appDir, ".next", "static"));
        chunk = files.find((file) => file.endsWith(".js") && fs.readFileSync(path.join(appDir, ".next", "static", file)).includes(TOKEN_NAME)) as string;
      });
      const chunkPath = () => `${basePath}/_next/static/${chunk}`;

      it("gzip, ETag, 304, cache headers", async () => {
        const plain = await rawRequest(server.origin, chunkPath());
        expect(plain.headers["content-encoding"]).toBeUndefined();
        expect(plain.headers["content-type"]).toMatch(/javascript/);
        expect(plain.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
        expect(Number(plain.headers["content-length"])).toBe(plain.body.length);

        const zipped = await rawRequest(server.origin, chunkPath(), { headers: { "accept-encoding": "gzip, br" } });
        expect(zipped.headers["content-encoding"]).toBe("gzip");
        expect(zipped.body.length).toBeLessThan(plain.body.length);
        expect((await rawRequest(server.origin, chunkPath(), { headers: { "accept-encoding": "gzip;q=0" } })).headers["content-encoding"]).toBeUndefined();

        const etag = plain.headers.etag as string;
        expect(etag).toBeTruthy();
        expect((await rawRequest(server.origin, chunkPath(), { headers: { "if-none-match": `"other", ${etag}` } })).status).toBe(304);
        expect((await rawRequest(server.origin, chunkPath(), { headers: { "if-none-match": '"other"' } })).status).toBe(200);
      });

      it("405 for other methods, no body for HEAD", async () => {
        const post = await rawRequest(server.origin, chunkPath(), { method: "POST" });
        expect(post.status).toBe(405);
        expect(post.headers.allow).toBe("GET, HEAD");
        const head = await rawRequest(server.origin, chunkPath(), { method: "HEAD" });
        expect(head.status).toBe(200);
        expect(head.body.length).toBe(0);
      });

      it("applies headers() rules, including has/missing conditions", async () => {
        const normal = await rawRequest(server.origin, chunkPath());
        expect(normal.headers["x-fixture-static"]).toBe("1");
        expect(normal.headers["x-fixture-missing"]).toBe("1");
        const skipped = await rawRequest(server.origin, chunkPath(), { headers: { "x-skip": "1" } });
        expect(skipped.headers["x-fixture-static"]).toBe("1");
        expect(skipped.headers["x-fixture-missing"]).toBeUndefined();
      });

      it("cannot be reached around the rewrite with dot segments or percent-encoding", async () => {
        const dir = path.posix.dirname(chunk);
        const name = path.posix.basename(chunk);
        for (const sneaky of [`${dir}/./${name}`, `${dir}/x/../${name}`, `${dir}/%${name.charCodeAt(0).toString(16)}${name.slice(1)}`]) {
          const response = await rawRequest(server.origin, `${basePath}/_next/static/${sneaky}`);
          expect(response.body.includes(TOKEN_NAME), sneaky).toBe(false);
        }
        const outside = await rawRequest(server.origin, `${basePath}/_next/static/../server/app/index.html`);
        expect(outside.body.includes(TOKEN_NAME)).toBe(false);
      });
    });
  });

  it("refuses a base path it cannot represent safely", async () => {
    for (const bad of ["/a+b", '/x"y', "/a b"]) {
      const { code, output } = await runToExit({ fixture, basePath: bad });
      expect(code, bad).toBe(1);
      expect(output).toContain("is not supported");
    }
  });

  it("forwards configured unprefixed paths to the real handler", async () => {
    const server = await startServer({ fixture, basePath: "/a", env: { BASE_PATH_UNPREFIXED: "/api/info,/api/*" } });
    try {
      const response = await fetch(`${server.origin}/api/info`);
      expect(response.status).toBe(200);
      expect(((await response.json()) as { basePath: string }).basePath).toBe("/a");
      expect((await fetch(`${server.origin}/about`, { redirect: "manual" })).status).toBe(404);
      // An allowed prefix does not open the rest of the app through dot segments.
      for (const sneaky of ["/api/info/../../about", "/api/%2e%2e/about", "/api/x/%2E%2E/%2E%2E/about"]) {
        expect((await rawRequest(server.origin, sneaky)).status, sneaky).toBe(404);
      }
    } finally {
      await server.stop();
    }
  });

  it("never wrote to the build output", () => {
    expect(treeHash()).toBe(before);
  });
});
