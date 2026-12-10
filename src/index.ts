/**
 * Helpers for the URLs Next does not prefix for you.
 *
 * `<Link>`, `useRouter()` and `redirect()` add the base path on their own. Everything written
 * by hand does not: `window.location`, `history.pushState`, `fetch("/api/...")`, a raw
 * `<a href>`, metadata icons, a `Location` header in a route handler.
 *
 * The value is inlined at build time as a placeholder and replaced when the server starts.
 * A minifier that sees a string constant may evaluate `value.length` or `value === ""` during
 * the build, with the placeholder. Nothing in this file does length arithmetic or compares the
 * value with a literal, and code that uses it should not either: use these helpers.
 */
const inlined: string = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

/** The base path the app is served under, `""` at the root. */
export function getBasePath(): string {
  return inlined;
}

/**
 * Prefixes an app path with the base path.
 *
 * Absolute URLs, protocol-relative URLs, and query- or hash-only strings are returned as they
 * are. An already prefixed path is prefixed again: pass app paths, not browser paths.
 */
export function withBasePath(path: string): string {
  if (ABSOLUTE_URL.test(path) || path.startsWith("//")) return path;
  if (path.startsWith("?") || path.startsWith("#")) return path;
  return path.startsWith("/") ? `${inlined}${path}` : path;
}

/** Turns a browser path (`window.location.pathname`) into an app path. */
export function stripBasePath(path: string): string {
  if (path.startsWith(`${inlined}/`)) return path.replace(inlined, "");
  return path === inlined ? "/" : path;
}

/** True when the browser path lies under the base path. Always true at the root. */
export function hasBasePath(path: string): boolean {
  return path === inlined || path.startsWith(`${inlined}/`);
}
