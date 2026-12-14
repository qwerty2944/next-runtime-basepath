/**
 * Rewrites React Server Components payloads ("flight") without corrupting them.
 *
 * A flight stream is a sequence of rows, `<hex id>:<tag><payload>`. Most rows end at `\n`, but
 * large strings and binary chunks are length-prefixed: `<id>:<tag><hex byte length>,<body>`
 * with no terminator. Replacing text inside such a body changes its byte length, so the prefix
 * has to be written again. A plain search-and-replace (`sed`) leaves the old length in place
 * and the client stops parsing in the middle of the row.
 */
import type { Resolver } from "./token.ts";
import { hasToken } from "./token.ts";

/**
 * Length-prefixed row tags of the React flight client: text (`T`), ArrayBuffer and typed
 * arrays (`A O o U S s L l G g M m V`) and byte-stream chunks (`b`).
 */
const LENGTH_PREFIXED = new Set("TAOobUSsLlGgMmV".split("").map((c) => c.charCodeAt(0)));
const TEXT = "T".charCodeAt(0);
const COLON = 0x3a;
const COMMA = 0x2c;
const NEWLINE = 0x0a;

export interface FlightResult {
  buffer: Buffer;
  /** True when a length-prefixed text row had to be rewritten (a plain replace would have been wrong). */
  rewroteTextRow: boolean;
}

export function rewriteFlight(input: Buffer, resolve: Resolver): FlightResult {
  const out: Buffer[] = [];
  let rewroteTextRow = false;
  let pos = 0;

  while (pos < input.length) {
    const colon = input.indexOf(COLON, pos);
    if (colon === -1 || colon + 1 >= input.length) {
      out.push(plain(input.subarray(pos), resolve));
      break;
    }
    const tag = input[colon + 1] as number;

    if (LENGTH_PREFIXED.has(tag)) {
      const comma = input.indexOf(COMMA, colon + 2);
      const length = comma === -1 ? Number.NaN : Number.parseInt(input.toString("latin1", colon + 2, comma), 16);
      if (!Number.isInteger(length) || length < 0) {
        // Not a row we understand. Fall back to line handling so the rest is still rewritten.
        pos = pushLine(input, pos, colon, out, resolve);
        continue;
      }
      const bodyStart = comma + 1;
      const bodyEnd = Math.min(bodyStart + length, input.length);
      const body = input.subarray(bodyStart, bodyEnd);
      if (tag === TEXT && hasToken(body)) {
        const replaced = Buffer.from(resolve(body.toString("utf8")), "utf8");
        out.push(input.subarray(pos, colon + 2), Buffer.from(`${replaced.length.toString(16)},`, "latin1"), replaced);
        rewroteTextRow = true;
      } else {
        // Binary bodies are copied byte for byte.
        out.push(input.subarray(pos, bodyEnd));
      }
      pos = bodyEnd;
      continue;
    }

    pos = pushLine(input, pos, colon, out, resolve);
  }

  return { buffer: Buffer.concat(out), rewroteTextRow };
}

function pushLine(input: Buffer, pos: number, from: number, out: Buffer[], resolve: Resolver): number {
  let end = input.indexOf(NEWLINE, from);
  if (end === -1) end = input.length - 1;
  out.push(plain(input.subarray(pos, end + 1), resolve));
  return end + 1;
}

function plain(chunk: Buffer, resolve: Resolver): Buffer {
  return hasToken(chunk) ? Buffer.from(resolve(chunk.toString("utf8")), "utf8") : chunk;
}

// ── Flight inlined into prerendered HTML ─────────────────────────────────────────────────────
//
// Next embeds the flight stream of a prerendered page into its HTML as a series of
// `<script>self.__next_f.push([1,"<chunk>"])</script>` tags, or, with
// `experimental.externalBrowserRuntime`, as `<template data-next-flight="[1,&quot;<chunk>&quot;]">`
// elements whose attribute holds the same JSON, HTML-escaped. The chunks are arbitrary slices of
// the stream, so one length-prefixed text row can start in one tag and end in another.

/** `self.__next_f.push([1,"..."])` with a JSON string literal as the chunk. */
const TEXT_PUSH = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
const BINARY_PUSH = /self\.__next_f\.push\(\[3,/;
/** `<template data-next-flight="...">`; the attribute value contains no `"` (it is escaped). */
const TEMPLATE = /<template data-next-flight="([^"]*)">/g;

/** `<`, `>`, `&` and the two Unicode line separators. */
const HTML_UNSAFE = new RegExp(`[<>&${String.fromCharCode(0x2028, 0x2029)}]`, "g");

/** Same escaping Next applies when it writes the chunk into a script tag. */
function htmlEscapeJsonString(json: string): string {
  return json.replace(HTML_UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

const ATTRIBUTE_ESCAPES: Record<string, string> = { "&": "&amp;", '"': "&quot;", "'": "&#39;", "<": "&lt;", ">": "&gt;" };
const ATTRIBUTE_UNESCAPES: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#39;": "'", "&#x27;": "'", "&lt;": "<", "&gt;": ">" };

/** Same escaping Next applies when it writes the payload into the template attribute. */
function htmlEscapeAttribute(value: string): string {
  return value.replace(/[&"'<>]/g, (c) => ATTRIBUTE_ESCAPES[c] as string);
}

/** Undoes `htmlEscapeAttribute`. `undefined` for any other character reference. */
function htmlUnescapeAttribute(value: string): string | undefined {
  let ok = true;
  const text = value.replace(/&[^;&]*;/g, (entity) => {
    const c = ATTRIBUTE_UNESCAPES[entity];
    if (c === undefined) ok = false;
    return c ?? entity;
  });
  return ok ? text : undefined;
}

interface InlinedChunk {
  start: number;
  end: number;
  text: string;
  /** Writes a text chunk back in the same form. */
  write: (text: string) => string;
}

/**
 * The text chunks inlined into the document, in document order. `undefined` when a chunk is
 * binary or cannot be read, in which case the document is left to the plain replace.
 */
function inlinedChunks(html: string): InlinedChunk[] | undefined {
  const chunks: InlinedChunk[] = [];
  if (html.includes("__next_f.push(")) {
    if (BINARY_PUSH.test(html)) return undefined;
    for (const push of html.matchAll(TEXT_PUSH)) {
      let text: unknown;
      try {
        text = JSON.parse(push[1] as string);
      } catch {
        return undefined;
      }
      const start = push.index as number;
      chunks.push({ start, end: start + push[0].length, text: text as string, write: (chunk) => `self.__next_f.push([1,${htmlEscapeJsonString(JSON.stringify(chunk))}])` });
    }
  }
  if (html.includes("data-next-flight")) {
    for (const template of html.matchAll(TEMPLATE)) {
      const json = htmlUnescapeAttribute(template[1] as string);
      let payload: unknown;
      try {
        payload = json === undefined ? undefined : JSON.parse(json);
      } catch {
        return undefined;
      }
      if (!Array.isArray(payload)) return undefined;
      // Bootstrap (0) and form state (2) carry no stream data; binary chunks (3) are not handled.
      if (payload[0] === 3) return undefined;
      if (payload[0] !== 1) continue;
      if (typeof payload[1] !== "string") return undefined;
      const start = template.index as number;
      chunks.push({ start, end: start + template[0].length, text: payload[1], write: (chunk) => `<template data-next-flight="${htmlEscapeAttribute(JSON.stringify([1, chunk]))}">` });
    }
  }
  return chunks.sort((a, b) => a.start - b.start);
}

/**
 * Rewrites a prerendered HTML document.
 *
 * In the common case no length-prefixed text row contains the placeholder and the document is
 * rewritten with a plain replace. Otherwise the inlined chunks are joined, rewritten as one
 * flight stream and written back into the first chunk; the others become empty chunks, which
 * the client concatenates to the same stream.
 */
export function rewriteHtml(html: string, resolve: Resolver): string {
  const chunks = inlinedChunks(html);
  if (!chunks || chunks.length === 0) return resolve(html);

  const stream = chunks.map((chunk) => chunk.text).join("");
  if (!hasToken(stream)) return resolve(html);

  const { buffer, rewroteTextRow } = rewriteFlight(Buffer.from(stream, "utf8"), resolve);
  if (!rewroteTextRow) return resolve(html);

  const merged = buffer.toString("utf8");
  let out = "";
  let last = 0;
  chunks.forEach((chunk, index) => {
    out += resolve(html.slice(last, chunk.start));
    out += chunk.write(index === 0 ? merged : "");
    last = chunk.end;
  });
  return out + resolve(html.slice(last));
}
