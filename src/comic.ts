import { indexComic } from "./archive/index.ts";
import { singlePageRar } from "./archive/rar.ts";
import { unzip } from "./archive/zip.ts";
import { byName, type Entry } from "./archive/types.ts";
import { ComicError, type ByteSource } from "./source.ts";
import * as store from "./store.ts";

const worker = new Worker(new URL("./unrar.worker.ts", import.meta.url), { type: "module" });
const pending = new Map<number, { ok(b: Uint8Array): void; no(e: Error): void }>();
let nextId = 0;
worker.addEventListener("message", ({ data }) => {
  const job = pending.get(data.id);
  pending.delete(data.id);
  if (data.page) job?.ok(data.page);
  else job?.no(new ComicError("No se pudo descomprimir la página."));
});
worker.addEventListener("error", () => {
  for (const job of pending.values()) job.no(new ComicError("No se pudo cargar el descompresor."));
  pending.clear();
});

function unrar(rar: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  return new Promise((ok, no) => {
    const id = nextId++;
    pending.set(id, { ok, no });
    worker.postMessage({ id, rar: rar.buffer }, [rar.buffer]);
  });
}

const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif", bmp: "image/bmp",
};

const KEEP = 12;
interface Loading { url: Promise<string>; abort: AbortController }

export class Comic {
  readonly source: ByteSource;
  /** Hasta que termina el índice sólo tiene las primeras páginas. */
  entries: Entry[] = [];
  indexed = false;
  readonly ready: Promise<void>;
  readonly first: Promise<void>;
  onProgress: () => void = () => {};
  beforeReorder: () => void = () => {};
  #unsorted = false;
  #pages = new Map<number, Loading>();
  #abort = new AbortController();

  constructor(source: ByteSource) {
    this.source = source;
    let gotFirst!: () => void;
    const first = new Promise<void>(ok => gotFirst = ok);
    this.ready = this.#index(entry => {
      // Si el archivo no viene ordenado por nombre, se muestra lo ya encontrado y se espera al índice.
      const last = this.entries.at(-1);
      if (last && (this.#unsorted ||= byName(last, entry) > 0)) return Promise.resolve();
      this.entries.push(entry);
      this.onProgress();
      gotFirst();
      return this.entries.length === 1 ? this.page(0) : Promise.resolve();
    });
    this.first = Promise.race([first, this.ready]);
  }

  async #index(onEarly: (e: Entry) => Promise<unknown>) {
    let entries = await store.loadIndex(this.source.version);
    if (!entries) {
      entries = await indexComic(this.source, onEarly, this.#abort.signal);
      void store.saveIndex(this.source.version, entries);
    }
    this.beforeReorder();
    // En el orden definitivo, lo ya cargado puede tener otro número de página.
    const loaded = [...this.#pages].map(([i, l]) => [entries.findIndex(e => e.start === this.entries[i].start), l] as const);
    this.#pages = new Map(loaded);
    this.entries = entries;
    this.indexed = true;
  }

  page(index: number): Promise<string> {
    let loading = this.#pages.get(index);
    if (!loading) {
      const abort = new AbortController();
      loading = { abort, url: this.#load(this.entries[index], abort.signal) };
      const mine = loading;
      loading.url.catch(() => { if (this.#pages.get(index) === mine) this.#pages.delete(index); });
    }
    this.#pages.delete(index);
    this.#pages.set(index, loading);
    return loading.url;
  }

  /** Suelta las páginas lejanas. */
  release(index: number) {
    for (const [i, loading] of this.#pages) {
      if (i < index - 2 || i > index + 4) {
        // Lo que todavía baja le quita velocidad a la página que se quiere ver.
        if (this.#pages.size > KEEP || !loadedPages.has(loading)) this.#drop(i, loading);
      }
    }
  }

  /** Adelanta las vecinas. Llamar con la página actual ya cargada: si no, le quitan velocidad. */
  preload(index: number) {
    for (const i of [index + 1, index + 2, index + 3, index - 1])
      if (i >= 0 && i < this.entries.length) this.page(i).catch(() => {});
  }

  close() {
    this.#abort.abort();
    for (const [i, loading] of this.#pages) this.#drop(i, loading);
  }

  #drop(i: number, loading: Loading) {
    this.#pages.delete(i);
    loading.abort.abort();
    loading.url.then(URL.revokeObjectURL, () => {});
  }

  async #load(entry: Entry, signal: AbortSignal): Promise<string> {
    const data = await this.source.read(entry.start, entry.end, signal);
    signal.throwIfAborted();
    const image = entry.method === "rar4" || entry.method === "rar5"
      ? await unrar(singlePageRar(data, entry.method))
      : await unzip(data, entry.method, entry.packed!);
    const type = MIME[entry.name.split(".").pop()!.toLowerCase()];
    const url = URL.createObjectURL(new Blob([image as Uint8Array<ArrayBuffer>], { type }));
    for (const loading of this.#pages.values()) if (loading.abort.signal === signal) loadedPages.add(loading);
    return url;
  }
}

const loadedPages = new WeakSet<Loading>();
