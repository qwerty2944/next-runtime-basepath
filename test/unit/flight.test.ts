import { describe, expect, it } from "vitest";
import { rewriteFlight, rewriteHtml } from "../../src/internal/flight.ts";
import { createResolver, hasToken, TOKEN } from "../../src/internal/token.ts";

const resolve = createResolver("/team/app");
const root = createResolver("");

/** `<id>:T<hex bytes>,<text>` */
function textRow(id: string, text: string): Buffer {
  const body = Buffer.from(text, "utf8");
  return Buffer.concat([Buffer.from(`${id}:T${body.length.toString(16)},`), body]);
}
function binaryRow(id: string, tag: string, body: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`${id}:${tag}${body.length.toString(16)},`), body]);
}
/** Minimal reader that follows the same framing as the React client. */
function parse(buffer: Buffer): { id: string; tag: string; body: Buffer }[] {
  const rows = [];
  const prefixed = new Set("TAOobUSsLlGgMmV");
  let pos = 0;
  while (pos < buffer.length) {
    const colon = buffer.indexOf(":", pos);
    const id = buffer.toString("latin1", pos, colon);
    const tag = String.fromCharCode(buffer[colon + 1] as number);
    if (prefixed.has(tag)) {
      const comma = buffer.indexOf(",", colon);
      const length = Number.parseInt(buffer.toString("latin1", colon + 2, comma), 16);
      rows.push({ id, tag, body: buffer.subarray(comma + 1, comma + 1 + length) });
      pos = comma + 1 + length;
    } else {
      const end = buffer.indexOf("\n", colon);
      rows.push({ id, tag: "", body: buffer.subarray(colon + 1, end) });
      pos = end + 1;
    }
  }
  return rows;
}

describe("rewriteFlight", () => {
  it("rewrites newline-terminated rows", () => {
    const input = Buffer.from(`0:["$","a",null,{"href":"${TOKEN}/about"}]\n1:I["x",["${TOKEN}/_next/static/chunks/a.js"],"default"]\n`);
    const { buffer, rewroteTextRow } = rewriteFlight(input, resolve);
    expect(buffer.toString()).toBe('0:["$","a",null,{"href":"/team/app/about"}]\n1:I["x",["/team/app/_next/static/chunks/a.js"],"default"]\n');
    expect(rewroteTextRow).toBe(false);
  });

  it("recomputes the byte length of a text row, including multi-byte text", () => {
    const text = `한글 텍스트 ${"x".repeat(1100)} see ${TOKEN}/docs and ${TOKEN}/한글`;
    const input = Buffer.concat([Buffer.from('0:["$1"]\n'), textRow("1", text), Buffer.from(`2:["${TOKEN}/after"]\n`)]);
    for (const [fn, expected] of [
      [resolve, text.replaceAll(TOKEN, "/team/app")],
      [root, text.replaceAll(TOKEN, "")],
    ] as const) {
      const { buffer, rewroteTextRow } = rewriteFlight(input, fn);
      const rows = parse(buffer);
      expect(rewroteTextRow).toBe(true);
      expect(rows.map((row) => row.id)).toEqual(["0", "1", "2"]);
      expect(rows[1]?.body.toString("utf8")).toBe(expected);
      expect(hasToken(buffer)).toBe(false);
    }
  });

  it.each("AOobUSsLlGgMmV".split(""))("copies a binary %s row byte for byte and keeps parsing after it", (tag) => {
    // Bytes that are not valid UTF-8, plus a newline and a colon that must not be read as framing.
    const body = Buffer.from([0xff, 0xfe, 0x0a, 0x3a, 0x00, 0x80, 0x2c]);
    const input = Buffer.concat([binaryRow("a", tag, body), Buffer.from(`b:["${TOKEN}/x"]\n`)]);
    const rows = parse(rewriteFlight(input, resolve).buffer);
    expect(rows[0]?.body.equals(body)).toBe(true);
    expect(rows[1]?.body.toString()).toBe('["/team/app/x"]');
  });

  it("does not treat a model row that starts with a letter as length-prefixed", () => {
    // `B` (blob reference) and `E` (error) rows are JSON terminated by a newline.
    const input = Buffer.from(`3:B["${TOKEN}/blob"]\n4:E{"digest":"x"}\n5:["${TOKEN}/y"]\n`);
    expect(rewriteFlight(input, resolve).buffer.toString()).toBe('3:B["/team/app/blob"]\n4:E{"digest":"x"}\n5:["/team/app/y"]\n');
  });

  it("returns the input unchanged when there is nothing to replace", () => {
    const input = Buffer.concat([textRow("1", "plain text"), Buffer.from('2:["/x"]\n')]);
    expect(rewriteFlight(input, resolve).buffer.equals(input)).toBe(true);
  });
});

describe("rewriteHtml", () => {
  const push = (chunk: string) => `<script>self.__next_f.push([1,${JSON.stringify(chunk).replace(/</g, "\\u003c")}])</script>`;
  const collect = (html: string) =>
    [...html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)].map((m) => JSON.parse(m[1] as string) as string).join("");

  it("uses a plain replace when no text row carries the placeholder", () => {
    const html = `<a href="${TOKEN}/about">x</a>${push(`0:["${TOKEN}/about"]\n`)}`;
    expect(rewriteHtml(html, resolve)).toBe(`<a href="/team/app/about">x</a>${push('0:["/team/app/about"]\n')}`);
  });

  it("fixes a text row that is split across two script tags", () => {
    const text = `<p>${"y".repeat(1200)} <a href="${TOKEN}/docs">docs</a> 한글</p>`;
    const stream = Buffer.concat([Buffer.from('0:["$1"]\n'), textRow("1", text), Buffer.from(`2:["${TOKEN}/z"]\n`)]).toString("utf8");
    const cut = stream.indexOf("yyyy") + 600;
    const html = `<html><body><a href="${TOKEN}/">home</a><script>self.__next_f.push([0])</script>${push(stream.slice(0, cut))}<div></div>${push(stream.slice(cut))}</body></html>`;

    for (const [fn, prefix] of [
      [resolve, "/team/app"],
      [root, ""],
    ] as const) {
      const out = rewriteHtml(html, fn);
      expect(hasToken(out)).toBe(false);
      expect(out).toContain(`<a href="${prefix}/">home</a>`);
      expect(out).toContain("<div></div>");
      const rows = parse(Buffer.from(collect(out), "utf8"));
      expect(rows.map((row) => row.id)).toEqual(["0", "1", "2"]);
      expect(rows[1]?.body.toString("utf8")).toBe(text.replaceAll(TOKEN, prefix));
      // The chunk is written back with the characters a script tag cannot contain escaped.
      expect(out).not.toMatch(/push\(\[1,"[^"]*<p>/);
    }
  });

  it("falls back to a plain replace for documents with binary chunks", () => {
    const html = `<script>self.__next_f.push([3,"AAAA"])</script>${push(`0:["${TOKEN}/a"]\n`)}`;
    expect(rewriteHtml(html, resolve)).toContain('0:[\\"/team/app/a\\"]');
  });

  describe("experimental.externalBrowserRuntime: <template data-next-flight>", () => {
    // Next's htmlEscapeAttributeString over JSON.stringify([1, chunk]).
    const escapeAttribute = (value: string) => value.replace(/[&"'<>]/g, (c) => ({ "&": "&amp;", '"': "&quot;", "'": "&#39;", "<": "&lt;", ">": "&gt;" })[c] as string);
    const template = (payload: unknown[]) => `<template data-next-flight="${escapeAttribute(JSON.stringify(payload))}"></template>`;
    // What the client does: JSON.parse(element.getAttribute("data-next-flight")).
    const collectTemplates = (html: string) =>
      [...html.matchAll(/<template data-next-flight="([^"]*)">/g)]
        .map((m) => JSON.parse((m[1] as string).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")) as unknown[])
        .filter((payload) => payload[0] === 1)
        .map((payload) => payload[1] as string)
        .join("");

    it("fixes a text row that is split across two templates", () => {
      const text = `<p class="x">${"y".repeat(1200)} <a href="${TOKEN}/docs?a=1&b='2'">docs</a> 한글</p>`;
      const stream = Buffer.concat([Buffer.from('0:["$1"]\n'), textRow("1", text), Buffer.from(`2:["${TOKEN}/z"]\n`)]).toString("utf8");
      const cut = stream.indexOf("yyyy") + 600;
      const html = `<html><body><a href="${TOKEN}/">home</a>${template([0])}${template([1, stream.slice(0, cut)])}<div></div>${template([1, stream.slice(cut)])}</body></html>`;

      for (const [fn, prefix] of [
        [resolve, "/team/app"],
        [root, ""],
      ] as const) {
        const out = rewriteHtml(html, fn);
        expect(hasToken(out)).toBe(false);
        expect(out).toContain(`<a href="${prefix}/">home</a>`);
        expect(out).toContain(`${template([0])}`);
        expect(out).toContain("<div></div>");
        const rows = parse(Buffer.from(collectTemplates(out), "utf8"));
        expect(rows.map((row) => row.id)).toEqual(["0", "1", "2"]);
        expect(rows[1]?.body.toString("utf8")).toBe(text.replaceAll(TOKEN, prefix));
        // Written back with Next's attribute escaping: no raw quote or angle bracket in the value.
        for (const m of out.matchAll(/data-next-flight="([^"]*)"/g)) expect(m[1]).not.toMatch(/[<>']/);
      }
    });

    it("uses a plain replace when no text row carries the placeholder", () => {
      const html = `${template([0])}${template([1, `0:["${TOKEN}/about"]\n`])}`;
      expect(rewriteHtml(html, resolve)).toBe(`${template([0])}${template([1, '0:["/team/app/about"]\n'])}`);
    });

    it("falls back to a plain replace for binary chunks", () => {
      const html = `${template([3, "AAAA"])}${template([1, `0:["${TOKEN}/a"]\n`])}`;
      expect(rewriteHtml(html, resolve)).toBe(`${template([3, "AAAA"])}${template([1, '0:["/team/app/a"]\n'])}`);
    });
  });

  it("handles documents without inlined flight", () => {
    expect(rewriteHtml(`<a href="${TOKEN}/x">`, root)).toBe('<a href="/x">');
  });
});
