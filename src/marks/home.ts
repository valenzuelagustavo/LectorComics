import { byTitle, fromBackup, matches, normalize, sorted, tagCounts, toBackup, toCsv, toMarkdown, type MarkedComic } from "./marks.ts";
import * as storage from "./storage.ts";
import { add, button, describe } from "./view.ts";

const MOST = 100;

/** Portada: todos los marcadores y notas de este navegador, con búsqueda, copia y exportación. */
export function createMarksHome(root: HTMLElement, open: (comic: MarkedComic, page: number | null) => void) {
  let tag = "";
  add(root, "h2", "", "Marcadores y notas");
  const body = add(root, "div");
  const search = add(body, "input");
  search.type = "search";
  search.placeholder = "Buscar por etiqueta, texto o comic";
  search.setAttribute("aria-label", "Buscar marcadores y notas");
  search.addEventListener("input", () => results());
  const tags = add(body, "div", "estilos");
  const list = add(body, "div", "marcas");
  const empty = add(root, "p", "nota", "Los que hagas mientras leés van a aparecer acá. Quedan guardados sólo en este navegador.");

  const tools = add(root, "div", "acciones");
  const exports = add(tools, "span", "acciones");
  add(exports, "span", "suave", "Exportar:");
  const day = () => new Date().toLocaleDateString("sv");
  button(exports, "Texto", () => download(`notas-de-comics-${day()}.md`, "text/markdown", toMarkdown(storage.loadAll())));
  button(exports, "Excel", () => download(`notas-de-comics-${day()}.csv`, "text/csv", toCsv(storage.loadAll())));
  button(exports, "Copia completa", () => download(`copia-lector-comics-${day()}.json`, "application/json", toBackup(storage.loadAll())));
  const file = add(root, "input");
  file.type = "file";
  file.accept = ".json,application/json";
  file.hidden = true;
  button(tools, "Importar copia", () => file.click());
  const status = add(root, "p", "nota");
  status.setAttribute("role", "status");
  file.addEventListener("change", async () => {
    const chosen = file.files?.[0];
    file.value = "";
    if (!chosen) return;
    const comics = fromBackup(await chosen.text());
    if (!comics) { status.textContent = "Ese archivo no es una copia completa del lector."; return; }
    try {
      const changed = storage.importAll(comics);
      status.textContent = changed ? `Se agregaron o actualizaron ${changed}.` : "Ya tenías todo lo que hay en esa copia.";
    } catch { status.textContent = "No se pudo guardar toda la copia: al navegador no le queda espacio."; }
    refresh();
  });

  function results(comics = storage.loadAll()) {
    list.replaceChildren();
    const found = byTitle(comics).flatMap(comic => sorted(comic.marks)
      .filter(m => matches(search.value, comic, m) && (!tag || m.tags.some(t => normalize(t) === tag)))
      .map(mark => ({ comic, mark })));
    for (const { comic, mark } of found.slice(0, MOST)) describe(add(list, "article"), mark, () => open(comic, mark.page), comic.title);
    if (!found.length) add(list, "p", "nota", "Ningún marcador ni nota coincide.");
    if (found.length > MOST) add(list, "p", "nota", `Se muestran ${MOST} de ${found.length}. Buscá para encontrar el resto.`);
  }

  function refresh() {
    const comics = storage.loadAll(), known = tagCounts(comics);
    body.hidden = exports.hidden = !comics.length;
    empty.hidden = comics.length > 0;
    if (!known.some(t => normalize(t.name) === tag)) tag = "";
    tags.replaceChildren();
    for (const { name, count } of known) {
      const chip = button(tags, `#${name} ${count}`, () => { tag = tag === normalize(name) ? "" : normalize(name); refresh(); });
      chip.setAttribute("aria-pressed", String(tag === normalize(name)));
    }
    results(comics);
  }

  refresh();
  return { refresh };
}

function download(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
