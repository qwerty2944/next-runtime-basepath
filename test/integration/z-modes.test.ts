/**
 * Start modes and refusals. Runs last: one test rebuilds a fixture.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import setup from "./global-setup.ts";
import { FIXTURES, fixtureDir, listFiles, repoRoot, runToExit, standaloneAppDir, startServer, TOKEN_NAME } from "./helpers.ts";

const fixture = "app-router";
const cli = path.join(repoRoot, "dist", "cli.mjs");
const register = path.join(repoRoot, "dist", "register.mjs");

describe.runIf(FIXTURES.includes(fixture))("start modes", () => {
  it("next-runtime-basepath start runs `next start` with the hook", async () => {
    const server = await startServer({ fixture, basePath: "/via-start", cwd: fixtureDir(fixture), args: [cli, "start"] });
    try {
      const html = await (await fetch(`${server.url}/long`)).text();
      expect(html).not.toContain(TOKEN_NAME);
      expect(html).toContain("/via-start/_next/static/");
      expect(html).toContain("[docs: /via-start/docs]");
      expect(await (await fetch(`${server.url}/api/info`)).json()).toMatchObject({ basePath: "/via-start" });
      expect((await fetch(`${server.origin}/about`, { redirect: "manual" })).status).toBe(404);
      const chunk = /\/via-start\/_next\/static\/[^"]+\.js/.exec(html)?.[0] as string;
      expect(await (await fetch(server.origin + chunk)).text()).not.toContain(TOKEN_NAME);
    } finally {
      await server.stop();
    }
  });

  it("plain `next start` on a placeholder build explains what to do", async () => {
    const nextBin = path.join(fixtureDir(fixture), "node_modules", "next", "dist", "bin", "next");
    const { code, output } = await runToExit({ fixture, basePath: "/x", cwd: fixtureDir(fixture), args: [nextBin, "start"] });
    expect(code).not.toBe(0);
    expect(output).toContain("next-runtime-basepath start");
  });
});

describe.each(FIXTURES)("standalone entry points (%s)", (name) => {
  const appDir = () => standaloneAppDir(name);
  const files: string[] = [];
  const write = (file: string, content: string) => {
    fs.writeFileSync(path.join(appDir(), file), content);
    files.push(path.join(appDir(), file));
  };
  afterEach(() => {
    for (const file of files.splice(0)) fs.rmSync(file, { force: true });
  });

  async function servesUnder(args: string[], env?: Record<string, string>): Promise<void> {
    const server = await startServer({ fixture: name, basePath: "/w", args, env });
    try {
      const response = await fetch(`${server.url}`, { redirect: "manual" });
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).not.toContain(TOKEN_NAME);
      expect(html).toContain("/w/_next/static/");
      expect(server.logs()).toContain('base path "/w"');
    } finally {
      await server.stop();
    }
  }

  it("`server` without the extension, as Node resolves it", () => servesUnder(["--import", "./basepath-register.mjs", "server"]));

  it("a CommonJS wrapper that requires server.js", () => {
    write("start.cjs", 'require("./server.js");\n');
    return servesUnder(["--import", "./basepath-register.mjs", "start.cjs"]);
  });

  it("an ESM wrapper that imports server.js", () => {
    write("start.mjs", 'await import("./server.js");\n');
    return servesUnder(["--import", "./basepath-register.mjs", "start.mjs"]);
  });

  it("a wrapper, with the hook in NODE_OPTIONS", () => {
    write("start.cjs", 'require("./server.js");\n');
    return servesUnder(["start.cjs"], { NODE_OPTIONS: "--import ./basepath-register.mjs" });
  });

  it("a renamed copy of server.js as the entry point", () => {
    write("main.js", fs.readFileSync(path.join(appDir(), "server.js"), "utf8"));
    return servesUnder(["--import", "./basepath-register.mjs", "main.js"]);
  });

  it("stops instead of serving under the placeholder when it cannot recognize the server", async () => {
    write("main.js", fs.readFileSync(path.join(appDir(), "server.js"), "utf8"));
    write("start.cjs", 'require("./main.js");\n');
    const { code, output } = await runToExit({ fixture: name, basePath: "/w", args: ["--import", "./basepath-register.mjs", "start.cjs"] });
    expect(code).toBe(1);
    expect(output).toContain("did not recognize it");
  });

  it("leaves a wrapper around a build without the placeholder running", async () => {
    const serverFiles = path.join(appDir(), ".next", "required-server-files.json");
    const original = fs.readFileSync(serverFiles, "utf8");
    fs.writeFileSync(serverFiles, original.replaceAll(`/${TOKEN_NAME}`, ""));
    write("start.cjs", 'require("./server.js");\n');
    try {
      const { code, output } = await runToExit({ fixture: name, basePath: "/w", args: ["--import", "./basepath-register.mjs", "start.cjs"] });
      // Still running when the 15 s timeout kills it: not refused.
      expect(code).toBeNull();
      expect(output).toContain("nothing to do");
    } finally {
      fs.writeFileSync(serverFiles, original);
    }
  }, 30_000);
});

describe.runIf(FIXTURES.includes(fixture))("refusals", () => {
  const serverFiles = path.join(standaloneAppDir(fixture), ".next", "required-server-files.json");

  async function withConfig(change: (config: Record<string, any>) => void, expected: string): Promise<void> {
    const original = fs.readFileSync(serverFiles, "utf8");
    const manifest = JSON.parse(original) as { config: Record<string, any> };
    change(manifest.config);
    fs.writeFileSync(serverFiles, JSON.stringify(manifest));
    try {
      const { code, output } = await runToExit({ fixture, basePath: "/a" });
      expect(output).toContain(expected);
      expect(code).toBe(1);
    } finally {
      fs.writeFileSync(serverFiles, original);
    }
  }

  it("subresource integrity", () => withConfig((config) => (config.experimental.sri = { algorithm: "sha256" }), "experimental.sri"));
  it("cacheComponents", () => withConfig((config) => (config.cacheComponents = true), "cacheComponents"));
  it("a build that writes the route cache to disk", () => withConfig((config) => (config.experimental.isrFlushToDisk = true), "isrFlushToDisk"));
  it("a build without the placeholder", async () => {
    const original = fs.readFileSync(serverFiles, "utf8");
    fs.writeFileSync(serverFiles, original.replaceAll(`/${TOKEN_NAME}`, ""));
    try {
      const { code, output } = await runToExit({ fixture, basePath: "/a" });
      expect(code).toBe(1);
      expect(output).toContain("was not made with the placeholder");
    } finally {
      fs.writeFileSync(serverFiles, original);
    }
  });
});

describe.runIf(FIXTURES.includes(fixture))("inert outside a production server", () => {
  // Files that contain the placeholder, with the per-build id directory normalized.
  const tokenFiles = () => {
    const dist = path.join(fixtureDir(fixture), ".next");
    const buildId = fs.readFileSync(path.join(dist, "BUILD_ID"), "utf8").trim();
    return ["server", "static"]
      .flatMap((dir) => listFiles(path.join(dist, dir)).filter((file) => fs.readFileSync(path.join(dist, dir, file)).includes(TOKEN_NAME)).map((file) => `${dir}/${file}`.replace(buildId, "<build-id>")))
      .sort();
  };

  it("a build with the hook in NODE_OPTIONS produces the same placeholder build", () => {
    const before = tokenFiles();
    expect(before.length).toBeGreaterThan(10);
    try {
      // Second build on top of an existing .next, with the hook preloaded into every Node process.
      const output = execFileSync("pnpm", ["run", process.env.FIXTURE_BUILD_SCRIPT ?? "build"], {
        cwd: fixtureDir(fixture),
        encoding: "utf8",
        env: { ...process.env, NODE_OPTIONS: `--import ${register}`, BASE_PATH: "/leak", NEXT_TELEMETRY_DISABLED: "1" },
      });
      expect(output).not.toContain('base path "/leak"');
      expect(tokenFiles()).toEqual(before);
      const leaked = listFiles(path.join(fixtureDir(fixture), ".next", "server")).filter((file) => fs.readFileSync(path.join(fixtureDir(fixture), ".next", "server", file)).includes("/leak/"));
      expect(leaked).toEqual([]);
    } finally {
      process.env.SKIP_BUILD = "1";
      setup();
    }
  }, 300_000);
});
