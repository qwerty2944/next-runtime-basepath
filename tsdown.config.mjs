import { defineConfig } from "tsdown";

export default defineConfig([
  // Loaded by Next (bundled) and by next.config.* (CJS or ESM): ship both formats.
  { entry: ["src/index.ts", "src/config.ts", "src/eslint.ts"], format: ["esm", "cjs"], dts: true, clean: true, platform: "neutral" },
  // The preload hook: exactly one dependency-free file, so it can be copied next to server.js.
  { entry: ["src/register.ts"], format: ["esm"], dts: false, clean: false, platform: "node" },
  { entry: ["src/cli.ts"], format: ["esm"], dts: false, clean: false, platform: "node" },
]);
