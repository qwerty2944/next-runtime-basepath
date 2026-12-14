import { Linter, RuleTester } from "eslint";
import tsParser from "@typescript-eslint/parser";
import { describe, it } from "vitest";
import * as eslintModule from "../../src/eslint.ts";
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
    // A static import is prefixed by Next; only a string src is not.
    'import Image from "next/image"; import logo from "./logo.png"; <Image src={logo} alt="" />;',
    // A component that happens to be called Image, not from next/image.
    'import Image from "./my-image"; <Image src="/logo.png" alt="" />;',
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
    // `location` on an arbitrary object, and URL parameters named "location", are not navigation.
    'const state = {}; state.location = "/dashboard";',
    'const params = new URLSearchParams(); params.set("location", "/x");',
    'url.searchParams.set("location", "/x");',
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
      code: `${IMPORT}\nlocation.assign("/login"); window.location = "/home";`,
      output: `${IMPORT}\nlocation.assign(withBasePath("/login")); window.location = withBasePath("/home");`,
      errors: [missing, missing],
    },
    {
      code: `${IMPORT}\nhistory.pushState(null, "", "/x"); window.open("/print");`,
      output: `${IMPORT}\nhistory.pushState(null, "", withBasePath("/x")); window.open(withBasePath("/print"));`,
      errors: [missing, missing],
    },
    {
      code: 'NextResponse.redirect(new URL("/login", request.url));',
      output: `${IMPORT}\nNextResponse.redirect(new URL(withBasePath("/login"), request.url));`,
      errors: [missing],
    },
    {
      code: `${IMPORT}\nconst url = new URL("/x", req.nextUrl); const back = new URL("/y", window.location.origin);`,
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
    // The first pass adds the import after the existing imports; the other fixes overlap with it
    // and follow in the next pass (see "--fix" below).
    {
      code: 'import { useState } from "react";\nfetch("/a");\nfetch("/b");\n<a href="/c">c</a>;',
      output: `import { useState } from "react";\n${IMPORT}\nfetch(withBasePath("/a"));\nfetch("/b");\n<a href="/c">c</a>;`,
      errors: [missing, missing, missing],
    },
    // JSX attribute strings are re-quoted from their value: entities decoded, backslashes literal.
    {
      code: '<a href="/s?a=1&amp;b=2">x</a>;',
      output: `${IMPORT}\n<a href={withBasePath("/s?a=1&b=2")}>x</a>;`,
      errors: [missing],
    },
    {
      code: '<a href="/a\\b">x</a>;',
      output: `${IMPORT}\n<a href={withBasePath("/a\\\\b")}>x</a>;`,
      errors: [missing],
    },
    // next/image and next/script do not prefix a string src.
    {
      code: 'import Image from "next/image";\n<Image src="/logo.png" alt="" />;',
      output: `import Image from "next/image";\n${IMPORT}\n<Image src={withBasePath("/logo.png")} alt="" />;`,
      errors: [missing],
    },
    {
      code: `import Picture from "next/legacy/image";\nimport Script from "next/script";\n${IMPORT}\n<><Picture src="/a.png" /><Script src={"/b.js"} /></>;`,
      output: `import Picture from "next/legacy/image";\nimport Script from "next/script";\n${IMPORT}\n<><Picture src={withBasePath("/a.png")} /><Script src={withBasePath("/b.js")} /></>;`,
      errors: [missing, missing],
    },
    // Only `src`: other props of these components are not URLs.
    {
      code: 'import Image from "next/image";\n<Image src="/a.png" alt="/not-a-url" />;',
      output: `import Image from "next/image";\n${IMPORT}\n<Image src={withBasePath("/a.png")} alt="/not-a-url" />;`,
      errors: [missing],
    },
    // A CommonJS file cannot get an import: report only.
    { code: 'fetch("/api");', filename: "server.cjs", output: null, errors: [missing] },
    { code: 'fetch("/api");', languageOptions: { sourceType: "commonjs" }, output: null, errors: [missing] },
    // ...but the wrap alone is fine when the helper is already there.
    {
      code: 'const { withBasePath } = require("next-runtime-basepath");\nfetch("/api");',
      filename: "server.cjs",
      output: 'const { withBasePath } = require("next-runtime-basepath");\nfetch(withBasePath("/api"));',
      errors: [missing],
    },
    // A top-level binding of any kind is the project's helper: used, no import.
    {
      code: 'import * as paths from "./paths";\nconst { withBasePath } = paths;\nfetch("/api");',
      output: 'import * as paths from "./paths";\nconst { withBasePath } = paths;\nfetch(withBasePath("/api"));',
      errors: [missing],
    },
    // A local binding of that name would be called instead of the helper: report only.
    { code: 'function load(withBasePath) { return fetch("/api"); }', output: null, errors: [missing] },
    // Headers are recognised by name; an unknown receiver is reported without a fix.
    {
      code: `${IMPORT}\nres.headers.set("Location", "/a"); const h = new Headers(); h.append("location", "/b"); responseHeaders.set("location", "/c");`,
      output: `${IMPORT}\nres.headers.set("Location", withBasePath("/a")); const h = new Headers(); h.append("location", withBasePath("/b")); responseHeaders.set("location", withBasePath("/c"));`,
      errors: [missing, missing, missing],
    },
    { code: 'store.set("location", "/x");', output: null, errors: [missing] },
    // `self.location`, and another window's location, which is reported without a fix.
    {
      code: `${IMPORT}\nself.location.href = "/a"; frame.contentWindow.location.href = "/b";`,
      output: `${IMPORT}\nself.location.href = withBasePath("/a"); frame.contentWindow.location.href = "/b";`,
      errors: [missing, missing],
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

describe("--fix", () => {
  const linter = new Linter({ configType: "flat" });
  const config = (sourceType: "module" | "commonjs" = "module"): Linter.Config[] => [
    {
      files: ["**/*.*"],
      languageOptions: { parser: tsParser, sourceType, parserOptions: { ecmaFeatures: { jsx: true } } },
      plugins: { "next-runtime-basepath": plugin },
      rules: { "next-runtime-basepath/require-base-path": "error" },
    },
  ];
  const fix = (code: string, filename = "a.tsx") => linter.verifyAndFix(code, config(), { filename });
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it("fixes every occurrence and adds the import exactly once", ({ expect }) => {
    const { output, messages } = fix('import { useState } from "react";\nfetch("/a");\nfetch("/b");\n<a href="/c">c</a>;');
    expect(output).toBe(`import { useState } from "react";\n${IMPORT}\nfetch(withBasePath("/a"));\nfetch(withBasePath("/b"));\n<a href={withBasePath("/c")}>c</a>;`);
    expect(messages).toEqual([]);
  });

  it("adds the import when the first occurrence is disabled", ({ expect }) => {
    const { output, messages } = fix('export function f() {\n  // eslint-disable-next-line next-runtime-basepath/require-base-path\n  fetch("/raw");\n  fetch("/api/a");\n}\n');
    expect(count(output, IMPORT)).toBe(1);
    expect(output).toContain('fetch("/raw");');
    expect(output).toContain('fetch(withBasePath("/api/a"));');
    expect(messages).toEqual([]);
  });

  it("adds the import to the existing import of the package once", ({ expect }) => {
    const { output } = fix('import { getBasePath } from "next-runtime-basepath";\nfetch("/a");\nfetch("/b");');
    expect(output).toBe('import { getBasePath, withBasePath } from "next-runtime-basepath";\nfetch(withBasePath("/a"));\nfetch(withBasePath("/b"));');
  });

  it("each single fix is complete on its own (editor quick fix)", ({ expect }) => {
    const code = 'fetch("/a");\nfetch("/b");\n';
    const second = linter.verify(code, config(), { filename: "a.ts" })[1]?.fix;
    expect(second).toBeDefined();
    const applied = code.slice(0, second!.range[0]) + second!.text + code.slice(second!.range[1]);
    expect(applied).toBe(`${IMPORT}\nfetch("/a");\nfetch(withBasePath("/b"));\n`);
  });

  it("never inserts an import into a CommonJS file", ({ expect }) => {
    const code = 'const x = require("x");\nmodule.exports = () => fetch("/api");\n';
    const { output, messages } = linter.verifyAndFix(code, config("commonjs"), { filename: "c.cjs" });
    expect(output).toBe(code);
    expect(messages.map((m) => m.messageId)).toEqual(["missing"]);
  });
});

describe("plugin", () => {
  it("exposes a flat recommended config", ({ expect }) => {
    const config = plugin.configs.recommended;
    expect(config.plugins?.["next-runtime-basepath"]).toBe(plugin);
    expect(config.files).toEqual(["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"]);
    expect(config.rules).toEqual({ "next-runtime-basepath/require-base-path": "error" });
  });

  it("the module object works as the plugin too (CommonJS require)", ({ expect }) => {
    expect(eslintModule.configs.recommended).toBe(plugin.configs.recommended);
    expect(eslintModule.rules?.["require-base-path"]).toBe(requireBasePath);
    expect(eslintModule.meta).toBe(plugin.meta);
  });
});
