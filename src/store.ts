import type { Entry } from "./archive/types.ts";
import { parse, serialize, type Filter } from "./filters/filter.ts";

/* Lo que queda en este navegador. Si algo falla (modo privado, sin espacio), el lector sigue andando. */

function database(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const open = indexedDB.open("lector-comics", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("indices");
    open.onsuccess = () => ok(open.result);
    open.onerror = () => no(open.error);
  });
}

export async function loadIndex(version: string): Promise<Entry[] | undefined> {
  try {
    const db = await database();
    return await new Promise((ok, no) => {
      const get = db.transaction("indices").objectStore("indices").get(version);
      get.onsuccess = () => ok(get.result);
      get.onerror = () => no(get.error);
    });
  } catch { return undefined; }
}

export async function saveIndex(version: string, entries: Entry[]) {
  try { (await database()).transaction("indices", "readwrite").objectStore("indices").put(entries, version); } catch { /* opcional */ }
}

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* opcional */ } };

/** Clave incluida al publicar. Si falta, cada persona carga la suya. */
const included = (import.meta.env.VITE_GOOGLE_API_KEY ?? "").trim();

export const apiKey = {
  included: included !== "",
  get: () => included || read("clave") || "",
  set: (value: string) => write("clave", value),
};
export const savedFilter = {
  get: (id: string) => parse(read(`filtro:${id}`)),
  set: (id: string, filter: Filter) => write(`filtro:${id}`, serialize(filter)),
};
export const lastPage = {
  get: (id: string) => Number(read(`pagina:${id}`)) || 0,
  set: (id: string, page: number) => write(`pagina:${id}`, String(page)),
};
