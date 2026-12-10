/**
 * `withRuntimeBasePath()` — the Next config side of next-runtime-basepath.
 *
 * During `next build` it sets `basePath` to a placeholder; the preload hook replaces that
 * placeholder when the server starts. During `next dev` and `next start` the config is
 * evaluated in the server process, so the real `BASE_PATH` is used directly.
 */
import { normalizeBasePath, TOKEN } from "./internal/token.ts";

const PACKAGE_NAME = "next-runtime-basepath";

type ConfigObject = Record<string, any>;
type ConfigFunction = (phase: string, context: any) => ConfigObject | Promise<ConfigObject>;

/**
 * The base path to use in a given Next phase. Exported for setups that cannot use the wrapper
 * (for example when another plugin has to receive a plain config object).
 */
export function resolveBasePath(phase: string): string {
  const isServerPhase = phase === "phase-development-server" || phase === "phase-production-server";
  return isServerPhase ? normalizeBasePath(process.env.BASE_PATH) : TOKEN;
}

export function withRuntimeBasePath<T extends ConfigObject>(nextConfig?: T | ConfigFunction): ConfigFunction {
  return async (phase, context) => {
    const base: ConfigObject = (typeof nextConfig === "function" ? await nextConfig(phase, context) : nextConfig) ?? {};

    if (base.basePath) {
      throw new Error(`[${PACKAGE_NAME}] remove "basePath" from your Next config. It is set by withRuntimeBasePath() from the BASE_PATH environment variable.`);
    }
    if (base.output === "export") {
      throw new Error(`[${PACKAGE_NAME}] output: "export" has no server to replace the placeholder at runtime and is not supported.`);
    }
    if (phase === "phase-production-server" && !process.env.__NEXT_RUNTIME_BASEPATH_ACTIVE) {
      throw new Error(`[${PACKAGE_NAME}] this build contains a base path placeholder. Start it with "next-runtime-basepath start" instead of "next start" (or run the standalone server with --import).`);
    }

    if (base.experimental?.isrFlushToDisk === true) {
      throw new Error(`[${PACKAGE_NAME}] experimental.isrFlushToDisk cannot be enabled together with a runtime base path (see "Limitations" in the README).`);
    }

    const basePath = resolveBasePath(phase);
    // Code that Next does not bundle (externalized server packages) reads the variable at run
    // time. Give it the same value the bundled code gets inlined, including during prerender.
    process.env.NEXT_PUBLIC_BASE_PATH = basePath;

    const transpilePackages: string[] = Array.isArray(base.transpilePackages) ? base.transpilePackages : [];
    return {
      ...base,
      basePath,
      env: { ...base.env, NEXT_PUBLIC_BASE_PATH: basePath },
      // Next copies prerendered pages back into the build directory the first time it serves
      // them ("route cache") and after every revalidation. Those copies would contain the base
      // path of whichever server wrote them. Keep that cache in memory instead.
      experimental: { ...base.experimental, isrFlushToDisk: false },
      transpilePackages: transpilePackages.includes(PACKAGE_NAME) ? transpilePackages : [...transpilePackages, PACKAGE_NAME],
    };
  };
}

export default withRuntimeBasePath;
