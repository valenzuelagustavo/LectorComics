import { merge, type Mark, type MarkedComic } from "./marks.ts";

/*
 * Marcadores y notas en este navegador, una clave por comic. A diferencia del resto de lo guardado, esto lo
 * escribió la persona: si no se puede guardar, los errores se muestran en vez de ignorarse.
 */
const PREFIX = "marcas:";

export function load(id: string): MarkedComic | undefined {
  try { return JSON.parse(localStorage.getItem(PREFIX + id) ?? "null") ?? undefined; } catch { return undefined; }
}

export function loadAll(): MarkedComic[] {
  try {
    return Object.keys(localStorage).filter(k => k.startsWith(PREFIX))
      .map(k => load(k.slice(PREFIX.length))).filter(c => c !== undefined && c.marks.length > 0) as MarkedComic[];
  } catch { return []; }
}

function save(comic: MarkedComic) {
  if (comic.marks.length) localStorage.setItem(PREFIX + comic.id, JSON.stringify(comic));
  else localStorage.removeItem(PREFIX + comic.id);
  // Pide que el navegador no lo borre cuando le falte espacio.
  void navigator.storage?.persist?.().catch(() => {});
}

type About = Omit<MarkedComic, "marks">;

/** Se relee antes de escribir, por si el mismo comic está abierto en otra pestaña. */
export function put(about: About, mark: Mark) {
  const marks = load(about.id)?.marks.filter(m => m.id !== mark.id) ?? [];
  save({ ...about, marks: [...marks, mark] });
}

export function remove(about: About, id: string) {
  save({ ...about, marks: load(about.id)?.marks.filter(m => m.id !== id) ?? [] });
}

/** Devuelve cuántos marcadores y notas se agregaron o actualizaron. */
export function importAll(comics: MarkedComic[]): number {
  let changed = 0;
  for (const comic of comics) {
    const mine = load(comic.id), before = new Map(mine?.marks.map(m => [m.id, m.updatedUtc]));
    const marks = merge(mine?.marks ?? [], comic.marks);
    changed += marks.filter(m => before.get(m.id) !== m.updatedUtc).length;
    save({ ...comic, ...mine, marks });
  }
  return changed;
}
