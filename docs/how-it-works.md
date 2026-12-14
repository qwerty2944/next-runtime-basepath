# How it works

Next.js writes `basePath` into its build output in many places. This package builds with a placeholder in all of them and replaces it when the build output is read.

## Where the base path ends up

| Artifact | Example | How Next reads it |
|---|---|---|
| `server.js` (standalone) | the config literal, `"basePath":"<placeholder>"` | module load |
| Server chunks | asset prefix of the Turbopack/webpack runtime, inlined `process.env` values | `require()` |
| Manifests | `routes-manifest.json`, middleware matchers, client reference manifests | `fs.readFileSync`, `fs.promises.readFile`, sometimes evaluated in a `vm` context |
| Prerendered HTML | `<script src>`, `<link href>`, inlined flight data | `fs.promises.readFile(file, "utf8")` |
| Prerendered RSC payloads | `.rsc`, `.segment.rsc` | `fs.promises.readFile(file)` (bytes) |
| Pages Router data | `.json` next to the prerendered page | `fs.promises.readFile` |
| Client chunks and CSS | router config, chunk loader, `url()` | streamed to the browser with `send` |

## The three interception points

**Module sources.** `module.registerHooks({ load })` sees every module Node loads, ESM and CommonJS. Sources inside the build directory that contain the placeholder are replaced before they are compiled. A patch on `Module.prototype._compile` covers CommonJS sources that reach the compiler another way.

**File reads.** `fs.readFileSync`, `fs.readFile` and `fs.promises.readFile` are wrapped. A read is only touched when the file lies inside the build directory and its content contains the placeholder. Strings and buffers are both handled, because Next reads HTML as text and RSC payloads as bytes.

**Client assets.** Next serves `/_next/static` with `send`, which opens a read stream and takes `Content-Length` and the ETag from `fs.stat`. The hook therefore answers these requests itself, in front of Next's request listener, for the files that contain the placeholder (found by one scan at startup). The rewritten body is cached, and the response carries the same `Cache-Control`, gzip, ETag/304, 405 and `headers()` rules Next would apply.

## Replacing the placeholder

Three textual forms occur:

- `/<placeholder>` in URLs and string literals.
- `\/<placeholder>` inside regular expression sources in manifests. At the root the base path is empty, so the escape has to go as well: leaving `\` in front of `(` turns a group into a literal parenthesis and every request fails with a regex syntax error. With a prefix the build looks healthy, which is why the test suite always runs the root too.
- `%2F<placeholder>`, produced by `encodeURIComponent` in `next/image` URLs.

## RSC payloads

A flight stream is a sequence of rows. Most are `<id>:<json>\n`. Strings of 1024 characters or more and binary data use `<id>:<tag><hex byte length>,<body>` without a terminator. The hook walks the rows, copies binary bodies untouched, and writes a new length for text rows whose body changed.

Prerendered HTML contains the same stream, cut into chunks and embedded as `self.__next_f.push([1,"..."])` script tags, or with `experimental.externalBrowserRuntime` as `<template data-next-flight="...">` elements that hold the same JSON, HTML-escaped. A long text row can start in one tag and end in the next. When that happens the hook joins the chunks, rewrites the stream, and puts it back into the first tag; the remaining tags become empty chunks. The client concatenates them, so it receives the same stream.

## Staying out of the way

The hook is a preload, and preloads leak: `NODE_OPTIONS` reaches `next build`, its workers, package managers and every child process. It activates only for a standalone `server.js` (recognized by a marker Next writes into that file) or through `next-runtime-basepath start`, and never in a Next build or dev worker.

The standalone server is recognized as the entry point (`server.js`, or `server`, which Node resolves to it). In any other process the hook only watches module loads: when a module named `server.js` with the marker is loaded, as a wrapper script does, it activates at that moment, before that module runs. A build without the placeholder is then left alone with a warning, since it ran fine without the hook. If `server.js` runs without the hook engaging (a renamed copy loaded by a wrapper) and publishes a config that still contains the placeholder, the hook ends the process on the next module load: that server could only answer under the placeholder. Everywhere else the file does nothing.

## What is checked at startup

- the build contains the placeholder (otherwise a prefixed deployment would start and 404 every asset),
- `BASE_PATH` is a value that is safe in JavaScript strings, JSON, regular expressions and URLs,
- features whose artifacts cannot be rewritten are off (`cacheComponents`, `experimental.sri`),
- Next is not configured to write rendered pages back into the build directory,
- after `server.js` ran, its published config no longer contains the placeholder, also when the hook did not recognize the server.

Any failure ends the process with exit code 1 and a message that says what to change.
