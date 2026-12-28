import { ComicError, type ByteSource } from "../source.ts";
import { isPage, type Entry } from "./types.ts";

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** Un ZIP trae el índice al final: con dos lecturas alcanza. */
export async function indexZip(source: ByteSource, signal: AbortSignal): Promise<Entry[]> {
  const tailAt = Math.max(0, source.size - 65557);
  const tail = await source.read(tailAt, source.size, signal);
  const v = view(tail);
  let e = tail.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new ComicError("El CBZ está dañado o incompleto.");
  const size = v.getUint32(e + 12, true), offset = v.getUint32(e + 16, true);
  if (offset === 0xffffffff || v.getUint16(e + 10, true) === 0xffff) throw new ComicError("Los CBZ de más de 4 GB todavía no se pueden abrir.");

  const dir = offset >= tailAt ? tail.subarray(offset - tailAt, offset - tailAt + size) : await source.read(offset, offset + size, signal);
  const d = view(dir);
  const all: (Entry & { page: boolean })[] = [];
  for (let p = 0; p + 46 <= dir.length && d.getUint32(p, true) === 0x02014b50;) {
    const flags = d.getUint16(p + 8, true), method = d.getUint16(p + 10, true), nameLength = d.getUint16(p + 28, true);
    const name = new TextDecoder(flags & 0x800 ? "utf-8" : "latin1").decode(dir.subarray(p + 46, p + 46 + nameLength));
    const page = isPage(name);
    if (page && flags & 1) throw new ComicError("Este CBZ tiene contraseña.");
    if (page && method !== 0 && method !== 8) throw new ComicError("Este CBZ usa una compresión que la web no reconoce.");
    const start = d.getUint32(p + 42, true);
    // El largo de la cabecera local no está en el índice; se deja margen y se recorta al abrir.
    const packed = d.getUint32(p + 20, true);
    const end = Math.min(offset, start + 30 + nameLength + 1024 + packed);
    all.push({ name, start, end, packed, method: method === 0 ? "store" : "deflate", page });
    p += 46 + nameLength + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
  }
  return all.filter(x => x.page).map(({ page: _, ...entry }) => entry);
}

export async function unzip(data: Uint8Array, method: "store" | "deflate", packed: number): Promise<Uint8Array> {
  const v = view(data);
  if (v.getUint32(0, true) !== 0x04034b50) throw new ComicError("El CBZ está dañado.");
  const at = 30 + v.getUint16(26, true) + v.getUint16(28, true);
  const body = data.slice(at, at + packed);
  if (method === "store") return body;
  const stream = new Blob([body]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
