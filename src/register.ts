/**
 * next-runtime-basepath — preload hook.
 *
 *   BASE_PATH=/my-app node --import ./basepath-register.mjs server.js
 *
 * The app was built once with a placeholder as `basePath`. This file runs before Next's own
 * entry point and makes every read of the build output return the real base path instead:
 *
 *   1. module sources (the config literal in `server.js`, server chunks)  → `module.registerHooks`
 *   2. manifests, prerendered HTML and RSC payloads                       → `fs.readFileSync`, `fs.readFile`, `fs.promises.readFile`
 *   3. client chunks and CSS that contain the placeholder                 → answered from memory in front of Next's HTTP listener
 *
 * Nothing is written to disk, so it works on a read-only root filesystem, and Next's own
 * `server.js` stays the entry point.
 *
 * Outside a production Next server (during `next build`, `next dev`, or any other process that
 * inherits `NODE_OPTIONS`) the file does nothing.
 */
import nodeModule, { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { rewriteFlight, rewriteHtml } from "./internal/flight.ts";
import { createStaticAssets, type StaticAssets } from "./internal/static-assets.ts";
import { createResolver, hasToken, isValidBasePath, normalizeBasePath } from "./internal/token.ts";

const LOG = "[next-runtime-basepath]";
const require = createRequire(import.meta.url);
// The CommonJS `fs` object is the one Next's compiled code reads its properties from.
const fs = require("node:fs") as typeof import("node:fs");

interface Context {
  mode: "standalone" | "start";
  /** Directory that contains `<distDir>`. */
  appDir: string;
  /** Real path of the standalone `server.js`, when that is the entry point. */
  entry?: string;
  distDir: string;
}

function fail(message: string): never {
  console.error(`${LOG} ${message}`);
  process.exit(1);
}

/** Decides whether this process is a production Next server, and where its build output is. */
function detect(): Context | undefined {
  const env = process.env;
  if (env.NEXT_RUNTIME_BASEPATH === "off") return undefined;
  // Build and dev workers inherit NODE_OPTIONS; they must see the build output untouched.
  if (env.IS_NEXT_WORKER || env.NEXT_PRIVATE_WORKER || env.NEXT_PRIVATE_BUILD_WORKER) return undefined;
  if (env.NEXT_PHASE === "phase-production-build") return undefined;

  // `next-runtime-basepath start` announces the app directory before it hands over to `next start`.
  const startDir = env.__NEXT_RUNTIME_BASEPATH_START_DIR;
  if (startDir) {
    return { mode: "start", appDir: path.resolve(startDir), distDir: env.NEXT_RUNTIME_BASEPATH_DIST_DIR || ".next" };
  }

  const argvEntry = process.argv[1];
  if (!argvEntry) return undefined;
  let entry: string;
  let source: string;
  try {
    entry = fs.realpathSync(argvEntry);
    if (path.basename(entry) !== "server.js") return undefined;
    source = fs.readFileSync(entry, "utf8");
  } catch {
    return undefined;
  }
  // The marker Next writes into every standalone server.js.
  if (!source.includes("__NEXT_PRIVATE_STANDALONE_CONFIG")) return undefined;
  const distDir = env.NEXT_RUNTIME_BASEPATH_DIST_DIR || /"distDir":\s*"([^"]+)"/.exec(source)?.[1] || ".next";
  return { mode: "standalone", appDir: path.dirname(entry), entry, distDir };
}

function activate(context: Context): void {
  const env = process.env;
  const quiet = Boolean(env.NEXT_RUNTIME_BASEPATH_QUIET);

  if (typeof nodeModule.registerHooks !== "function") {
    fail(`Node.js ${process.versions.node} has no module.registerHooks. Node.js 22.15 or newer is required.`);
  }

  const basePath = normalizeBasePath(env.BASE_PATH);
  if (!isValidBasePath(basePath)) {
    fail(`BASE_PATH "${env.BASE_PATH}" is not supported. Use path segments made of letters, digits, "-" and "_", for example "/my-app" or "/team/app".`);
  }

  const distRoot = path.resolve(context.appDir, context.distDir);
  const originalReadFileSync = fs.readFileSync;

  // ── Self-check ─────────────────────────────────────────────────────────────────────────────
  let serverFiles: string;
  try {
    serverFiles = originalReadFileSync(path.join(distRoot, "required-server-files.json"), "utf8");
  } catch {
    fail(`No build output found in ${distRoot}. Run "next build" first, or set NEXT_RUNTIME_BASEPATH_DIST_DIR.`);
  }
  if (!hasToken(serverFiles)) {
    if (basePath === "") {
      if (!quiet) console.warn(`${LOG} the build in ${distRoot} has no base path placeholder; nothing to do.`);
      return;
    }
    // The worst outcome is a server that starts without any prefix and 404s every asset.
    fail(`BASE_PATH is "${basePath}", but the build in ${distRoot} was not made with the placeholder. Wrap your Next config with withRuntimeBasePath() and build again.`);
  }
  let config: Record<string, any> = {};
  try {
    config = (JSON.parse(serverFiles) as { config?: Record<string, any> }).config ?? {};
  } catch {
    // Leave the defaults; the checks below simply do not fire.
  }
  if (config.experimental?.sri?.algorithm) {
    fail("experimental.sri is enabled. Integrity hashes are computed from the placeholder build and would reject the rewritten chunks. Disable it to use a runtime base path.");
  }
  if (config.cacheComponents || config.experimental?.cacheComponents || config.experimental?.ppr) {
    fail("cacheComponents / Partial Prerendering is enabled. Its postponed state is length-prefixed and compressed, so the placeholder cannot be replaced in it. This is not supported yet.");
  }
  if (config.experimental?.isrFlushToDisk !== false) {
    fail("experimental.isrFlushToDisk is not disabled in this build. Next would write pages with the current base path back into the build directory. Build with withRuntimeBasePath(), which turns it off.");
  }
  if (fs.existsSync(path.join(distRoot, "server", "route-cache")) && !quiet) {
    console.warn(`${LOG} ${path.join(distRoot, "server", "route-cache")} exists. It was written by a server without this hook and may contain another base path; delete it.`);
  }
  if (typeof config.assetPrefix === "string" && config.assetPrefix !== "" && !hasToken(config.assetPrefix) && !quiet) {
    console.warn(`${LOG} a custom assetPrefix ("${config.assetPrefix}") is set. Assets served from another origin are not rewritten.`);
  }

  // ── Scope: the build output and the standalone entry, nothing else ─────────────────────────
  const resolve = createResolver(basePath);
  const roots = new Set([distRoot]);
  try {
    roots.add(fs.realpathSync(distRoot));
  } catch {
    // Same directory.
  }
  const inScope = (file: string): boolean => {
    if (file === context.entry) return true;
    for (const root of roots) if (file.startsWith(root + path.sep)) return true;
    return false;
  };
  const toPath = (file: unknown): string | undefined => {
    if (typeof file === "string") return path.resolve(file);
    if (file instanceof URL && file.protocol === "file:") return fileURLToPath(file);
    return undefined;
  };

  // ── 1) Module sources ─────────────────────────────────────────────────────────────────────
  nodeModule.registerHooks({
    load(url, loadContext, nextLoad) {
      const result = nextLoad(url, loadContext);
      if (result.source == null || !url.startsWith("file:")) return result;
      let file: string;
      try {
        file = fileURLToPath(url.split("?")[0] as string);
      } catch {
        return result;
      }
      if (!inScope(file)) return result;
      // The default loader hands the source over as bytes, not as a string.
      const source = typeof result.source === "string" ? result.source : Buffer.from(result.source as Uint8Array).toString("utf8");
      return hasToken(source) ? { ...result, source: resolve(source) } : result;
    },
  });

  // CommonJS sources that reach the compiler without passing through the hook above.
  const moduleProto = (nodeModule as unknown as { prototype: { _compile(content: string, filename: string): unknown } }).prototype;
  const originalCompile = moduleProto._compile;
  moduleProto._compile = function (content, filename) {
    return originalCompile.call(this, typeof content === "string" && hasToken(content) && inScope(filename) ? resolve(content) : content, filename);
  };

  // ── 2) File reads: manifests, prerendered HTML, RSC payloads ──────────────────────────────
  function transform<T>(file: unknown, content: T): T {
    const isString = typeof content === "string";
    if (!isString && !Buffer.isBuffer(content)) return content;
    if (!hasToken(content as string | Buffer)) return content;
    const filePath = toPath(file);
    if (!filePath || !inScope(filePath)) return content;

    if (filePath.endsWith(".rsc")) {
      const { buffer } = rewriteFlight(isString ? Buffer.from(content, "utf8") : (content as Buffer), resolve);
      return (isString ? buffer.toString("utf8") : buffer) as T;
    }
    const text = isString ? content : (content as Buffer).toString("utf8");
    const replaced = filePath.endsWith(".html") ? rewriteHtml(text, resolve) : resolve(text);
    return (isString ? replaced : Buffer.from(replaced, "utf8")) as T;
  }

  fs.readFileSync = function (this: unknown, file: unknown, options?: unknown) {
    return transform(file, (originalReadFileSync as Function).call(this, file, options));
  } as typeof fs.readFileSync;

  const originalPromisesReadFile = fs.promises.readFile;
  fs.promises.readFile = async function (this: unknown, file: unknown, options?: unknown) {
    return transform(file, await (originalPromisesReadFile as Function).call(this, file, options));
  } as typeof fs.promises.readFile;

  const originalReadFile = fs.readFile;
  fs.readFile = function (this: unknown, file: unknown, ...rest: unknown[]) {
    const callback = rest[rest.length - 1];
    if (typeof callback !== "function") return (originalReadFile as Function).call(this, file, ...rest);
    const wrapped = (error: unknown, content: unknown) => callback(error, error ? content : transform(file, content));
    return (originalReadFile as Function).call(this, file, ...rest.slice(0, -1), wrapped);
  } as typeof fs.readFile;

  // ESM code that imported `readFileSync` by name has its own binding; refresh those too.
  nodeModule.syncBuiltinESMExports();

  // ── 3) Environment ────────────────────────────────────────────────────────────────────────
  // One source for the value: code that reads either variable at runtime sees the same string.
  env.BASE_PATH = basePath;
  env.NEXT_PUBLIC_BASE_PATH = basePath;
  env.__NEXT_RUNTIME_BASEPATH_ACTIVE = "1";

  // ── 4) Client assets and unprefixed pass-through, in front of every HTTP listener ─────────
  let headerRules: { regex: string }[] = [];
  try {
    headerRules = (JSON.parse(resolve(originalReadFileSync(path.join(distRoot, "routes-manifest.json"), "utf8"))) as { headers?: { regex: string }[] }).headers ?? [];
  } catch {
    // No custom headers.
  }

  // Next's own matcher for `has` / `missing` conditions, loaded on first use.
  let matchHas: ((...args: unknown[]) => false | object) | null | undefined;
  const lazyMatchHas = (...args: unknown[]): false | object => {
    if (matchHas === undefined) {
      try {
        const appRequire = createRequire(path.join(context.appDir, "noop.js"));
        matchHas = (appRequire("next/dist/shared/lib/router/utils/prepare-destination") as { matchHas?: typeof matchHas }).matchHas ?? null;
      } catch {
        matchHas = null;
      }
    }
    return matchHas ? matchHas(...args) : false;
  };

  const startedAt = Date.now();
  const assets: StaticAssets = createStaticAssets({
    staticRoot: path.join(distRoot, "static"),
    basePath,
    resolve,
    readFileSync: originalReadFileSync as (file: string, encoding: "utf8") => string,
    readdirSync: fs.readdirSync as never,
    headerRules,
    matchHas: lazyMatchHas as never,
    compress: config.compress,
    generateEtags: config.generateEtags,
  });

  // Requests that arrive without the prefix but should reach the app anyway (health probes).
  const unprefixed = (env.BASE_PATH_UNPREFIXED ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const isUnprefixed = (pathname: string): boolean =>
    unprefixed.some((rule) => (rule.endsWith("/*") ? pathname.startsWith(rule.slice(0, -1)) : pathname === rule));

  function intercept(req: IncomingMessage, res: ServerResponse): boolean {
    if (basePath !== "" && unprefixed.length > 0) {
      const url = req.url ?? "";
      const pathname = url.split("?")[0] as string;
      if (isUnprefixed(pathname)) {
        // Forwarded to the real handler, never answered with a made-up 200.
        req.url = `${basePath}${url}`;
        return false;
      }
    }
    return assets.handle(req, res);
  }

  let checkedConfig = false;
  for (const moduleName of ["node:http", "node:https"] as const) {
    const net = require(moduleName) as typeof import("node:http");
    const originalCreateServer = net.createServer;
    net.createServer = function (this: unknown, ...args: unknown[]) {
      if (!checkedConfig && context.mode === "standalone") {
        checkedConfig = true;
        // server.js publishes its config literal here before it creates the server.
        if (hasToken(env.__NEXT_PRIVATE_STANDALONE_CONFIG ?? "")) {
          fail("the placeholder is still present in the server config. The module hook did not see server.js; please report this with your Node.js and Next.js versions.");
        }
      }
      const server = (originalCreateServer as Function).apply(this, args) as Server;
      const emit = server.emit;
      server.emit = function (this: Server, event: string, ...eventArgs: unknown[]) {
        if (event === "request" && intercept(eventArgs[0] as IncomingMessage, eventArgs[1] as ServerResponse)) return true;
        return (emit as Function).call(this, event, ...eventArgs);
      } as typeof server.emit;
      return server;
    } as typeof net.createServer;
  }
  nodeModule.syncBuiltinESMExports();

  if (!quiet) {
    console.log(`${LOG} base path ${basePath === "" ? "(root)" : `"${basePath}"`}, ${assets.size} client assets rewritten in memory, ready in ${Date.now() - startedAt}ms`);
  }
}

const context = detect();
if (context) activate(context);
