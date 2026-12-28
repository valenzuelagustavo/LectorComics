import { ComicError, type ByteSource } from "../source.ts";
import { indexRar } from "./rar.ts";
import { indexZip } from "./zip.ts";
import { byName, type Entry } from "./types.ts";

/** El formato se decide por contenido: muchos .cbr son en realidad ZIP. */
export async function indexComic(
  source: ByteSource, onEarly: (e: Entry) => Promise<unknown>, signal: AbortSignal,
): Promise<Entry[]> {
  const magic = latin(await source.read(0, 8, signal));
  let entries: Entry[];
  if (magic.startsWith("Rar!\x1a\x07\x01\x00")) entries = await indexRar(source, 5, onEarly, signal);
  else if (magic.startsWith("Rar!\x1a\x07\x00")) entries = await indexRar(source, 4, onEarly, signal);
  else if (magic.startsWith("PK")) entries = await indexZip(source, signal);
  else if (magic.startsWith("7z")) throw new ComicError("Es un 7z, y la web todavía no los abre.");
  else throw new ComicError("El archivo no es un CBR ni un CBZ.");
  if (!entries.length) throw new ComicError("El archivo no tiene páginas adentro.");
  return entries.sort(byName);
}

const latin = (b: Uint8Array) => String.fromCharCode(...b);
