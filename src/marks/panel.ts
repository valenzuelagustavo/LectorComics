import { normalize, parseTags, sorted, tagCounts, type Mark, type MarkedComic } from "./marks.ts";
import * as storage from "./storage.ts";
import { add, button, describe, pageName } from "./view.ts";

interface Reader {
  /** Página que se está viendo, o null si todavía no tiene un número definitivo. */
  page(): number | null;
  goTo(page: number): void;
}

/** Panel del lector: marcadores y notas del comic abierto. */
export function createMarksPanel(root: HTMLElement, reader: Reader) {
  let about: Omit<MarkedComic, "marks"> | undefined;
  let finish: (() => boolean) | undefined;

  const actions = add(root, "div", "acciones");
  button(actions, "Marcar página", () => edit("bookmark"), "principal");
  button(actions, "Escribir nota", () => edit("note"));
  const status = add(root, "p", "nota");
  status.setAttribute("role", "status");
  const form = add(root, "form", "marca-form");
  form.hidden = true;
  const list = add(root, "div", "marcas");

  function attempt(run: () => void): boolean {
    try { run(); status.textContent = ""; return true; }
    catch { status.textContent = "No se pudo guardar: el navegador no tiene espacio o está en modo privado."; return false; }
  }

  function edit(type: Mark["type"], old?: Mark) {
    if (!about || (finish && !finish())) return;
    const page = old ? old.page : reader.page();
    if (page === null && !old) {
      status.textContent = "Las páginas de este comic todavía se están ordenando. Probá en un rato.";
      return;
    }
    const comic = about;
    status.textContent = "";
    form.replaceChildren();
    form.hidden = false;
    actions.hidden = true;
    add(form, "h3", "", `${old ? "Editar" : type === "note" ? "Nueva" : "Nuevo"} ${type === "note" ? "nota" : "marcador"}`);

    let whole: HTMLInputElement | undefined;
    const here = page ?? reader.page();
    if (type === "note" && here !== null) {
      const label = add(form, "label", "marca");
      whole = add(label, "input");
      whole.type = "checkbox";
      whole.checked = page === null;
      add(label, "span", "", `Es de todo el comic, no de la página ${here + 1}`);
    } else add(form, "p", "nota", pageName(page));

    const textLabel = add(form, "label", "campo", type === "note" ? "Nota" : "Comentario (opcional)");
    const text = add(textLabel, "textarea");
    text.rows = type === "note" ? 5 : 2;
    text.value = old?.text ?? "";

    let tags: HTMLInputElement | undefined;
    if (type === "bookmark") {
      const label = add(form, "label", "campo", "Etiquetas, separadas por coma");
      const input = tags = add(label, "input");
      input.type = "text";
      input.autocomplete = "off";
      input.placeholder = "villano, primera aparición";
      input.value = old?.tags.join(", ") ?? "";
      const known = tagCounts(storage.loadAll()).slice(0, 12);
      const chips = add(form, "div", "estilos");
      for (const { name } of known)
        button(chips, `#${name}`, () => {
          const now = parseTags(input.value);
          const rest = now.filter(t => normalize(t) !== normalize(name));
          input.value = (rest.length === now.length ? [...now, name] : rest).join(", ");
        });
    }

    const done = () => { finish = undefined; form.hidden = true; form.replaceChildren(); actions.hidden = false; refresh(); };
    const save = () => {
      const now = new Date().toISOString();
      return attempt(() => storage.put(comic, {
        id: old?.id ?? crypto.randomUUID(), type,
        page: whole ? (whole.checked ? null : here) : page,
        text: text.value.trim(), tags: parseTags(tags?.value ?? ""),
        createdUtc: old?.createdUtc ?? now, updatedUtc: now,
      }));
    };
    const start = text.value + "\n" + (tags?.value ?? "");
    // Si se cierra o se empieza otra cosa sin guardar, lo escrito no se pierde.
    finish = () => {
      const changed = text.value + "\n" + (tags?.value ?? "") !== start;
      if (changed && (text.value.trim() || type === "bookmark") && !save()) return false;
      done();
      return true;
    };
    form.onsubmit = e => {
      e.preventDefault();
      if (type === "note" && !text.value.trim()) return text.focus();
      if (save()) done();
    };
    const buttons = add(form, "div", "acciones");
    add(buttons, "button", "principal", "Guardar");
    button(buttons, "Cancelar", done);
    text.focus();
  }

  function refresh() {
    list.replaceChildren();
    if (!about) return;
    const comic = about, marks = sorted(storage.load(comic.id)?.marks ?? []);
    if (!marks.length) add(list, "p", "nota", "Todavía no hay marcadores ni notas en este comic.");
    for (const mark of marks) {
      const row = add(list, "article");
      describe(row, mark, mark.page === null ? null : () => reader.goTo(mark.page!));
      const buttons = add(row, "div", "acciones");
      button(buttons, "Editar", () => edit(mark.type, mark));
      const erase = button(buttons, "Borrar", () => {
        if (erase.textContent === "Borrar") {
          erase.textContent = "¿Borrar? Tocá de nuevo";
          setTimeout(() => { erase.textContent = "Borrar"; }, 4000);
        } else if (attempt(() => storage.remove(comic, mark.id))) refresh();
      });
    }
  }

  return {
    open(comic: Omit<MarkedComic, "marks">) { about = comic; refresh(); },
    /** Guarda lo que se estaba escribiendo y se olvida del comic. */
    close() { finish?.(); about = undefined; status.textContent = ""; refresh(); },
    refresh,
    bookmark: () => edit("bookmark"),
  };
}
