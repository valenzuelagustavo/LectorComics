// Mide el índice contra el Drive simulado. Node no limita las conexiones por servidor, igual que el
// navegador con el Drive real (HTTP/2); contra el simulador el navegador sólo abre 6.
// node pruebas/medir-indice.ts <id que mostró drive-simulado>
import { indexComic } from "../src/archive/index.ts";

const url = `http://localhost:5181/drive/v3/files/${process.argv[2]}`, headers = { "X-Goog-Api-Key": "x" };
const { size } = await (await fetch(url, { headers })).json() as { size: string };
let requests = 0, bytes = 0;
const started = performance.now();
const at = () => ((performance.now() - started) / 1000).toFixed(1);
const read = async (start: number, end: number) => {
  requests++;
  const r = await fetch(`${url}?alt=media`, { headers: { ...headers, Range: `bytes=${start}-${end - 1}` } });
  const data = new Uint8Array(await r.arrayBuffer());
  bytes += data.length;
  return data;
};
let first = false;
const pages = await indexComic({ id: "", name: "", version: "", size: Number(size), read }, async e => {
  if (first) return;
  first = true;
  await read(e.start, e.end);
  console.log(`primera página: ${at()} s`);
}, new AbortController().signal);
console.log(`índice de ${pages.length} páginas: ${at()} s, ${requests} pedidos, ${(bytes / 1e6).toFixed(1)} MB`);
