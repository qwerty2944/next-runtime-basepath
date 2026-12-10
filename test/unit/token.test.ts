import { describe, expect, it } from "vitest";
import { createResolver, hasToken, isValidBasePath, normalizeBasePath, TOKEN, TOKEN_NAME } from "../../src/internal/token.ts";

describe("normalizeBasePath", () => {
  it.each([
    [undefined, ""],
    ["", ""],
    ["/", ""],
    ["  /app/ ", "/app"],
    ["app", "/app"],
    ["/a/b//", "/a/b"],
  ])("%j -> %j", (input, expected) => {
    expect(normalizeBasePath(input)).toBe(expected);
  });
});

describe("isValidBasePath", () => {
  it.each(["", "/a", "/team/app_1-x"])("accepts %j", (value) => expect(isValidBasePath(value)).toBe(true));
  it.each(["/a+b", '/x"y', "/a b", "/a/", "a", "/a.b", "/a//b", "/한글"])("rejects %j", (value) => expect(isValidBasePath(value)).toBe(false));
});

describe("createResolver", () => {
  const sub = createResolver("/team/app");
  const root = createResolver("");

  it("replaces the plain form", () => {
    expect(sub(`href="${TOKEN}/about"`)).toBe('href="/team/app/about"');
    expect(root(`href="${TOKEN}/about"`)).toBe('href="/about"');
    expect(root(`"basePath":"${TOKEN}"`)).toBe('"basePath":""');
  });

  it("keeps the escape of a regex source, and removes it at the root", () => {
    // routes-manifest.json: "regex": "^\\/<token>(?:\\/)?$"  (two characters: backslash, slash)
    const jsonEscaped = `^\\\\/${TOKEN_NAME}(?:\\\\/)?$`;
    expect(sub(jsonEscaped)).toBe("^\\\\/team\\\\/app(?:\\\\/)?$");
    expect(root(jsonEscaped)).toBe("^(?:\\\\/)?$");
    const escaped = `^\\/${TOKEN_NAME}(?:\\/)?$`;
    expect(new RegExp(sub(escaped)).test("/team/app")).toBe(true);
    expect(new RegExp(root(escaped)).test("/")).toBe(true);
  });

  it("replaces the encodeURIComponent form (next/image)", () => {
    const url = `/_next/image?url=%2F${TOKEN_NAME}%2F_next%2Fstatic%2Fmedia%2Fa.png&w=64`;
    expect(sub(`${TOKEN}${url}`)).toBe("/team/app/_next/image?url=%2Fteam%2Fapp%2F_next%2Fstatic%2Fmedia%2Fa.png&w=64");
    expect(root(`${TOKEN}${url}`)).toBe("/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Fa.png&w=64");
    expect(sub(`%2f${TOKEN_NAME}`)).toBe("%2Fteam%2Fapp");
  });

  it("leaves no placeholder behind", () => {
    const text = `${TOKEN} \\/${TOKEN_NAME} %2F${TOKEN_NAME} "${TOKEN}/_next/"`;
    expect(hasToken(sub(text))).toBe(false);
    expect(hasToken(root(text))).toBe(false);
  });

  it("does not touch text without the placeholder", () => {
    expect(sub("/_next/static/chunks/main.js")).toBe("/_next/static/chunks/main.js");
  });
});
