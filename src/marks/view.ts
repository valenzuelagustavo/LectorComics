import type { Mark } from "./marks.ts";

export function add<K extends keyof HTMLElementTagNameMap>(to: Element, tag: K, className = "", text = "") {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  to.append(e);
  return e;
}

export function button(to: Element, text: string, run: () => void, className = "") {
  const e = add(to, "button", className, text);
  e.type = "button";
  e.addEventListener("click", run);
  return e;
}

export const pageName = (page: number | null) => page === null ? "Todo el comic" : `Página ${page + 1}`;

/** El contenido de un marcador o una nota, dentro de un botón que lleva a su página. */
export function describe(to: Element, mark: Mark, open: (() => void) | null, title = "") {
  const box = add(to, open ? "button" : "div", "marca-texto");
  if (open) { (box as HTMLButtonElement).type = "button"; box.addEventListener("click", open); }
  if (title) add(box, "strong", "", title);
  add(box, "span", "suave", `${mark.type === "note" ? "Nota" : "Marcador"} · ${pageName(mark.page)}`);
  if (mark.text) add(box, "span", "texto", mark.text);
  if (mark.tags.length) add(box, "span", "etiquetas", mark.tags.map(t => `#${t}`).join("  "));
}
