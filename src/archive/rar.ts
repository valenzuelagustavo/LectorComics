import { ComicError, type ByteSource } from "../source.ts";
import { crc32, isPage, type Entry } from "./types.ts";

/*
 * Un RAR no tiene índice: cada bloque dice dónde empieza el siguiente. Recorrerlo de punta a punta
 * son cientos de pedidos en fila, así que se arranca desde varios lugares a la vez. Para engancharse
 * en el medio se busca una cabecera de archivo cuyo CRC sea válido.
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
const SYNC_READ = 256 * 1024;
const BYTES_PER_WALKER = 8 * 1024 * 1024;
const MAX_WALKERS = 16;
/** Las búsquedas son lo único pesado del índice: de a pocas, para no frenar la página que se mira. */
const MAX_SYNCS = 3;

const SOLID = "Este CBR usa compresión sólida: hay que bajarlo entero para leerlo, y la web todavía no lo hace.";
const LOCKED = "Este CBR tiene contraseña.";
const VOLUMES = "Este CBR es parte de un RAR dividido en varios archivos.";

const latin = new TextDecoder("latin1");
const utf8 = new TextDecoder();

function parse4(b: Uint8Array, at: number, pos: number, scanning: boolean): Parsed {
  if (at + 7 > b.length) return "more";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const type = b[at + 2], flags = v.getUint16(at + 3, true), head = v.getUint16(at + 5, true);
  if (type < 0x72 || type > 0x7b || head < 7) return null;
  if (scanning && (type !== 0x74 || head < 33 || head > 2048)) return null;
  if (at + head > b.length) return "more";
  if ((crc32(b.subarray(at + 2, at + head)) & 0xffff) !== v.getUint16(at, true)) return null;

  let next = pos + head;
  if (type === 0x73) {
    if (flags & 0x80) throw new ComicError(LOCKED);
    if (flags & 0x01) throw new ComicError(VOLUMES);
    if (flags & 0x08) throw new ComicError(SOLID);
  }
  if (type === 0x74 || flags & 0x8000) next += v.getUint32(at + 7, true);
  if (type !== 0x74) return { next, end: type === 0x7b };

  const nameAt = flags & 0x100 ? 40 : 32;
  if (flags & 0x100) next += v.getUint32(at + 32, true) * 2 ** 32;
  const raw = b.subarray(at + nameAt, at + nameAt + v.getUint16(at + 26, true));
  // Con nombre Unicode, la parte anterior al cero es la versión simple: alcanza para ordenar.
  const zero = flags & 0x200 ? raw.indexOf(0) : -1;
  const name = zero >= 0 ? latin.decode(raw.subarray(0, zero)) : flags & 0x200 ? utf8.decode(raw) : latin.decode(raw);
  if ((flags & 0xe0) === 0xe0 || !isPage(name)) return { next, end: false };
  if (flags & 0x04) throw new ComicError(LOCKED);
  if (flags & 0x10) throw new ComicError(SOLID);
  return { next, end: false, entry: { name, start: pos, end: next, method: "rar4" } };
}

function parse5(b: Uint8Array, at: number, pos: number, scanning: boolean): Parsed {
  let p = at + 4;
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
  const body = p, stop = p + head;
  if (head < 2 || head > 2 * 1024 * 1024) return null;
  if (scanning && (head < 12 || head > 2048 || b[p] !== 2)) return null;
  if (stop > b.length) return "more";
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (crc32(b.subarray(at + 4, stop)) !== v.getUint32(at, true)) return null;

  const type = vint(), flags = vint();
  if (flags & 1) vint();
  const data = flags & 2 ? vint() : 0;
  const next = pos + (body - at) + head + data;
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

/**
 * Lista las páginas. `onEarly` va entregando las del principio, en orden de archivo, para poder leer sin
 * esperar al resto. El recorrido en paralelo espera a que se muestre la primera, para no quitarle velocidad.
 */
export async function indexRar(
  source: ByteSource, version: 4 | 5, onEarly: (e: Entry) => Promise<unknown>, signal: AbortSignal,
): Promise<Entry[]> {
  const parse = version === 4 ? parse4 : parse5;
  const origin = (version === 4 ? RAR4_SIGNATURE : RAR5_SIGNATURE).length;
  const blocks = new Map<number, Block>();
  let pages = 0;
  let firstShown: () => void;
  const gate = new Promise<void>(ok => firstShown = ok);

  async function walk(pos: number, head = false) {
    // Se frena al llegar a un tramo que ya recorrió otro.
    while (pos < source.size && !blocks.has(pos)) {
      let length = HEADER_READ, block: Parsed;
      do {
        const data = await source.read(pos, pos + length, signal);
        block = parse(data, 0, pos, false);
        if (block === "more" && pos + length >= source.size) block = null;
        length *= 8;
      } while (block === "more");
      if (!block || block.next <= pos) throw new ComicError("El CBR está dañado o incompleto.");
      if (blocks.has(pos)) return;
      blocks.set(pos, block);
      if (block.entry) {
        pages++;
        if (head) {
          const shown = onEarly(block.entry);
          // Sólo la primera abre el paso: las siguientes no esperan a que se muestre nada.
          if (pages === 1) void shown.then(firstShown, firstShown);
        }
      }
      if (block.end) return;
      pos = block.next;
    }
  }

  async function sync(from: number, to: number) {
    let tail = new Uint8Array();
    for (let pos = from; pos < to; pos += SYNC_READ) {
      const chunk = await source.read(pos, Math.min(pos + SYNC_READ, source.size), signal);
      const b = new Uint8Array(tail.length + chunk.length);
      b.set(tail); b.set(chunk, tail.length);
      const base = pos - tail.length;
      for (let i = 0; i < b.length; i++) {
        let found: Parsed = null;
        // Un falso candidato puede parecer sólido o con clave; el recorrido final decide.
        try { found = parse(b, i, base + i, true); } catch { continue; }
        if (found && found !== "more" && found.next <= source.size) return base + i;
      }
      // Una cabecera puede quedar cortada entre dos lecturas.
      tail = b.slice(-4096);
    }
  }

  const walkers = Math.max(1, Math.min(MAX_WALKERS, Math.floor(source.size / BYTES_PER_WALKER)));
  const step = source.size / walkers;
  // Si no hay ninguna página, `gate` nunca se abre y termina este recorrido.
  const head = walk(origin, true);
  const others = gate.then(async () => {
    const walks: Promise<void>[] = [];
    let turn = 1;
    await Promise.all(Array.from({ length: MAX_SYNCS }, async () => {
      while (turn < walkers) {
        const i = turn++;
        const found = await sync(Math.floor(step * i), Math.floor(step * (i + 1)));
        if (found !== undefined) {
          const walking = walk(found);
          walking.catch(() => {});
          walks.push(walking);
        }
      }
    }));
    await Promise.all(walks);
  });
  others.catch(() => {});
  await head;
  if (pages) await others;

  // Cadena completa desde el principio: descarta enganches falsos y completa huecos.
  const entries: Entry[] = [];
  for (let pos = origin; pos < source.size;) {
    if (!blocks.has(pos)) await walk(pos);
    const block = blocks.get(pos)!;
    if (block.entry) entries.push(block.entry);
    if (block.end) break;
    pos = block.next;
  }
  return entries;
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
