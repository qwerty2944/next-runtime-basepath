/**
 * The placeholder that is baked into the build as `basePath`, and the functions that turn it
 * into the real base path at runtime.
 *
 * The name is assembled from parts on purpose: the preload hook rewrites every file of the
 * build output that contains the placeholder, and this package's own files must never match.
 */
export const TOKEN_NAME: string = ["__BASE", "PATH__"].join("_");
export const TOKEN: string = `/${TOKEN_NAME}`;

/**
 * `/` + name, optionally preceded by backslashes. Manifests carry regex sources such as
 * `^\/<placeholder>(?:\/)?$` (JSON-escaped: `^\\/<placeholder>`). On a root deployment the
 * whole thing has to vanish, backslashes included, or the remaining `\(` turns a group into a
 * literal parenthesis and every request fails with "Unmatched ')'".
 */
const PLAIN = new RegExp(`(\\\\*)/${TOKEN_NAME}`, "g");
/** `encodeURIComponent` form, as produced by `next/image` (`/_next/image?url=%2F<placeholder>%2F...`). */
const ENCODED = new RegExp(`%2F${TOKEN_NAME}`, "gi");

/** `/app`, `app/`, ` /app/ ` and `/` all describe a deployment; settle on one shape. Empty string = root. */
export function normalizeBasePath(raw: string | undefined | null): string {
  const value = (raw ?? "").trim();
  if (value === "" || value === "/") return "";
  const withSlash = value.startsWith("/") ? value : `/${value}`;
  return withSlash.replace(/\/+$/, "");
}

/**
 * The value ends up inside JS string literals, JSON, regex sources and URLs. Anything outside
 * this set would need a different escape in each of those places, so it is refused.
 */
export function isValidBasePath(basePath: string): boolean {
  return /^(\/[A-Za-z0-9_-]+)*$/.test(basePath);
}

export function hasToken(content: string | Uint8Array): boolean {
  return typeof content === "string" ? content.includes(TOKEN_NAME) : Buffer.from(content.buffer, content.byteOffset, content.byteLength).includes(TOKEN_NAME);
}

export type Resolver = (text: string) => string;

/** Returns the function that replaces every placeholder form in a piece of text. */
export function createResolver(basePath: string): Resolver {
  const encoded = encodeURIComponent(basePath);
  return (text) =>
    text.replace(ENCODED, encoded).replace(PLAIN, (_match, backslashes: string) => {
      if (basePath === "") return "";
      // Inside an escaped context (`\/`), nested segments keep the same escape: `\/a\/b`.
      return backslashes === "" ? basePath : basePath.replaceAll("/", `${backslashes}/`);
    });
}
