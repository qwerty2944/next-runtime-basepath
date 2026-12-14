import { describe, expect, it } from "vitest";
import { createUnprefixedMatcher } from "../../src/internal/unprefixed.ts";

describe("createUnprefixedMatcher", () => {
  const matches = createUnprefixedMatcher(" /api/health , /api/internal/* ") as (pathname: string) => boolean;

  it("is off without rules", () => {
    expect(createUnprefixedMatcher(undefined)).toBeUndefined();
    expect(createUnprefixedMatcher(" , ")).toBeUndefined();
  });

  it("matches exact paths and wildcards", () => {
    expect(matches("/api/health")).toBe(true);
    expect(matches("/api/health/x")).toBe(false);
    expect(matches("/api/internal/a/b")).toBe(true);
    expect(matches("/api/internalx")).toBe(false);
    expect(matches("/about")).toBe(false);
  });

  it("matches the directory of a wildcard itself", () => {
    expect(matches("/api/internal")).toBe(true);
  });

  it("matches the decoded path", () => {
    expect(matches("/api/heal%74h")).toBe(true);
    expect(matches("/api/internal/%E2%9C%93")).toBe(true);
  });

  it.each([
    "/api/internal/../../about",
    "/api/internal/x/../../../about",
    "/api/internal/%2e%2e/%2e%2e/about",
    "/api/internal/%2E%2E%2F%2E%2E%2Fabout",
    "/api/internal/.%2e/admin",
    "/api/internal/./x",
    "/api/internal//x",
    "/api/internal/..%5c..%5cabout",
    "/api/internal/%00",
    "/api/internal/%E0%A4%A",
  ])("never lets %s through", (pathname) => {
    expect(matches(pathname)).toBe(false);
  });
});
