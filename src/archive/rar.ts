import { ComicError, type ByteSource } from "../source.ts";
import { crc32, isPage, type Entry, type Progress } from "./types.ts";

/*
 * Un RAR no tiene índice: cada bloque dice dónde empieza el siguiente, así que hay que ir de uno en uno.
 * Se probó arrancar desde 16 lugares a la vez: tardaba 30 s en vez de 4 min con 678 páginas, pero Google lo
 * tomó por tráfico automático y bloqueó la conexión. De a uno alcanza, porque se puede leer mientras tanto.
 */

interface Block {
  next: number;
  end: boolean;
  entry?: Entry;
}

type Parsed = Block | "more" | null;

export const RAR4_SIGNATURE = Uint8Array.of(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00);
export const RAR5_SIGNATURE = Uint8Array.of(0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00);
/** Bloque principal vacío, para armar un RAR de una sola página. */
const RAR4_MAIN = Uint8Array.of(0xcf, 0x90, 0x73, 0, 0, 0x0d, 0, 0, 0, 0, 0, 0, 0);
const RAR5_MAIN = (() => {
  const body = Uint8Array.of(3, 1, 0, 0);
  const block = new Uint8Array(8);
  new DataView(block.buffer).setUint32(0, crc32(body), true);
  block.set(body, 4);
  return block;
})();

const HEADER_READ = 1024;

const SOLID = "Este CBR usa compresión sólida: hay que bajarlo entero para leerlo, y la web todavía no lo hace.";
const LOCKED = "Este CBR tiene contraseña.";
const VOLUMES = "Este CBR es parte de un RAR dividido en varios archivos.";

const latin = new TextDecoder("latin1");
const utf8 = new TextDecoder();

function parse4(b: Uint8Array, pos: number): Parsed {
  if (b.length < 7) return "more";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const type = b[2], flags = v.getUint16(3, true), head = v.getUint16(5, true);
  if (type < 0x72 || type > 0x7b || head < 7) return null;
  if (head > b.length) return "more";
  if ((crc32(b.subarray(2, head)) & 0xffff) !== v.getUint16(0, true)) return null;

  let next = pos + head;
  if (type === 0x73) {
    if (flags & 0x80) throw new ComicError(LOCKED);
    if (flags & 0x01) throw new ComicError(VOLUMES);
    if (flags & 0x08) throw new ComicError(SOLID);
  }
  if (type === 0x74 || flags & 0x8000) next += v.getUint32(7, true);
  if (type !== 0x74) return { next, end: type === 0x7b };

  const nameAt = flags & 0x100 ? 40 : 32;
  if (flags & 0x100) next += v.getUint32(32, true) * 2 ** 32;
  const raw = b.subarray(nameAt, nameAt + v.getUint16(26, true));
  // Con nombre Unicode, la parte anterior al cero es la versión simple: alcanza para ordenar.
  const zero = flags & 0x200 ? raw.indexOf(0) : -1;
  const name = zero >= 0 ? latin.decode(raw.subarray(0, zero)) : flags & 0x200 ? utf8.decode(raw) : latin.decode(raw);
  if ((flags & 0xe0) === 0xe0 || !isPage(name)) return { next, end: false };
  if (flags & 0x04) throw new ComicError(LOCKED);
  if (flags & 0x10) throw new ComicError(SOLID);
  return { next, end: false, entry: { name, start: pos, end: next, method: "rar4" } };
}

function parse5(b: Uint8Array, pos: number): Parsed {
  let p = 4;
  let short = false;
  const vint = () => {
    let value = 0;
    for (let i = 0; i < 10; i++) {
      if (p >= b.length) { short = true; return 0; }
      const byte = b[p++];
      value += (byte & 0x7f) * 2 ** (7 * i);
      if (!(byte & 0x80)) return value;
    }
    return value;
  };
  const head = vint();
  if (short) return "more";
  const stop = p + head;
  if (head < 2 || head > 2 * 1024 * 1024) return null;
  if (stop > b.length) return "more";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (crc32(b.subarray(4, stop)) !== v.getUint32(0, true)) return null;

  const type = vint(), flags = vint();
  if (flags & 1) vint();
  const data = flags & 2 ? vint() : 0;
  const next = pos + stop + data;
  if (type === 4) throw new ComicError(LOCKED);
  if (type === 1) {
    const archive = vint();
    if (archive & 1) throw new ComicError(VOLUMES);
    if (archive & 4) throw new ComicError(SOLID);
  }
  if (type !== 2) return { next, end: type === 5 };

  const file = vint();
  vint(); vint();
  if (file & 2) p += 4;
  if (file & 4) p += 4;
  const compression = vint();
  vint();
  const length = vint();
  const name = utf8.decode(b.subarray(p, p + length));
  if (file & 1 || !isPage(name)) return { next, end: false };
  if (compression & 0x40) throw new ComicError(SOLID);
  return { next, end: false, entry: { name, start: pos, end: next, method: "rar5" } };
}

/** Recorre desde `progress.next` y va sumando páginas. `onStep` avisa después de cada bloque. */
export async function indexRar(
  source: ByteSource, version: 4 | 5, progress: Progress, onStep: () => void, signal: AbortSignal,
) {
  const parse = version === 4 ? parse4 : parse5;
  progress.next ||= (version === 4 ? RAR4_SIGNATURE : RAR5_SIGNATURE).length;
  while (progress.next < source.size) {
    const pos = progress.next;
    let length = HEADER_READ, block: Parsed;
    do {
      const data = await source.read(pos, pos + length, signal);
      block = parse(data, pos);
      if (block === "more" && pos + length >= source.size) block = null;
      length *= 8;
    } while (block === "more");
    if (!block || block.next <= pos) throw new ComicError("El CBR está dañado o incompleto.");
    progress.next = block.next;
    if (block.entry) progress.entries.push(block.entry);
    onStep();
    if (block.end) break;
  }
}

/** Un RAR válido que contiene sólo la página bajada. */
export function singlePageRar(data: Uint8Array, method: "rar4" | "rar5"): Uint8Array<ArrayBuffer> {
  const [signature, main] = method === "rar4" ? [RAR4_SIGNATURE, RAR4_MAIN] : [RAR5_SIGNATURE, RAR5_MAIN];
  const out = new Uint8Array(signature.length + main.length + data.length);
  out.set(signature);
  out.set(main, signature.length);
  out.set(data, signature.length + main.length);
  return out;
}
