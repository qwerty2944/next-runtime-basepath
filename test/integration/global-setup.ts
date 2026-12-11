/**
 * Builds the package and every fixture once. Set SKIP_BUILD=1 to reuse the existing builds.
 * FIXTURE_BUILD_SCRIPT selects the bundler (`build` = Turbopack, `build:webpack`).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { FIXTURES, fixtureDir, repoRoot, standaloneAppDir } from "./helpers.ts";

export default function setup(): void {
  const script = process.env.FIXTURE_BUILD_SCRIPT ?? "build";
  if (!process.env.SKIP_BUILD) {
    execFileSync("pnpm", ["build"], { cwd: repoRoot, stdio: "inherit" });
    // The fixtures use the package's bin. On a fresh checkout dist/ did not exist when the
    // workspace was installed, so the bin was not linked; link it now.
    execFileSync("pnpm", ["install", "--prefer-offline", "--no-frozen-lockfile"], { cwd: repoRoot, stdio: "inherit" });
    for (const fixture of FIXTURES) {
      fs.rmSync(path.join(fixtureDir(fixture), ".next"), { recursive: true, force: true });
      execFileSync("pnpm", ["run", script], { cwd: fixtureDir(fixture), stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
    }
  }
  // The two copies every standalone deployment makes (see the Next.js docs for `output: "standalone"`).
  for (const fixture of FIXTURES) {
    const app = standaloneAppDir(fixture);
    fs.cpSync(path.join(fixtureDir(fixture), ".next", "static"), path.join(app, ".next", "static"), { recursive: true });
    const publicDir = path.join(fixtureDir(fixture), "public");
    if (fs.existsSync(publicDir)) fs.cpSync(publicDir, path.join(app, "public"), { recursive: true });
  }
}
