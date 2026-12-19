/**
 * Which Node.js releases the preload hook runs on.
 *
 * `module.registerHooks` exists since 22.15, but the releases before the ones below return
 * `undefined` from some `require()` calls while a load hook is registered (seen on a package
 * resolved through its `exports` map), so a CommonJS server crashes during startup.
 * Found by running the integration tests on each release.
 */
export const SUPPORTED_NODE = "22.22.3+, 24.11.1+ or 26+";

export function hasReliableModuleHooks(version: string = process.versions.node): boolean {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  if (major === 22) return minor > 22 || (minor === 22 && patch >= 3);
  if (major === 24) return minor > 11 || (minor === 11 && patch >= 1);
  if (major === 25) return minor >= 2;
  return major >= 26;
}
