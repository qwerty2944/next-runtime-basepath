/**
 * `BASE_PATH_UNPREFIXED`: paths that are accepted without the base path and forwarded to the app.
 *
 * The request is forwarded with the prefix added in front of the raw path, and Next decodes and
 * folds dot segments afterwards. So the rule is matched against the decoded path, and a path
 * that dot segments would move elsewhere (`/api/health/../../admin`, `%2e%2e`) never matches:
 * otherwise an allowed prefix would reach every route.
 */
import path from "node:path";

/** `"/api/health,/api/internal/*"` → a test for raw request pathnames. */
export function createUnprefixedMatcher(setting: string | undefined): ((rawPathname: string) => boolean) | undefined {
  const rules = (setting ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (rules.length === 0) return undefined;

  return (rawPathname) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(rawPathname);
    } catch {
      return false;
    }
    // Dot segments, empty segments, a backslash or a NUL: not a path a probe sends.
    if (!pathname.startsWith("/") || path.posix.normalize(pathname) !== pathname || pathname.includes("\\") || pathname.includes("\0")) return false;
    return rules.some((rule) => {
      if (!rule.endsWith("/*")) return pathname === rule;
      // `/x/*` covers `/x` itself and everything below it.
      const base = rule.slice(0, -2);
      return pathname === base || pathname.startsWith(`${base}/`);
    });
  };
}
