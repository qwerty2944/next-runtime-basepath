import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const FIXTURES = (process.env.FIXTURES ?? "app-router,pages-router").split(",").filter((name) => fs.existsSync(path.join(repoRoot, "fixtures", name)));
export const TOKEN_NAME = ["__BASE", "PATH__"].join("_");

/** Root, shorter than the placeholder, exactly as long as it (14), longer and nested. */
export const BASE_PATHS = ["", "/a", "/abcdefghijklm", "/longer/nested-path_01"];

export const fixtureDir = (fixture: string) => path.join(repoRoot, "fixtures", fixture);
export const standaloneAppDir = (fixture: string) => path.join(fixtureDir(fixture), ".next", "standalone", "fixtures", fixture);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

export interface RunningServer {
  origin: string;
  /** origin + base path */
  url: string;
  basePath: string;
  logs: () => string;
  stop: () => Promise<void>;
}

export interface StartOptions {
  fixture: string;
  basePath: string;
  env?: Record<string, string>;
  /** Command line after `node`; defaults to the standalone server with the hook. */
  args?: string[];
  cwd?: string;
}

export async function spawnServer(options: StartOptions): Promise<{ child: ChildProcess; port: number; logs: () => string }> {
  const port = await freePort();
  let output = "";
  const child = spawn(process.execPath, options.args ?? ["--import", "./basepath-register.mjs", "server.js"], {
    cwd: options.cwd ?? standaloneAppDir(options.fixture),
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1", BASE_PATH: options.basePath, NEXT_TELEMETRY_DISABLED: "1", ...options.env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk) => (output += chunk));
  child.stderr?.on("data", (chunk) => (output += chunk));
  return { child, port, logs: () => output };
}

export async function startServer(options: StartOptions): Promise<RunningServer> {
  const { child, port, logs } = await spawnServer(options);
  const origin = `http://127.0.0.1:${port}`;
  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 3000).unref();
    });

  const deadline = Date.now() + 30_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited with ${child.exitCode}\n${logs()}`);
    try {
      await fetch(`${origin}${options.basePath}/`, { redirect: "manual" });
      break;
    } catch {
      if (Date.now() > deadline) {
        await stop();
        throw new Error(`server did not start\n${logs()}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  return { origin, url: origin + options.basePath, basePath: options.basePath, logs, stop };
}

/** Waits for the process to end and returns its exit code and output. */
export async function runToExit(options: StartOptions): Promise<{ code: number | null; output: string }> {
  const { child, logs } = await spawnServer(options);
  const code = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolve(null);
    }, 15_000);
    child.once("exit", (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode);
    });
  });
  return { code, output: logs() };
}

/** A request whose path is sent exactly as written (fetch would fold `./` and re-encode). */
export function rawRequest(origin: string, rawPath: string, init: { method?: string; headers?: Record<string, string> } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const { hostname, port } = new URL(origin);
    const request = http.request({ hostname, port, path: rawPath, method: init.method ?? "GET", headers: init.headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    request.on("error", reject);
    request.end();
  });
}

export function listFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  });
}

export interface FlightRow {
  id: string;
  tag: string;
  body: Buffer;
}

/** Reads a flight stream with the framing of the React client; throws when the framing is broken. */
export function parseFlight(buffer: Buffer): FlightRow[] {
  const rows: FlightRow[] = [];
  const prefixed = new Set("TAOobUSsLlGgMmV");
  let pos = 0;
  while (pos < buffer.length) {
    const colon = buffer.indexOf(":", pos);
    if (colon === -1) throw new Error(`no row id at byte ${pos}: ${JSON.stringify(buffer.toString("utf8", pos, pos + 60))}`);
    const id = buffer.toString("latin1", pos, colon);
    if (!/^[0-9a-f]*$/.test(id)) throw new Error(`broken row id ${JSON.stringify(id)} at byte ${pos}`);
    const tag = String.fromCharCode(buffer[colon + 1] as number);
    if (prefixed.has(tag)) {
      const comma = buffer.indexOf(",", colon);
      const length = Number.parseInt(buffer.toString("latin1", colon + 2, comma), 16);
      rows.push({ id, tag, body: buffer.subarray(comma + 1, comma + 1 + length) });
      pos = comma + 1 + length;
    } else {
      const end = buffer.indexOf("\n", colon);
      if (end === -1) throw new Error(`unterminated row ${id}`);
      rows.push({ id, tag: "", body: buffer.subarray(colon + 1, end) });
      pos = end + 1;
    }
  }
  return rows;
}

/** The flight stream inlined into an HTML document. */
export function inlinedFlight(html: string): Buffer {
  const chunks = [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((match) => JSON.parse(match[1] as string) as string);
  return Buffer.from(chunks.join(""), "utf8");
}

export const decodeHtml = (value: string) => value.replaceAll("&amp;", "&").replaceAll("&quot;", '"');
