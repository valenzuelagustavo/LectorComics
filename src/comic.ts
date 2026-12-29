import { indexComic } from "./archive/index.ts";
import { singlePageRar } from "./archive/rar.ts";
import { unzip } from "./archive/zip.ts";
import { byName, type Entry } from "./archive/types.ts";
import { wait } from "./drive.ts";
import { ComicError, ConnectionError, type ByteSource } from "./source.ts";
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
const SAVE_EVERY = 20;
interface Loading { url: Promise<string>; abort: AbortController }

export class Comic {
  readonly source: ByteSource;
  /** Hasta que termina el índice sólo tiene las primeras páginas. */
  entries: Entry[] = [];
  indexed = false;
  /** El archivo no viene ordenado: hasta tener el índice, los números de página son provisorios. */
  unsorted = false;
  readonly ready: Promise<void>;
  onProgress: () => void = () => {};
  beforeReorder: () => void = () => {};
  #waiting: { count: number; ok: () => void }[] = [];
  #pages = new Map<number, Loading>();
  #abort = new AbortController();

  constructor(source: ByteSource) {
    this.source = source;
    this.ready = this.#index();
  }

  /** Se cumple cuando la página ya se puede pedir, o cuando terminó el índice. */
  reached(index: number): Promise<void> {
    if (index < this.entries.length) return Promise.resolve();
    return Promise.race([this.ready, new Promise<void>(ok => this.#waiting.push({ count: index + 1, ok }))]);
  }

  async #index() {
    const { version } = this.source, { signal } = this.#abort;
    const progress = await store.loadIndex(version) ?? { next: 0, entries: [], done: false };
    let seen = 0;
    const step = () => {
      for (; seen < progress.entries.length && !this.unsorted; seen++) {
        // Si el archivo no viene ordenado por nombre, se muestra lo ya encontrado y se espera al índice.
        const entry = progress.entries[seen], last = this.entries.at(-1);
        if (last && byName(last, entry) > 0) this.unsorted = true;
        else this.entries.push(entry);
      }
      if (progress.entries.length % SAVE_EVERY === 0) void store.saveIndex(version, progress);
      this.#waiting = this.#waiting.filter(w => w.count > this.entries.length || w.ok());
      this.onProgress();
    };
    if (progress.entries.length && !progress.done) step();
    const saved = progress.done;
    for (let pause = 30_000; !progress.done;) {
      const before = progress.entries.length;
      try {
        await indexComic(this.source, progress, step, signal);
      } catch (e) {
        if (!(e instanceof ConnectionError) || !progress.entries.length) throw e;
        // Se puede seguir leyendo lo conocido. Insistir enseguida alargaría el freno de Google.
        void store.saveIndex(version, progress);
        if (progress.entries.length > before) pause = 30_000;
        await wait(pause, signal);
        pause = Math.min(pause * 2, 600_000);
      }
    }
    if (!saved) void store.saveIndex(version, progress);
    this.beforeReorder();
    const entries = [...progress.entries].sort(byName);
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
