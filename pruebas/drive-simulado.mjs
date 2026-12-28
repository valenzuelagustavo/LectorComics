// Imita la API de Google Drive con archivos locales, para medir sin subir nada.
// node pruebas/drive-simulado.mjs <carpeta> [megabits=50] [demora_ms=350]
// Con SIM_CLAVE y SIM_CERT (archivos .pem) usa HTTPS y HTTP/2, como el Drive real: sin eso el navegador
// limita a 6 los pedidos simultáneos y la medición no se parece.
// Después: VITE_DRIVE_API=http://localhost:5181/drive/v3/files npm run dev
import { createServer } from "node:http";
import { createSecureServer } from "node:http2";
import { readFileSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [folder, megabits = "50", delay = "350"] = process.argv.slice(2);
const bytesPerMs = Number(megabits) * 1e6 / 8 / 1000;
const files = new Map();
for (const name of (await readdir(folder)).filter(n => /\.cb[rz7]$/i.test(n)))
  files.set("sim" + createHash("sha1").update(name).digest("hex").slice(0, 27), { name, path: join(folder, name) });

const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let lineFree = 0; // una sola conexión compartida por todos los pedidos

const { SIM_CLAVE, SIM_CERT } = process.env;
const secure = SIM_CLAVE && SIM_CERT;
const serve = handler => secure
  ? createSecureServer({ key: readFileSync(SIM_CLAVE), cert: readFileSync(SIM_CERT) }, handler)
  : createServer(handler);

serve(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "*");
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] ?? "");
    res.setHeader("Access-Control-Max-Age", "3600");
    return res.end();
  }
  const url = new URL(req.url, "http://x");
  const fail = (code, reason) => { res.statusCode = code; res.end(JSON.stringify({ error: { code, errors: [{ reason }] } })); };
  await sleep(Number(delay));
  if (!req.headers["x-goog-api-key"]) return fail(403, "forbidden");
  const file = files.get(url.pathname.split("/").pop());
  if (!file) return fail(404, "notFound");
  const { size } = await stat(file.path);
  if (url.searchParams.get("alt") !== "media")
    return res.end(JSON.stringify({ name: file.name, size: String(size), md5Checksum: "simulado", capabilities: { canDownload: true } }));
  const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
  if (!range) return fail(400, "sinRango");
  const start = Number(range[1]), end = Math.min(Number(range[2]) + 1, size);
  res.writeHead(206, { "Content-Length": end - start, "Content-Range": `bytes ${start}-${end - 1}/${size}` });
  const handle = await open(file.path);
  try {
    for (let p = start; p < end && !res.destroyed;) {
      const chunk = Buffer.alloc(Math.min(32768, end - p));
      await handle.read(chunk, 0, chunk.length, p);
      lineFree = Math.max(lineFree, performance.now()) + chunk.length / bytesPerMs;
      const ms = lineFree - performance.now();
      if (ms > 4) await sleep(ms);
      res.write(chunk);
      p += chunk.length;
    }
  } finally { await handle.close(); }
  res.end();
}).listen(5181, "127.0.0.1", () => {
  for (const [id, f] of files) console.log(`https://drive.google.com/file/d/${id}/view  ${f.name}`);
});
