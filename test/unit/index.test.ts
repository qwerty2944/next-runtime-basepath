import { afterEach, describe, expect, it, vi } from "vitest";
import { createResolver, TOKEN } from "../../src/internal/token.ts";

/** Loads the helpers as a bundle inlined with the given base path (and `trailingSlash`) would. */
async function load(basePath: string, trailingSlash?: boolean): Promise<typeof import("../../src/index.ts")> {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_BASE_PATH", basePath);
  if (trailingSlash !== undefined) vi.stubEnv("__NEXT_TRAILING_SLASH", trailingSlash ? "true" : "");
  return import("../../src/index.ts");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("withBasePath", () => {
  it("prefixes app paths", async () => {
    const { withBasePath } = await load("/dash");
    expect(withBasePath("/x")).toBe("/dash/x");
    expect(withBasePath("/x/")).toBe("/dash/x/");
    expect(withBasePath("https://a.example/x")).toBe("https://a.example/x");
    expect(withBasePath("?q=1")).toBe("?q=1");
  });

  it("turns the home page into the bare base path, which Next serves without a redirect", async () => {
    expect((await load("/dash")).withBasePath("/")).toBe("/dash");
    expect((await load("/team/app")).withBasePath("/")).toBe("/team/app");
    expect((await load("")).withBasePath("/")).toBe("/");
  });

  it("keeps the slash while the value is the placeholder, so prerendered pages stay valid at the root", async () => {
    const home = (await load(TOKEN)).withBasePath("/");
    expect(createResolver("")(home)).toBe("/");
    expect(createResolver("/dash")(home)).toBe("/dash/");
  });

  it("keeps the trailing slash when trailingSlash is on", async () => {
    expect((await load("/dash", true)).withBasePath("/")).toBe("/dash/");
    expect((await load("", true)).withBasePath("/")).toBe("/");
  });
});

describe("stripBasePath / hasBasePath", () => {
  it("are inverse to withBasePath", async () => {
    const { withBasePath, stripBasePath, hasBasePath } = await load("/dash");
    expect(stripBasePath(withBasePath("/"))).toBe("/");
    expect(hasBasePath(withBasePath("/"))).toBe(true);
    expect(stripBasePath("/dash/a")).toBe("/a");
  });
});
