# next-runtime-basepath

[![npm](https://img.shields.io/npm/v/next-runtime-basepath)](https://www.npmjs.com/package/next-runtime-basepath)
[![CI](https://github.com/qwerty2944/next-runtime-basepath/actions/workflows/ci.yml/badge.svg)](https://github.com/qwerty2944/next-runtime-basepath/actions/workflows/ci.yml)
[![node](https://img.shields.io/node/v/next-runtime-basepath)](#compatibility)
[![license](https://img.shields.io/npm/l/next-runtime-basepath)](LICENSE)

Build a Next.js app once. Serve it under any base path. [한국어](README.ko.md)

```sh
docker run -e BASE_PATH=/           my-app   # https://example.com/
docker run -e BASE_PATH=/dashboard  my-app   # https://example.com/dashboard
docker run -e BASE_PATH=/team/tools my-app   # https://example.com/team/tools
```

Next.js fixes [`basePath`](https://nextjs.org/docs/app/api-reference/config/next-config-js/basePath) at build time. The value is inlined into client bundles, manifests, prerendered HTML and RSC payloads, so serving the same app under another path means building it again. That is a problem when the path is only known at deploy time: on-premises installs behind a customer's reverse proxy, one image promoted through several environments, preview deployments under a sub-path.

This package makes the base path a runtime setting. The build contains a placeholder, and a small preload hook replaces it in memory when the server starts.

```dockerfile
# Before: an image per path, or an entrypoint that rewrites the build output on every start
ENTRYPOINT ["sh", "-c", "find .next -type f -exec sed -i \"s#/__BASE_PATH__#$BASE_PATH#g\" {} + && exec node server.js"]

# After
CMD ["node", "--import", "./basepath-register.mjs", "server.js"]
```

- **One image, any path**, including the root. Change `BASE_PATH`, restart, done.
- **Nothing is written to disk.** Works with `readOnlyRootFilesystem: true`. No entrypoint script that rewrites `.next` with `sed`.
- **RSC payloads stay valid.** Length-prefixed rows are rewritten with their length, in `.rsc` files and in the flight data inlined into prerendered HTML.
- **Next's own `server.js` stays the entry point.** No custom server, no patched Next.js.
- Works with the App Router and the Pages Router, Turbopack and webpack, `output: "standalone"` and `next start`.

The technique was written for a product that is installed on customers' Kubernetes clusters, behind their reverse proxies, under a path each of them chooses, and it runs in production there. This package is a rewrite of that hook for any Next.js app. Every change is tested on Next.js 15 and 16, with Turbopack and webpack, on the oldest and newest supported Node.js releases (see [Compatibility](#compatibility)).

## Try it

```sh
git clone https://github.com/qwerty2944/next-runtime-basepath
cd next-runtime-basepath/examples/docker
docker compose up --build
```

One image, three containers, one nginx: http://localhost:8080/, http://localhost:8080/dashboard and http://localhost:8080/team/tools. The containers run with a read-only root filesystem. The app is in [`examples/docker`](examples/docker).

## Quick start

```sh
npm install next-runtime-basepath
```

**1. Wrap your Next config**

```js
// next.config.mjs
import { withRuntimeBasePath } from "next-runtime-basepath/config";

export default withRuntimeBasePath({
  output: "standalone",
  // ...the rest of your config, without `basePath`
});
```

**2. Run the CLI after the build**

```json
{
  "scripts": {
    "build": "next build && next-runtime-basepath"
  }
}
```

It checks the build and copies one dependency-free file, `basepath-register.mjs`, next to the standalone `server.js`.

**3. Start the server with the hook**

```dockerfile
# The usual standalone Dockerfile, with one changed line.
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

CMD ["node", "--import", "./basepath-register.mjs", "server.js"]
```

```sh
BASE_PATH=/dashboard node --import ./basepath-register.mjs server.js
```

`BASE_PATH` may be empty or `/` for a root deployment. In development, `BASE_PATH=/dashboard next dev` works as usual.

`server` without the extension works too, and so does a wrapper script that loads `server.js` (`require("./server.js")` or `import("./server.js")`): the hook engages when `server.js` is loaded.

## URLs you write by hand

`<Link>`, `useRouter()` and `redirect()` add the base path for you, and so does `next/image` for a statically imported image (`src={logo}`). Next does not touch URLs you write yourself, with or without this package. That includes a string `src` on `next/image` and `next/script` (`<Image src="/logo.png">`), which would 404 under a base path:

```tsx
import { withBasePath, stripBasePath, getBasePath } from "next-runtime-basepath";

window.location.href = withBasePath("/login");
await fetch(withBasePath("/api/items"));
<a href={withBasePath("/files/report.pdf")}>Report</a>
<Image src={withBasePath("/logo.png")} width={64} height={64} alt="" /> // next/image
export const metadata = { icons: { icon: withBasePath("/icon.png") } };
return new Response(null, { status: 307, headers: { location: withBasePath("/done") } }); // route handler

const appPath = stripBasePath(window.location.pathname); // "/dashboard/settings" -> "/settings"
```

`withBasePath("/")` is the bare base path (`/dashboard`, or `/` at the root), the URL Next serves the home page under. With `trailingSlash: true` it is `/dashboard/`. In pages prerendered during the build it is `/dashboard/` either way, which Next redirects once.

`process.env.NEXT_PUBLIC_BASE_PATH` is defined for you as well. Treat it as an opaque prefix: `${process.env.NEXT_PUBLIC_BASE_PATH}/x` is fine, `.length` or `=== ""` is not (see [Limitations](#limitations)).

### Lint rule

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

It covers `fetch()`, `location`, `history`, `Location` headers, `href` / `src` on plain HTML elements and a string `src` on `next/image` and `next/script`. The full list, the options and the cases it reports without fixing are in [docs/eslint-rule.md](docs/eslint-rule.md).

## Why not rebuild, or `sed`?

| | Build per path | `sed` over `.next` at startup | next-runtime-basepath |
|---|---|---|---|
| One artifact for every path | no | yes | yes |
| Read-only root filesystem | yes | no | yes |
| Root deployment from the same artifact | no | breaks route regexes unless handled | yes |
| RSC payloads with long strings | yes | corrupted (stale length prefix) | yes |
| `next/image` URLs (`%2F`-encoded path) | yes | missed by a plain pattern | yes |
| Startup cost | none | rewrites every file | scans `.next/static` once (milliseconds) |

The RSC point is the one that bites late. React sends strings of 1024 characters or more as length-prefixed rows (`id:T<hex length>,<text>`). Replace a placeholder inside such a row with a path of another length and the client stops parsing mid-stream: the page renders from HTML, then hydration fails. It only shows up on pages with long text and only for some path lengths.

## Options

All of them are environment variables read when the server starts.

| Variable | Meaning |
|---|---|
| `BASE_PATH` | The base path. Segments of letters, digits, `-` and `_`: `/app`, `/team/app`. Empty or `/` for the root. Anything else is refused at startup. |
| `BASE_PATH_UNPREFIXED` | Comma-separated paths that are also accepted without the prefix and forwarded to the app, for probes that cannot know the prefix: `/api/health,/api/internal/*`. `/x/*` covers `/x` and everything below it. Paths with dot segments (`..`, `%2e%2e`) are never let through. |
| `NEXT_RUNTIME_BASEPATH_DIST_DIR` | Your `distDir`, if it is not `.next` and you use `next-runtime-basepath start`. |
| `NEXT_RUNTIME_BASEPATH_QUIET` | Set to silence the startup line. |
| `NEXT_RUNTIME_BASEPATH=off` | Disable the hook. |

### Without standalone output

```sh
BASE_PATH=/dashboard npx next-runtime-basepath start        # instead of `next start`
BASE_PATH=/dashboard npx next-runtime-basepath start -p 4000
```

Plain `next start` refuses to run a placeholder build and tells you to use this command.

### Behind a reverse proxy

Forward the prefix unchanged. The app expects to receive `/dashboard/_next/...`, exactly as it does with a build-time `basePath`.

```nginx
location /dashboard/ { proxy_pass http://app:3000; }   # no trailing slash on proxy_pass: the path is kept
```

### Kubernetes probes

Either probe the prefixed path, or keep one manifest for every deployment:

```yaml
env:
  - { name: BASE_PATH, value: /dashboard }
  - { name: BASE_PATH_UNPREFIXED, value: /api/health }
livenessProbe:
  httpGet: { path: /api/health, port: 3000 }
```

The request is passed to your real handler. Nothing answers on its behalf.

## Limitations

The hook refuses to start, with a message, instead of serving something subtly broken:

- **`cacheComponents` / Partial Prerendering.** The postponed state is length-prefixed and compressed.
- **`experimental.sri`.** Integrity hashes are computed from the placeholder build.
- **`output: "export"`.** There is no server to do the replacement.
- **A standalone server the hook cannot recognize**, for example a wrapper that loads a renamed copy of `server.js`. Keep the name `server.js`.
- **`BASE_PATH` with characters outside `[A-Za-z0-9_-/]`.**

Things to know:

- **Pages regenerated at runtime are cached in memory, not in `.next`.** The wrapper sets `experimental.isrFlushToDisk: false`. Next otherwise copies prerendered pages back into the build directory, with whatever base path the writing server had. ISR still works; a restart starts again from the build-time pages. The on-disk fetch cache is affected by the same switch.
- **Custom `assetPrefix` / CDN.** Chunks that contain the placeholder are rewritten by the server that runs the hook. A CDN that pulls from that server works; uploading `.next/static` as files does not.
- **Do not do arithmetic on the value.** The minifier sees a string constant at build time. `basePath.length` or `basePath === ""` can be evaluated then, against the placeholder. Use `withBasePath()`, `stripBasePath()` and `hasBasePath()`, which avoid both.
- **Proxy / middleware does not run for the rewritten chunks** (a handful of files under `/_next/static`). `headers()` rules from your config are applied to them, including `has` / `missing` conditions.
- **Source maps** of rewritten chunks are off by a few columns on lines that contained the placeholder.
- **Other values.** Only the base path is replaced. A general "runtime `NEXT_PUBLIC_*`" cannot work this way: `process.env.NEXT_PUBLIC_FLAG === "true"` is decided by the compiler and the losing branch is removed. The base path works because Next only ever uses it as a prefix. For runtime environment variables see [next-runtime-env](https://github.com/expatfile/next-runtime-env).

## How it works

`withRuntimeBasePath()` sets `basePath` to a placeholder during `next build`. At startup, before Next's entry point runs, the hook

1. replaces the placeholder in module sources (the config literal in `server.js`, server chunks) with [`module.registerHooks`](https://nodejs.org/api/module.html#moduleregisterhooksoptions);
2. wraps `fs.readFileSync`, `fs.readFile` and `fs.promises.readFile` for files inside the build directory: manifests and HTML get a text replacement, RSC payloads a row-aware one;
3. answers requests for the few client chunks and CSS files that contain the placeholder from memory, with the same caching, compression and headers Next would send.

It only acts inside the build directory, and only in a process that is a production Next server; a `NODE_OPTIONS` that leaks into `next build` does nothing. More detail in [docs/how-it-works.md](docs/how-it-works.md).

## Compatibility

| | Tested |
|---|---|
| Next.js | 15.5, 16.5 (a weekly job runs the suite against `next@canary`) |
| Bundler | Turbopack, webpack |
| Router | App Router, Pages Router (with i18n) |
| Server | `output: "standalone"` with ESM and CommonJS `server.js`, `next start` |
| Node.js | 22.22.3 or newer on 22, 24.11.1 or newer on 24, 26 |

Older Node.js releases either lack [`module.registerHooks`](https://nodejs.org/api/module.html#moduleregisterhooksoptions) (before 22.15) or have a bug in it: with a load hook registered, some `require()` calls return `undefined` and a CommonJS server crashes during startup. That covers 22.15 to 22.22.2, 23, 24.0 to 24.11.0, 25.0 and 25.1. The hook prints a warning on those.

The test suite builds two fixture apps once and starts each under four base paths (root, shorter than the placeholder, same length, longer and nested). It checks every route, every file under `.next/static`, RSC payloads, redirects, `next/image`, the data routes, and drives a headless browser through hydration and client navigation.

This approach depends on how Next lays out its build output, not on a public API. A new Next release can break it; the canary job exists to notice early. If you rely on it, pin your Next version and run your own smoke test against the built image.

## License

MIT
