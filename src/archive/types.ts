export type Method = "store" | "deflate" | "rar4" | "rar5";

/** Una página dentro del archivo. `start`..`end` es todo lo que hay que bajar para mostrarla. */
export interface Entry {
  name: string;
  start: number;
  end: number;
  method: Method;
  /** Sólo ZIP: bytes comprimidos, porque `end` lleva un margen. */
  packed?: number;
}

/** Cuánto se recorrió de un archivo. Se guarda para seguir otro día desde el mismo lugar. */
export interface Progress { next: number; entries: Entry[]; done: boolean }

const IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
export const isPage = (name: string) => IMAGE.test(name) && !/(^|[\\/])(__MACOSX[\\/]|\._)/.test(name);

const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
export const byName = (a: Entry, b: Entry) => collator.compare(a.name, b.name);

let table: Uint32Array | undefined;
export function crc32(data: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  let c = 0xffffffff;
  for (const b of data) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
