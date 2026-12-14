/**
 * The built package as consumers load it: `import` and `require` of each entry point.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { repoRoot } from "./helpers.ts";

const require = createRequire(import.meta.url);
const dist = (file: string) => path.join(repoRoot, "dist", file);

describe("published entry points", () => {
  it("require() of the ESLint plugin is usable as the plugin", () => {
    const plugin = require(dist("eslint.cjs")) as Record<string, any>;
    expect(plugin.configs?.recommended?.rules).toEqual({ "next-runtime-basepath/require-base-path": "error" });
    expect(plugin.rules?.["require-base-path"]?.create).toBeTypeOf("function");
    expect(plugin.meta?.name).toBe("next-runtime-basepath");
  });

  it("the default import of the ESLint plugin is the plugin", async () => {
    const { default: plugin } = (await import(pathToFileURL(dist("eslint.js")).href)) as { default: Record<string, any> };
    expect(plugin.configs.recommended.plugins["next-runtime-basepath"]).toBe(plugin);
    expect(plugin.rules["require-base-path"].create).toBeTypeOf("function");
  });
});
