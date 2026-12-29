import { Comic } from "./comic.ts";
import { openDrive, parseDriveLink } from "./drive.ts";
import { NONE, same, type Filter } from "./filters/filter.ts";
import { createPanel } from "./filters/panel.ts";
import { FilterCanvas } from "./filters/shader.ts";
import { createMarksHome } from "./marks/home.ts";
import { createMarksPanel } from "./marks/panel.ts";
import { ComicError, stats } from "./source.ts";
import { apiKey, lastPage, savedFilter } from "./store.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const image = $<HTMLImageElement>("pagina"), slider = $<HTMLInputElement>("posicion"), sheet = $("hoja");
const link = $<HTMLInputElement>("link"), key = $<HTMLInputElement>("clave"), waiting = $("espera");

let comic: Comic | undefined;
let current = 0;
let turn = 0;
let session = 0;
let saved = 0;
let dragging = false;
let timing = { start: 0, first: 0, index: 0, page: 0 };

let filter: Filter = NONE;
const canvas = $<HTMLCanvasElement>("filtrada");
let filters: FilterCanvas | undefined;
let drawing = 0;

/** Sin filtros se ve la imagen misma; con filtros, el lienzo encima, a la resolución de la pantalla. */
function drawPage() {
  cancelAnimationFrame(drawing);
  if (!image.complete) return; // al terminar de cargar se vuelve a dibujar
  const active = !same(filter, NONE) && !!image.src && image.naturalWidth > 0;
  if (active) {
    filters ??= new FilterCanvas(canvas, drawPage);
    const zoom = devicePixelRatio * (visualViewport?.scale ?? 1);
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = image;
    Object.assign(canvas.style, { left: `${offsetLeft}px`, top: `${offsetTop}px`, width: `${offsetWidth}px`, height: `${offsetHeight}px` });
    filters.draw(image, filter, offsetWidth * zoom, offsetHeight * zoom);
  }
  const covered = active && !!filters?.supported;
  image.classList.toggle("tapada", covered);
  canvas.hidden = !covered;
  $("sin-filtros").hidden = !active || covered;
}
const drawSoon = () => { cancelAnimationFrame(drawing); drawing = requestAnimationFrame(drawPage); };

const panel = createPanel($("controles"), value => {
  filter = value;
  if (comic) savedFilter.set(comic.source.id, filter);
  drawSoon();
});

/** Abre un panel del costado y cierra el otro; `null` cierra los dos. */
function openPanel(which: "filtros" | "notas" | null) {
  for (const id of ["filtros", "notas"]) {
    $(id).hidden = id !== which;
    $(`abrir-${id}`).setAttribute("aria-expanded", String(id === which));
  }
}
const togglePanel = (which: "filtros" | "notas") => openPanel($(which).hidden ? which : null);

const marks = createMarksPanel($("marcas-comic"), {
  page: () => comic && (comic.indexed || !comic.unsorted) ? current : null,
  goTo: page => void goTo(page),
});
const home = createMarksHome($("mis-marcas"), (book, page) => {
  link.value = driveLink(book.id, book.resourceKey);
  void open(link.value, page);
});

const driveLink = (id: string, resourceKey?: string) =>
  `https://drive.google.com/file/d/${id}/view${resourceKey ? `?resourcekey=${resourceKey}` : ""}`;

/** Va a una página aunque el índice todavía no haya llegado hasta ahí. */
async function goTo(page: number) {
  const book = comic, mine = ++turn;
  if (!book) return;
  if (page >= book.entries.length && !book.indexed) {
    waiting.textContent = `Buscando la página ${page + 1}. En un comic largo puede tardar unos minutos.`;
    waiting.hidden = false;
    try { await book.reached(page); } catch { return; }
    if (mine !== turn) return;
  }
  void show(Math.min(page, book.entries.length - 1));
}

const seconds = (ms: number) => `${(ms / 1000).toLocaleString("es-AR", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} s`;

function message(e: unknown) {
  if (!(e instanceof ComicError)) console.error(e);
  return e instanceof ComicError ? e.message : "Algo falló al abrir el comic.";
}

function showMeasure() {
  const parts = [];
  if (timing.first) parts.push(`primera página en ${seconds(timing.first)}`);
  if (timing.index) parts.push(`índice en ${seconds(timing.index)}`);
  if (timing.page) parts.push(`última página en ${seconds(timing.page)}`);
  parts.push(`${(stats.bytes / 1e6).toLocaleString("es-AR", { maximumFractionDigits: 0 })} MB bajados en ${stats.requests} pedidos`);
  $("medicion").textContent = parts.join(" · ");
}

function controls() {
  // Mientras se arma el índice se puede andar por lo ya encontrado.
  const total = comic?.entries.length ?? 0, indexed = !!comic?.indexed;
  slider.disabled = total < 2;
  if (!dragging) {
    slider.max = String(total || 1);
    slider.value = String(current + 1);
  }
  $("contador").textContent = total ? `${current + 1} / ${total}${indexed ? "" : "…"}` : "";
  $<HTMLButtonElement>("anterior").disabled = !total || current === 0;
  $<HTMLButtonElement>("siguiente").disabled = current >= total - 1;
}

async function show(index: number) {
  if (!comic || index < 0 || index >= comic.entries.length) return;
  const mine = ++turn, book = comic, started = performance.now();
  current = index;
  controls();
  waiting.textContent = "Cargando página…";
  const slow = setTimeout(() => { if (mine === turn) waiting.hidden = false; }, 150);
  try {
    const wanted = book.page(index);
    book.release(index);
    const url = await wanted;
    if (mine !== turn) return;
    image.src = url;
    await image.decode();
    if (mine !== turn) return;
    waiting.hidden = true;
    drawPage();
    sheet.scrollTo(0, 0);
    timing.page = performance.now() - started;
    timing.first ||= performance.now() - timing.start;
    book.preload(index);
    lastPage.set(book.source.id, index);
    showMeasure();
  } catch (e) {
    if (mine !== turn) return;
    waiting.textContent = `${message(e)} Tocá para reintentar.`;
    waiting.hidden = false;
  } finally {
    clearTimeout(slow);
  }
}

async function open(text: string, page: number | null = null) {
  close();
  const mine = ++session;
  $("error").hidden = true;
  try {
    const target = parseDriveLink(text);
    if (!target) throw new ComicError("Eso no parece un link a un archivo de Google Drive.");
    if (!apiKey.get()) {
      $<HTMLDetailsElement>("ajustes").open = true;
      key.focus();
      throw new ComicError("Falta la clave de API de Google. Cargala acá abajo y volvé a abrir el link.");
    }
    stats.requests = stats.bytes = 0;
    timing = { start: performance.now(), first: 0, index: 0, page: 0 };
    $("inicio").hidden = true;
    $("lector").hidden = false;
    waiting.textContent = "Abriendo…";
    waiting.hidden = false;
    const source = await openDrive(target, apiKey.get());
    if (mine !== session) return;
    document.title = source.name;
    history.replaceState(null, "", `#${target.id}${target.resourceKey ? `/${target.resourceKey}` : ""}`);
    const book = comic = new Comic(source);
    marks.open({ id: target.id, resourceKey: target.resourceKey, title: source.name.replace(/\.cb[rz]$/i, ""), size: source.size });
    saved = page ?? lastPage.get(source.id);
    current = 0;
    filter = savedFilter.get(source.id);
    panel.set(filter);
    book.ready.catch(() => {});
    book.onProgress = () => {
      if (mine !== session) return;
      controls();
      if (timing.first && waiting.hidden) book.preload(current);
    };
    controls();
    if (saved > 0) waiting.textContent = `Buscando la página ${saved + 1}…`;
    await book.reached(saved);
    if (mine !== session) return;
    const early = !book.indexed;
    if (early) void show(saved);
    const shown = () => book.entries[current]?.start;
    let before = shown();
    book.beforeReorder = () => { before = shown(); };
    await book.ready;
    if (mine !== session) return;
    timing.index = performance.now() - timing.start;
    showMeasure();
    // La página que se está viendo puede tener otro número en el orden definitivo; sale de memoria.
    const same = early ? book.entries.findIndex(e => e.start === before) : -1;
    if (same === current) controls();
    else void show(same >= 0 ? same : Math.min(saved, book.entries.length - 1));
  } catch (e) {
    if (mine !== session) return;
    if (timing.first) {
      // Falló el índice, pero lo ya encontrado se puede seguir leyendo.
      $("medicion").textContent = message(e);
      return;
    }
    close();
    $("error").textContent = message(e);
    $("error").hidden = false;
  }
}

function close() {
  session++;
  turn++;
  marks.close();
  home.refresh();
  comic?.close();
  comic = undefined;
  image.removeAttribute("src");
  filter = NONE;
  drawPage();
  openPanel(null);
  $("lector").hidden = true;
  $("inicio").hidden = false;
  $("medicion").textContent = "";
  document.title = "Lector de comics";
  history.replaceState(null, "", location.pathname);
}

if (apiKey.included) $("ajustes").remove();
else key.value = apiKey.get();
key.addEventListener("change", () => apiKey.set(key.value.trim()));
$("abrir").addEventListener("submit", e => { e.preventDefault(); void open(link.value); });
$("cerrar").addEventListener("click", close);
$("anterior").addEventListener("click", () => show(current - 1));
$("siguiente").addEventListener("click", () => show(current + 1));
slider.addEventListener("input", () => {
  dragging = true;
  $("contador").textContent = `${slider.value} / ${slider.max}`;
});
slider.addEventListener("change", () => { dragging = false; void show(Number(slider.value) - 1); });
$("ajuste").addEventListener("click", () => {
  $("ajuste").textContent = $("lector").classList.toggle("ancho") ? "Entera" : "Ancho";
});
for (const id of ["filtros", "notas"] as const) {
  $(`abrir-${id}`).addEventListener("click", () => togglePanel(id));
  $(`cerrar-${id}`).addEventListener("click", () => openPanel(null));
}
new ResizeObserver(drawSoon).observe(image);
new ResizeObserver(drawSoon).observe(sheet);
visualViewport?.addEventListener("resize", drawSoon);
waiting.addEventListener("click", e => { e.stopPropagation(); void show(current); });

let touch: { x: number; y: number } | undefined;
sheet.addEventListener("pointerdown", e => { touch = e.isPrimary ? { x: e.clientX, y: e.clientY } : undefined; });
sheet.addEventListener("click", e => {
  if (!comic || (visualViewport?.scale ?? 1) > 1.05) return;
  const dx = touch ? e.clientX - touch.x : 0;
  if (Math.abs(dx) > 10) return;
  const side = e.clientX / sheet.clientWidth;
  if (side < 0.35) void show(current - 1);
  else if (side > 0.65) void show(current + 1);
});
let swipe: Touch | undefined;
sheet.addEventListener("touchstart", e => { swipe = e.touches.length === 1 ? e.touches[0] : undefined; }, { passive: true });
sheet.addEventListener("touchend", e => {
  if (!swipe || !comic || (visualViewport?.scale ?? 1) > 1.05) return;
  const dx = e.changedTouches[0].clientX - swipe.clientX, dy = e.changedTouches[0].clientY - swipe.clientY;
  if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) void show(current + (dx < 0 ? 1 : -1));
});
addEventListener("keydown", e => {
  if (!comic || (e.target as Element).matches("input, textarea") || e.ctrlKey || e.altKey || e.metaKey) return;
  const last = comic.entries.length - 1;
  const to = ({ ArrowRight: current + 1, PageDown: current + 1, ArrowLeft: current - 1, PageUp: current - 1, Home: 0, End: comic.indexed ? last : current } as Record<string, number>)[e.key];
  // Las mismas teclas que en Windows.
  if (e.key === "c") return togglePanel("filtros");
  if (e.key === "n") return togglePanel("notas");
  if (e.key === "b") {
    e.preventDefault();
    openPanel("notas");
    return marks.bookmark();
  }
  if (to === undefined) return;
  e.preventDefault();
  void show(to);
});

const [id, resourceKey] = location.hash.slice(1).split("/");
if (id) {
  link.value = driveLink(id, resourceKey);
  void open(link.value);
}
