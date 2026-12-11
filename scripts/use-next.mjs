#!/usr/bin/env node
/**
 * Points the fixtures at another Next.js version: `node scripts/use-next.mjs 15`.
 * Next 16 calls the request interceptor `proxy`, Next 15 `middleware`; the file is renamed to match.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const version = process.argv[2];
if (!version) throw new Error("usage: node scripts/use-next.mjs <version|tag>");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const major = Number(/^\D*(\d+)/.exec(version)?.[1] ?? Number.NaN);

for (const fixture of fs.readdirSync(path.join(root, "fixtures"))) {
  const dir = path.join(root, "fixtures", fixture);
  const manifestPath = path.join(dir, "package.json");
  if (!fs.existsSync(manifestPath)) continue;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.dependencies.next = version;
  // Next 15 builds with webpack by default and has no --webpack flag.
  manifest.scripts["build:webpack"] = `next build${major < 16 ? "" : " --webpack"} && next-runtime-basepath`;
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  const proxy = path.join(dir, "proxy.js");
  const middleware = path.join(dir, "middleware.js");
  if (major < 16 && fs.existsSync(proxy)) {
    fs.writeFileSync(middleware, fs.readFileSync(proxy, "utf8").replace("export function proxy(", "export function middleware("));
    fs.rmSync(proxy);
  } else if (!(major < 16) && fs.existsSync(middleware)) {
    fs.writeFileSync(proxy, fs.readFileSync(middleware, "utf8").replace("export function middleware(", "export function proxy("));
    fs.rmSync(middleware);
  }
}
execFileSync("pnpm", ["install", "--no-frozen-lockfile"], { cwd: root, stdio: "inherit" });
