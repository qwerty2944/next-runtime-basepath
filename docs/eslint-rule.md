# The `require-base-path` lint rule

An ESLint plugin finds the URLs you would have to wrap and fixes them with `--fix`. It works with a build-time `basePath` too.

```js
// eslint.config.mjs
import basePath from "next-runtime-basepath/eslint";

export default [
  basePath.configs.recommended,
  // Tests often assert raw paths: turn the rule off there.
  { files: ["**/*.test.*"], rules: { "next-runtime-basepath/require-base-path": "off" } },
];
```

## What it reports

It reports a string or template literal starting with `/` (not `//`) in these places:

- `fetch()`, `new Request()`, `new EventSource()`, `navigator.sendBeacon()`
- `location.href = …`, `location = …`, `location.assign()` / `replace()`, `window.open()`, `history.pushState()` / `replaceState()`. `location` is the global one, also as `window.location`, `document.location`, `globalThis.location` or `self.location`; another window's (`frame.contentWindow.location.href = …`) is reported without a fix.
- `new URL("/x", request.url)`, with `req.nextUrl` or `location.origin` as the base. Any other base is taken to be another host.
- a `Location` header: `{ headers: { Location: … } }`, `headers.set("Location", …)` / `append()`. The fix is offered when the receiver looks like headers (`headers`, `res.headers`, `responseHeaders`, `new Headers()`); URL parameters (`searchParams.set("location", …)`) are skipped, anything else is reported without a fix.
- `href`, `src`, `action`, `formAction`, `poster`, `data` on plain HTML elements (`<a>`, `<img>`, `<form>`). `srcSet` is reported without a fix.
- `src` on the default import of `next/image`, `next/legacy/image` and `next/script`, under any local name. Other components, such as `<Link>`, are skipped.

The fix wraps the string in `withBasePath(...)` and adds the import. If the file already has a `withBasePath` of its own at the top level (an import, a function, a variable), that one is used. With several fixes in one file, `--fix` adds the import in a first pass and wraps the rest in the next; ESLint runs the passes on its own.

It reports without a fix where a fix could break the file: in CommonJS files (`.cjs`, `sourceType: "commonjs"`), which cannot take an `import`, unless the helper is already in scope; and where a parameter or local variable named `withBasePath` would be called instead of the helper.

## Options

| Option | Meaning |
|---|---|
| `ignore` | Paths that are not part of the app, e.g. another service on the same host: `["/oauth2"]`. |
| `helper` | The function to wrap with. Default `withBasePath`. |
| `importSource` | Where to import it from when the file has no binding for it. Default `next-runtime-basepath`. |

```js
{ rules: { "next-runtime-basepath/require-base-path": ["error", { ignore: ["/oauth2"], helper: "withBasePath", importSource: "@/lib/base-path" }] } }
```

It reads string literals only. A URL built in a variable or passed in from elsewhere is not followed.

In a CommonJS config, `require("next-runtime-basepath/eslint")` returns the same plugin as the default import.
