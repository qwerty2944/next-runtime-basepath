import { RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { describe, it } from "vitest";
import plugin, { requireBasePath } from "../../src/eslint.ts";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    ecmaVersion: "latest",
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const IMPORT = 'import { withBasePath } from "next-runtime-basepath";';
const missing = { messageId: "missing" };

tester.run("require-base-path", requireBasePath, {
  valid: [
    // Next prefixes these on its own.
    'import Link from "next/link"; <Link href="/x" />;',
    'import Image from "next/image"; <Image src="/logo.png" alt="" />;',
    'redirect("/login");',
    'router.push("/x");',
    // Not root-relative.
    'fetch("https://api.example.com/x");',
    'fetch("//cdn.example.com/x");',
    'fetch("api/x");',
    '<a href="#top">top</a>;',
    '<a href="?page=2">next</a>;',
    '<a href="mailto:a@example.com">mail</a>;',
    // Already wrapped.
    `${IMPORT} fetch(withBasePath("/api/x"));`,
    `${IMPORT} <a href={withBasePath("/x")}>x</a>;`,
    // Not a URL position.
    'const label = "/not/a/url";',
    'console.log("/x");',
    '<div title="/x" />;',
    'new URL("/x");',
    // Another host as the base.
    'new URL("/login/oauth", env.GITHUB_BASE_URL).href;',
    'new URL("/favicon.ico", page.url);',
    'new URL("/auth/sign-in", rootUrl);',
    'headers.set("Content-Type", "/x");',
    'const res = { headers: { "Content-Type": "/x" } };',
    // Ignored on purpose.
    { code: 'window.location.href = "/oauth2/sign_out";', options: [{ ignore: ["/oauth2"] }] },
    { code: '<a href="/oauth2">x</a>;', options: [{ ignore: ["/oauth2"] }] },
    // Dynamic values are left alone.
    "fetch(url);",
    "<a href={href}>x</a>;",
  ],
  invalid: [
    {
      code: 'fetch("/api/items");',
      output: `${IMPORT}\nfetch(withBasePath("/api/items"));`,
      errors: [missing],
    },
    {
      code: "await window.fetch(`/api/items/${id}`);",
      output: `${IMPORT}\nawait window.fetch(withBasePath(\`/api/items/\${id}\`));`,
      errors: [missing],
    },
    {
      code: '<a href="/files/report.pdf">Report</a>;',
      output: `${IMPORT}\n<a href={withBasePath("/files/report.pdf")}>Report</a>;`,
      errors: [missing],
    },
    {
      code: '<img src={"/logo.png"} alt="" />;',
      output: `${IMPORT}\n<img src={withBasePath("/logo.png")} alt="" />;`,
      errors: [missing],
    },
    {
      code: '<form action="/api/upload" />;',
      output: `${IMPORT}\n<form action={withBasePath("/api/upload")} />;`,
      errors: [missing],
    },
    {
      code: '<img srcSet="/a.png 1x, /b.png 2x" alt="" />;',
      output: null,
      errors: [{ messageId: "missingList" }],
    },
    {
      code: 'window.location.href = "/login";',
      output: `${IMPORT}\nwindow.location.href = withBasePath("/login");`,
      errors: [missing],
    },
    {
      code: 'location.assign("/login"); window.location = "/home";',
      output: `${IMPORT}\nlocation.assign(withBasePath("/login")); window.location = withBasePath("/home");`,
      errors: [missing, missing],
    },
    {
      code: 'history.pushState(null, "", "/x"); window.open("/print");',
      output: `${IMPORT}\nhistory.pushState(null, "", withBasePath("/x")); window.open(withBasePath("/print"));`,
      errors: [missing, missing],
    },
    {
      code: 'NextResponse.redirect(new URL("/login", request.url));',
      output: `${IMPORT}\nNextResponse.redirect(new URL(withBasePath("/login"), request.url));`,
      errors: [missing],
    },
    {
      code: 'const url = new URL("/x", req.nextUrl); const back = new URL("/y", window.location.origin);',
      output: `${IMPORT}\nconst url = new URL(withBasePath("/x"), req.nextUrl); const back = new URL(withBasePath("/y"), window.location.origin);`,
      errors: [missing, missing],
    },
    {
      code: 'new Response(null, { status: 307, headers: { Location: "/done" } });',
      output: `${IMPORT}\nnew Response(null, { status: 307, headers: { Location: withBasePath("/done") } });`,
      errors: [missing],
    },
    {
      code: 'headers.set("location", "/done");',
      output: `${IMPORT}\nheaders.set("location", withBasePath("/done"));`,
      errors: [missing],
    },
    // One pass fixes every occurrence and adds the import once, after the existing imports.
    {
      code: 'import { useState } from "react";\nfetch("/a");\nfetch("/b");\n<a href="/c">c</a>;',
      output: `import { useState } from "react";\n${IMPORT}\nfetch(withBasePath("/a"));\nfetch(withBasePath("/b"));\n<a href={withBasePath("/c")}>c</a>;`,
      errors: [missing, missing, missing],
    },
    // Directives stay first.
    {
      code: '"use client";\nfetch("/a");',
      output: `"use client";\n${IMPORT}\nfetch(withBasePath("/a"));`,
      errors: [missing],
    },
    // An existing import from the package gets the helper added.
    {
      code: 'import { getBasePath } from "next-runtime-basepath";\nfetch("/a");',
      output: 'import { getBasePath, withBasePath } from "next-runtime-basepath";\nfetch(withBasePath("/a"));',
      errors: [missing],
    },
    // A project's own helper: no import added.
    {
      code: 'import { withBasePath } from "@/lib/base-path";\nfetch("/a");',
      output: 'import { withBasePath } from "@/lib/base-path";\nfetch(withBasePath("/a"));',
      errors: [missing],
    },
    {
      code: 'fetch("/a");',
      options: [{ helper: "prefix", importSource: "@/lib/base-path" }],
      output: 'import { prefix } from "@/lib/base-path";\nfetch(prefix("/a"));',
      errors: [missing],
    },
  ],
});

describe("plugin", () => {
  it("exposes a flat recommended config", ({ expect }) => {
    const config = plugin.configs.recommended;
    expect(config.plugins?.["next-runtime-basepath"]).toBe(plugin);
    expect(config.files).toEqual(["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"]);
    expect(config.rules).toEqual({ "next-runtime-basepath/require-base-path": "error" });
  });
});
