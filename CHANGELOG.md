# Changelog

## 0.2.1

- The hook also engages for `node --import ./basepath-register.mjs server` (no `.js`) and for wrapper scripts that load `server.js`. A standalone server it cannot recognize now stops with a message instead of serving under the placeholder.
- `BASE_PATH_UNPREFIXED` is matched on the decoded path, and paths with `..` or `%2e%2e` never pass, so an allowed prefix no longer reaches other routes. `/x/*` now also matches `/x`.
- Prerendered pages built with `experimental.externalBrowserRuntime` (`<template data-next-flight>`) keep valid RSC payloads after the rewrite.
- `withBasePath("/")` returns `/dashboard` instead of `/dashboard/`, which Next redirected. With `trailingSlash: true` it keeps the slash.
- ESLint rule: every fix adds the import it needs, so a disabled first report or a single quick fix no longer leaves `withBasePath` unimported.
- ESLint rule: a string `src` on `next/image`, `next/legacy/image` and `next/script` is reported. Next does not prefix it; the README said otherwise.
- ESLint rule: JSX attribute values keep their meaning when wrapped (`&amp;`, backslashes).
- ESLint rule: no `import` is added to CommonJS files, and a parameter or local variable named like the helper is no longer called by mistake. Both are reported without a fix.
- ESLint rule: `state.location = "/x"` and `searchParams.set("location", "/x")` are no longer reported. A `Location` header on an unrecognized receiver is reported without a fix.
- `require("next-runtime-basepath/eslint").configs` works in CommonJS configs.

## 0.2.0

- ESLint plugin `next-runtime-basepath/eslint` with the `require-base-path` rule: finds root-relative URLs that Next does not prefix (`fetch`, `<a href>`, `<img src>`, `location.href`, `Location` headers, ...) and wraps them in `withBasePath(...)` with `--fix`.

## 0.1.1

- `next-runtime-basepath --help` prints the usage instead of running `prepare`.

## 0.1.0

First release.

- `withRuntimeBasePath()` config wrapper.
- Preload hook for `output: "standalone"`, and `next-runtime-basepath start` for `next start`.
- `withBasePath`, `stripBasePath`, `hasBasePath`, `getBasePath` helpers.
- `BASE_PATH_UNPREFIXED` for health probes.
