/**
 * Serves the client assets (`<distDir>/static`) that contain the placeholder.
 *
 * Next streams static files with `send` (`fs.createReadStream`), which the read hooks do not
 * reach, and the browser needs the real base path inside those chunks (router config, chunk
 * loader, `url()` in CSS). Only files that actually contain the placeholder are answered here;
 * everything else is left to Next.
 */
import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { Resolver } from "./token.ts";
import { hasToken } from "./token.ts";

const CONTENT_TYPES: Record<string, string> = {
  ".js": "application/javascript; charset=UTF-8",
  ".mjs": "application/javascript; charset=UTF-8",
  ".css": "text/css; charset=UTF-8",
  ".json": "application/json; charset=UTF-8",
  ".map": "application/json; charset=UTF-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=UTF-8",
  ".html": "text/html; charset=UTF-8",
};

interface HeaderRule {
  regex: RegExp;
  headers: { key: string; value: string }[];
  has?: unknown[];
  missing?: unknown[];
}

type MatchHas = (req: IncomingMessage, query: Record<string, string>, has?: unknown[], missing?: unknown[]) => false | object;

export interface StaticAssetOptions {
  /** Absolute path of `<distDir>/static`. */
  staticRoot: string;
  /** Normalized base path, `""` for root. */
  basePath: string;
  resolve: Resolver;
  /** Unpatched `fs.readFileSync`. */
  readFileSync: (file: string, encoding: "utf8") => string;
  readdirSync: (dir: string, options: { withFileTypes: true }) => { name: string; isDirectory(): boolean }[];
  /** `headers` of routes-manifest.json, already resolved. */
  headerRules?: { regex: string; headers?: { key: string; value: string }[]; has?: unknown[]; missing?: unknown[] }[];
  /** Next's own `has`/`missing` matcher, when it could be loaded. */
  matchHas?: MatchHas;
  /** `compress` of the Next config (default true). */
  compress?: boolean;
  /** `generateEtags` of the Next config (default true). */
  generateEtags?: boolean;
}

interface CachedAsset {
  body: Buffer;
  gzip?: Buffer;
  etag: string;
}

export interface StaticAssets {
  /** Number of files that contain the placeholder. */
  size: number;
  /** Rules that could not be applied because Next's matcher was not available. */
  skippedConditionalRules: number;
  /** Answers the request and returns true, or returns false to let Next handle it. */
  handle(req: IncomingMessage, res: ServerResponse): boolean;
}

export function createStaticAssets(options: StaticAssetOptions): StaticAssets {
  const { staticRoot, basePath, resolve, readFileSync, readdirSync } = options;
  const prefix = `${basePath}/_next/static/`;
  const tokenFiles = new Set<string>();
  const cache = new Map<string, CachedAsset>();

  (function scan(dir: string): void {
    let entries: { name: string; isDirectory(): boolean }[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scan(full);
      } else if (path.extname(entry.name) in CONTENT_TYPES) {
        try {
          if (hasToken(readFileSync(full, "utf8"))) tokenFiles.add(path.relative(staticRoot, full).split(path.sep).join("/"));
        } catch {
          // Unreadable files stay with Next.
        }
      }
    }
  })(staticRoot);

  let skippedConditionalRules = 0;
  const rules: HeaderRule[] = [];
  for (const rule of options.headerRules ?? []) {
    const conditional = Boolean(rule.has?.length || rule.missing?.length);
    if (conditional && !options.matchHas) {
      skippedConditionalRules += 1;
      continue;
    }
    try {
      rules.push({ regex: new RegExp(rule.regex), headers: rule.headers ?? [], has: rule.has, missing: rule.missing });
    } catch {
      // A rule Next itself could not have compiled; ignore.
    }
  }

  function load(rel: string): CachedAsset | undefined {
    const cached = cache.get(rel);
    if (cached) return cached;
    let body: Buffer;
    try {
      body = Buffer.from(resolve(readFileSync(path.join(staticRoot, rel), "utf8")), "utf8");
    } catch {
      return undefined;
    }
    const asset: CachedAsset = { body, etag: `W/"${createHash("sha1").update(body).digest("hex").slice(0, 27)}"` };
    cache.set(rel, asset);
    return asset;
  }

  function handle(req: IncomingMessage, res: ServerResponse): boolean {
    if (tokenFiles.size === 0) return false;
    const url = req.url ?? "";
    const queryStart = url.indexOf("?");
    const rawPathname = queryStart === -1 ? url : url.slice(0, queryStart);

    // Same shape Next gives the path before `send`: decoded, dot segments folded. Without this,
    // `chunks/./x.js` or `%63hunks/x.js` would reach the raw file on disk.
    let pathname: string;
    try {
      pathname = path.posix.normalize(decodeURIComponent(rawPathname));
    } catch {
      return false;
    }
    if (!pathname.startsWith(prefix)) return false;
    const rel = pathname.slice(prefix.length);
    // Membership in the scanned set is the traversal guard: only files found under staticRoot.
    if (!tokenFiles.has(rel)) return false;
    const asset = load(rel);
    if (!asset) return false;

    const headers: Record<string, string> = {
      "content-type": CONTENT_TYPES[path.extname(rel)] ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
      vary: "Accept-Encoding",
    };
    if (options.generateEtags !== false) headers.etag = asset.etag;

    if (rules.length > 0) {
      const query = Object.fromEntries(new URLSearchParams(queryStart === -1 ? "" : url.slice(queryStart + 1)));
      for (const rule of rules) {
        if (!rule.regex.test(pathname)) continue;
        if ((rule.has?.length || rule.missing?.length) && !options.matchHas?.(req, query, rule.has, rule.missing)) continue;
        for (const { key, value } of rule.headers) headers[key.toLowerCase()] = value;
      }
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { ...headers, allow: "GET, HEAD" });
      res.end();
      return true;
    }

    const ifNoneMatch = req.headers["if-none-match"];
    if (options.generateEtags !== false && ifNoneMatch && etagMatches(ifNoneMatch, asset.etag)) {
      res.writeHead(304, headers);
      res.end();
      return true;
    }

    let body = asset.body;
    if (options.compress !== false && acceptsGzip(req.headers["accept-encoding"])) {
      asset.gzip ??= gzipSync(asset.body);
      body = asset.gzip;
      headers["content-encoding"] = "gzip";
    }
    headers["content-length"] = String(body.length);
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
    return true;
  }

  return { size: tokenFiles.size, skippedConditionalRules, handle };
}

/** Weak comparison over a comma-separated list, as RFC 9110 asks for `If-None-Match`. */
function etagMatches(header: string, etag: string): boolean {
  const opaque = (tag: string) => tag.trim().replace(/^W\//, "");
  return header.split(",").some((candidate) => candidate.trim() === "*" || opaque(candidate) === opaque(etag));
}

function acceptsGzip(header: string | string[] | undefined): boolean {
  const value = Array.isArray(header) ? header.join(",") : (header ?? "");
  return value.split(",").some((part) => {
    const [coding, ...params] = part.trim().split(";");
    if (coding?.trim().toLowerCase() !== "gzip") return false;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    return q === undefined || Number.parseFloat(q.slice(2)) > 0;
  });
}
