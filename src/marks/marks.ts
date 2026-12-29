/** Un marcador o una nota. `page` empieza en 0; null es una nota del comic entero. */
export interface Mark {
  id: string;
  type: "bookmark" | "note";
  page: number | null;
  text: string;
  tags: string[];
  createdUtc: string;
  updatedUtc: string;
}
export interface MarkedComic { id: string; resourceKey?: string; title: string; size: number; marks: Mark[] }

/** Minúsculas y sin acentos, como `TextSearch` en Windows. */
export const normalize = (text: string) => text.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase();

/** "villano, primera aparición, #Villano" => ["villano", "primera aparición"] */
export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  return text.split(/[,;\n]/).map(t => t.trim().replace(/^#+/, "").trim()).filter(t => {
    const key = normalize(t);
    return key !== "" && !seen.has(key) && !!seen.add(key);
  });
}

export function matches(query: string, comic: MarkedComic, mark: Mark): boolean {
  const text = normalize([...mark.tags, mark.text, comic.title].join(" "));
  return normalize(query).split(/\s+/).map(w => w.replace(/^#+/, "")).every(w => text.includes(w));
}

export function tagCounts(comics: MarkedComic[]): { name: string; count: number }[] {
  const tags = new Map<string, { name: string; count: number }>();
  for (const name of comics.flatMap(c => c.marks).flatMap(m => m.tags)) {
    const tag = tags.get(normalize(name));
    if (tag) tag.count++;
    else tags.set(normalize(name), { name, count: 1 });
  }
  return [...tags.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "es"));
}

const natural = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
export const sorted = (marks: Mark[]) =>
  [...marks].sort((a, b) => (a.page ?? -1) - (b.page ?? -1) || a.createdUtc.localeCompare(b.createdUtc));
export const byTitle = (comics: MarkedComic[]) => [...comics].sort((a, b) => natural.compare(a.title, b.title));

/** Une dos listas. Si un marcador está en las dos, queda el que se modificó último. */
export function merge(mine: Mark[], theirs: Mark[]): Mark[] {
  const all = new Map(mine.map(m => [m.id, m]));
  for (const mark of theirs) if (!(all.get(mark.id)!?.updatedUtc >= mark.updatedUtc)) all.set(mark.id, mark);
  return [...all.values()];
}

// ---- Exportar ----

const day = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "numeric" });

export function toMarkdown(comics: MarkedComic[]): string {
  const out = ["# Notas de comics"];
  for (const comic of byTitle(comics)) {
    const notes = sorted(comic.marks).filter(m => m.type === "note");
    const bookmarks = sorted(comic.marks).filter(m => m.type === "bookmark");
    out.push("", `## ${comic.title}`);
    if (notes.length) out.push("", "### Notas");
    for (const n of notes)
      out.push("", `**${n.page === null ? "General" : `Página ${n.page + 1}`} · ${day.format(new Date(n.createdUtc))}**`, "", n.text);
    if (bookmarks.length) out.push("", "### Marcadores", "");
    for (const b of bookmarks)
      out.push(`- Página ${b.page! + 1}${b.text ? `: ${b.text}` : ""}${b.tags.map(t => ` \`#${t}\``).join("")}`);
  }
  return out.join("\n") + "\n";
}

export function toCsv(comics: MarkedComic[]): string {
  const cell = (value: string) => {
    // Evita que Excel interprete como fórmula un texto que empieza con =, +, - o @.
    if (/^[=+\-@]/.test(value)) value = `'${value}`;
    return /[;"\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  };
  const rows = [["Comic", "Tipo", "Página", "Texto", "Etiquetas", "Fecha"]];
  for (const comic of byTitle(comics))
    for (const m of sorted(comic.marks)) {
      const d = new Date(m.createdUtc), two = (n: number) => String(n).padStart(2, "0");
      rows.push([comic.title, m.type === "note" ? "Nota" : "Marcador", m.page === null ? "" : String(m.page + 1), m.text, m.tags.join(", "),
        `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`]);
    }
  // BOM y punto y coma: lo que espera Excel en español.
  return "\ufeff" + rows.map(r => r.map(cell).join(";")).join("\r\n") + "\r\n";
}

const FORMAT = "lector-comics";
export const toBackup = (comics: MarkedComic[]) => JSON.stringify({ format: FORMAT, version: 1, comics }, null, 1);

/** Lee una copia. Es un archivo ajeno: se revisa todo y se ignora lo que no tenga la forma esperada. */
export function fromBackup(text: string): MarkedComic[] | null {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (data?.format !== FORMAT || !Array.isArray(data.comics)) return null;
  const isText = (x: unknown): x is string => typeof x === "string";
  const isDate = (x: unknown): x is string => isText(x) && !Number.isNaN(Date.parse(x));
  const isPage = (x: unknown) => Number.isInteger(x) && (x as number) >= 0;
  return data.comics.filter((c: any) => /^[\w-]+$/.test(c?.id) && isText(c.title) && Array.isArray(c.marks)).map((c: any): MarkedComic => ({
    id: c.id,
    resourceKey: /^[\w-]+$/.test(c.resourceKey ?? "") ? c.resourceKey : undefined,
    title: c.title,
    size: Number(c.size) || 0,
    marks: c.marks
      .filter((m: any) => isText(m?.id) && isText(m.text) && isDate(m.createdUtc) && isDate(m.updatedUtc) && Array.isArray(m.tags)
        && m.tags.every(isText) && (m.type === "bookmark" ? isPage(m.page) : m.type === "note" && (m.page === null || isPage(m.page))))
      .map((m: any): Mark => ({ id: m.id, type: m.type, page: m.page, text: m.text, tags: m.tags, createdUtc: m.createdUtc, updatedUtc: m.updatedUtc })),
  }));
}
