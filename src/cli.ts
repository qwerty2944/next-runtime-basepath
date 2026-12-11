#!/usr/bin/env node
/**
 * next-runtime-basepath — command line.
 *
 *   next-runtime-basepath [prepare] [--dir <app>] [--dist <distDir>]
 *       Run after `next build`. Checks that the build carries the placeholder and copies the
 *       preload hook next to every standalone `server.js`.
 *
 *   next-runtime-basepath start [dir] [next start options]
 *       `next start` with the hook loaded.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hasToken } from "./internal/token.ts";

const NAME = "next-runtime-basepath";
const HOOK_FILE = "basepath-register.mjs";
const registerFile = fileURLToPath(new URL("./register.mjs", import.meta.url));

function fail(message: string): never {
  console.error(`[${NAME}] ${message}`);
  process.exit(1);
}

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  args.splice(index, 2);
  return value;
}

/** Every standalone entry point below `dir` (a monorepo build nests it under the app path). */
function findStandaloneServers(dir: string, found: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) findStandaloneServers(full, found);
    else if (entry.name === "server.js" && fs.readFileSync(full, "utf8").includes("__NEXT_PRIVATE_STANDALONE_CONFIG")) found.push(full);
  }
  return found;
}

function prepare(args: string[]): void {
  const appDir = path.resolve(option(args, "--dir") ?? ".");
  const distRoot = path.resolve(appDir, option(args, "--dist") ?? ".next");

  let serverFiles: string;
  try {
    serverFiles = fs.readFileSync(path.join(distRoot, "required-server-files.json"), "utf8");
  } catch {
    fail(`no build output in ${distRoot}. Run "next build" first (use --dir / --dist for another location).`);
  }
  if (!hasToken(serverFiles)) {
    fail("the build has no base path placeholder. Wrap your Next config with withRuntimeBasePath() from next-runtime-basepath/config and build again.");
  }

  const config = (JSON.parse(serverFiles) as { config?: Record<string, any> }).config ?? {};
  if (config.experimental?.sri?.algorithm) fail("experimental.sri is enabled; it cannot be combined with a runtime base path.");
  if (config.cacheComponents || config.experimental?.cacheComponents || config.experimental?.ppr) {
    fail("cacheComponents / Partial Prerendering is enabled; it is not supported yet.");
  }

  if (config.experimental?.isrFlushToDisk !== false) {
    fail("experimental.isrFlushToDisk is not disabled. Use withRuntimeBasePath(), which turns it off.");
  }

  const standalone = path.join(distRoot, "standalone");
  if (!fs.existsSync(standalone)) {
    console.log(`[${NAME}] placeholder build verified. No standalone output; start the app with "${NAME} start".`);
    return;
  }
  const servers = findStandaloneServers(standalone);
  if (servers.length === 0) fail(`no server.js found in ${standalone}.`);
  for (const server of servers) {
    const target = path.join(path.dirname(server), HOOK_FILE);
    fs.copyFileSync(registerFile, target);
    const relative = path.relative(standalone, path.dirname(server));
    const prefix = relative === "" ? "." : `./${relative.split(path.sep).join("/")}`;
    console.log(`[${NAME}] hook copied to ${path.relative(appDir, target)}`);
    console.log(`[${NAME}] start with:  BASE_PATH=/your-path node --import ${prefix}/${HOOK_FILE} ${prefix === "." ? "" : `${prefix.slice(2)}/`}server.js`);
  }
}

async function start(args: string[]): Promise<void> {
  // `next start [dir]`: the first argument that is not an option (or an option's value) is the directory.
  const optionsWithValue = new Set(["-p", "--port", "-H", "--hostname", "--keepAliveTimeout"]);
  let dir = ".";
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (optionsWithValue.has(arg)) i++;
    else if (!arg.startsWith("-")) {
      dir = arg;
      break;
    }
  }
  const appDir = path.resolve(dir);
  process.env.__NEXT_RUNTIME_BASEPATH_START_DIR = appDir;

  let nextBin: string;
  try {
    nextBin = createRequire(path.join(appDir, "noop.js")).resolve("next/dist/bin/next");
  } catch {
    fail(`cannot find "next" from ${appDir}.`);
  }
  await import(pathToFileURL(registerFile).href);
  process.argv = [process.argv[0] as string, nextBin, "start", ...args];
  await import(pathToFileURL(nextBin).href);
}

const [command, ...rest] = process.argv.slice(2);
if (command === "--help" || command === "-h" || command === "help") {
  console.log(`Usage:\n  ${NAME} [prepare] [--dir <app>] [--dist <distDir>]\n  ${NAME} start [dir] [next start options]`);
} else if (command === "start") await start(rest);
else if (command === undefined || command === "prepare" || command.startsWith("--")) prepare(command?.startsWith("--") ? [command, ...rest] : rest);
else fail(`unknown command "${command}". Try "${NAME} --help".`);
