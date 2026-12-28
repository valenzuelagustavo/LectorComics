// Arma archivos con WinRAR y 7-Zip (sólo Windows) y comprueba que se lean por partes.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExtractorFromData } from "node-unrar-js";
import { indexComic } from "../src/archive/index.ts";
import { singlePageRar } from "../src/archive/rar.ts";
import { unzip } from "../src/archive/zip.ts";
import { byName, type Entry, type Progress } from "../src/archive/types.ts";
import { parseDriveLink } from "../src/drive.ts";
import type { ByteSource } from "../src/source.ts";

const RAR = "C:/Program Files/WinRAR/Rar.exe", ZIP = "C:/Program Files/7-Zip/7z.exe";
let dir = "", pages = "";
const COUNT = 60;

before(() => {
  dir = mkdtempSync(join(tmpdir(), "lector-web-"));
  pages = join(dir, "páginas");
  mkdirSync(pages);
  for (let i = 1; i <= COUNT; i++)
    writeFileSync(join(pages, `página ${i}.jpg`), Buffer.concat([randomBytes(500_000 + i * 1000), Buffer.alloc(50_000, i)]));
  writeFileSync(join(pages, "leeme.txt"), "hola");
});
after(() => rmSync(dir, { recursive: true, force: true }));

const rar = (name: string, ...options: string[]) => {
  execFileSync(RAR, ["a", "-idq", "-ep1", "-r", ...options, join(dir, name), pages]);
  return join(dir, name);
};

function fileSource(path: string): ByteSource & { bytes: number } {
  const size = statSync(path).size;
  return {
    id: "x", name: path, version: "x", size, bytes: 0,
    async read(start, end) {
      const fd = openSync(path, "r"), data = new Uint8Array(Math.min(end, size) - start);
      readSync(fd, data, 0, data.length, start);
      closeSync(fd);
      this.bytes += data.length;
      return data;
    },
  };
}

async function extract(source: ByteSource, e: Entry): Promise<Uint8Array> {
  const data = await source.read(e.start, e.end);
  if (e.method === "store" || e.method === "deflate") return unzip(data, e.method, e.packed!);
  const extractor = await createExtractorFromData({ data: singlePageRar(data, e.method).buffer });
  return [...extractor.extract().files][0].extraction!;
}

async function list(source: ByteSource) {
  const progress: Progress = { next: 0, entries: [], done: false };
  await indexComic(source, progress, () => {}, new AbortController().signal);
  return progress.entries.sort(byName);
}

async function check(path: string) {
  const source = fileSource(path);
  const entries = await list(source);
  assert.equal(entries.length, COUNT);
  assert.ok(source.bytes < source.size * 0.9, "bajó demasiado para armar el índice");
  for (const n of [1, 2, 10, 37, COUNT]) {
    assert.match(entries[n - 1].name, new RegExp(`gina ${n}\\.jpg$`));
    assert.deepEqual(Buffer.from(await extract(source, entries[n - 1])), readFileSync(join(pages, `página ${n}.jpg`)));
  }
}

test("RAR5", () => check(rar("cinco.cbr", "-s-")));
test("RAR5 sin comprimir", () => check(rar("sin.cbr", "-m0")));
test("el índice sigue desde donde se cortó", async () => {
  const source = fileSource(rar("corte.cbr", "-m0")), read = source.read;
  const progress: Progress = { next: 0, entries: [], done: false };
  const run = () => indexComic(source, progress, () => {}, new AbortController().signal);
  let left = 20;
  source.read = function (a, b) { return left-- ? read.call(this, a, b) : Promise.reject(new Error("corte")); };
  await assert.rejects(run(), /corte/);
  const before = progress.entries.length;
  assert.ok(before > 10 && before < COUNT && !progress.done);
  const starts: number[] = [];
  source.read = function (a, b) { starts.push(a); return read.call(this, a, b); };
  await run();
  assert.equal(new Set(progress.entries.map(e => e.name)).size, COUNT);
  assert.ok(progress.done && Math.min(...starts) >= progress.entries[before - 1].end);
});
test("ZIP", () => {
  execFileSync(ZIP, ["a", "-tzip", "-bso0", join(dir, "z.zip"), pages]);
  return check(join(dir, "z.zip"));
});
test("un RAR sólido se rechaza con explicación", async () => {
  await assert.rejects(check(rar("solido.cbr", "-s")), /sólida/);
});
test("un RAR con contraseña se rechaza con explicación", async () => {
  await assert.rejects(check(rar("clave.cbr", "-hpsecreta")), /contraseña/);
});
test("RAR4 real, si está", async t => {
  const path = process.env.CBR_REAL;
  if (!path) return t.skip("definí CBR_REAL");
  const source = fileSource(path);
  const entries = await list(source);
  t.diagnostic(`${entries.length} páginas, índice con ${(source.bytes / 1e6).toFixed(1)} MB`);
  for (const e of [entries[0], entries[Math.floor(entries.length / 2)], entries.at(-1)!])
    assert.deepEqual([...(await extract(source, e)).subarray(0, 2)], [0xff, 0xd8]);
});
test("links de Drive", () => {
  const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345";
  assert.equal(parseDriveLink(`https://drive.google.com/file/d/${id}/view?usp=sharing`)?.id, id);
  assert.equal(parseDriveLink(`https://drive.google.com/open?id=${id}`)?.id, id);
  assert.deepEqual(parseDriveLink(`https://drive.google.com/file/d/${id}/view?resourcekey=0-abc`), { id, resourceKey: "0-abc" });
  assert.equal(parseDriveLink(`https://drive.google.com/drive/folders/${id}`), null);
  assert.equal(parseDriveLink(`https://otro.com/file/d/${id}/view`), null);
});
