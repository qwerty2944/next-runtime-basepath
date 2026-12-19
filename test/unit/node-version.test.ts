import { describe, expect, it } from "vitest";
import { hasReliableModuleHooks } from "../../src/internal/node-version.ts";

describe("hasReliableModuleHooks", () => {
  it.each(["22.22.3", "22.23.0", "22.24.0", "24.11.1", "24.12.0", "24.24.0", "25.2.0", "26.0.0", "26.5.1", "27.0.0"])("accepts %s", (version) => {
    expect(hasReliableModuleHooks(version)).toBe(true);
  });

  it.each(["20.19.0", "22.14.0", "22.15.0", "22.22.2", "23.11.1", "24.0.0", "24.11.0", "25.0.0", "25.1.0"])("rejects %s", (version) => {
    expect(hasReliableModuleHooks(version)).toBe(false);
  });

  it("reads a prerelease version by its numbers", () => {
    expect(hasReliableModuleHooks("26.0.0-nightly20260101")).toBe(true);
    expect(hasReliableModuleHooks("22.22.3-rc.1")).toBe(true);
  });
});
