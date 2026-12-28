import { ComicError, type ByteSource } from "../source.ts";
import { indexRar } from "./rar.ts";
import { indexZip } from "./zip.ts";
import type { Progress } from "./types.ts";

/** Completa `progress`, en orden de archivo. El formato se decide por contenido: muchos .cbr son ZIP. */
export async function indexComic(source: ByteSource, progress: Progress, onStep: () => void, signal: AbortSignal) {
  if (progress.done) return;
  const known = progress.entries[0]?.method;
  const magic = known ? "" : String.fromCharCode(...await source.read(0, 8, signal));
  if (known === "rar5" || magic.startsWith("Rar!\x1a\x07\x01\x00")) await indexRar(source, 5, progress, onStep, signal);
  else if (known === "rar4" || magic.startsWith("Rar!\x1a\x07\x00")) await indexRar(source, 4, progress, onStep, signal);
  else if (magic.startsWith("PK")) progress.entries = await indexZip(source, signal);
  else if (magic.startsWith("7z")) throw new ComicError("Es un 7z, y la web todavía no los abre.");
  else throw new ComicError("El archivo no es un CBR ni un CBZ.");
  if (!progress.entries.length) throw new ComicError("El archivo no tiene páginas adentro.");
  progress.done = true;
}
