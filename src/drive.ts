import { ComicError, ConnectionError, stats, type ByteSource } from "./source.ts";

export interface DriveLink { id: string; resourceKey?: string }

export function parseDriveLink(text: string): DriveLink | null {
  text = text.trim();
  if (/^[\w-]{20,}$/.test(text)) return { id: text };
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (!/(^|\.)google\.com$/.test(url.hostname)) return null;
  const id = url.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([\w-]+)/)?.[1] ?? url.searchParams.get("id");
  if (!id || !/^[\w-]+$/.test(id)) return null;
  return { id, resourceKey: url.searchParams.get("resourcekey") ?? undefined };
}

const API = import.meta.env?.VITE_DRIVE_API ?? "https://www.googleapis.com/drive/v3/files";
export const wait = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); no(signal.reason); }, { once: true });
});

export async function openDrive(link: DriveLink, apiKey: string): Promise<ByteSource> {
  const headers: Record<string, string> = { "X-Goog-Api-Key": apiKey };
  if (link.resourceKey) headers["X-Goog-Drive-Resource-Keys"] = `${link.id}/${link.resourceKey}`;
  const base = `${API}/${encodeURIComponent(link.id)}?supportsAllDrives=true`;

  async function request(url: string, extra: Record<string, string>, signal?: AbortSignal): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      stats.requests++;
      let response: Response | undefined;
      try {
        // Sin no-store, el navegador pone en fila los pedidos a una misma dirección: 6 s por página.
        response = await fetch(url, { headers: { ...headers, ...extra }, signal, cache: "no-store" });
      } catch (e) {
        if (signal?.aborted) throw e;
        // Cuando Google frena una conexión contesta sin CORS, y desde acá es igual a no tener internet.
        if (attempt >= 2) throw new ConnectionError(navigator.onLine
          ? "Google no responde. Puede estar frenando los pedidos de tu conexión: esperá unos minutos."
          : "No hay conexión a internet.");
      }
      if (response?.ok) return response;
      if (response) {
        const reason = await response.json().then(j => String(j.error?.errors?.[0]?.reason ?? ""), () => "");
        const retry = response.status === 429 || response.status >= 500 || /ratelimit/i.test(reason);
        if (!retry) throw new ComicError(explain(response.status, reason));
        if (attempt >= 3) throw new ConnectionError(explain(response.status, reason));
      }
      await wait(1000 * 2 ** attempt + Math.random() * 300, signal);
    }
  }

  const meta = await (await request(`${base}&fields=name,size,md5Checksum,modifiedTime,capabilities/canDownload`, {})).json();
  if (!meta.size) throw new ComicError("Ese link no es de un archivo de comic. Las carpetas todavía no se pueden abrir.");
  if (meta.capabilities?.canDownload === false) throw new ComicError("El dueño del archivo no permite descargarlo.");

  return {
    id: link.id,
    name: meta.name,
    size: Number(meta.size),
    version: `${link.id}:${meta.size}:${meta.md5Checksum ?? meta.modifiedTime}`,
    async read(start, end, signal) {
      end = Math.min(end, Number(meta.size));
      if (start >= end) return new Uint8Array();
      const response = await request(`${base}&alt=media`, { Range: `bytes=${start}-${end - 1}` }, signal);
      // Un 200 sería el archivo entero: cortar antes de bajar un giga por error.
      if (response.status !== 206) {
        await response.body?.cancel();
        throw new ComicError("Google Drive no entregó la parte pedida del archivo.");
      }
      const data = new Uint8Array(await response.arrayBuffer());
      stats.bytes += data.length;
      if (data.length !== end - start) throw new ComicError("La descarga llegó incompleta. Probá de nuevo.");
      return data;
    },
  };
}

function explain(status: number, reason: string): string {
  if (status === 404) return "No encontré el archivo. Fijate que esté compartido como «Cualquier persona con el enlace».";
  if (status === 400 || /key/i.test(reason)) return "Google no aceptó la clave de API del lector.";
  if (/downloadQuota/i.test(reason)) return "Este archivo superó el límite de descargas de Google. Probá más tarde.";
  if (status === 429 || /ratelimit/i.test(reason)) return "Google está limitando los pedidos. Esperá un minuto y probá de nuevo.";
  return `Google no dejó leer el archivo (${status}${reason ? `, ${reason}` : ""}). Revisá la clave de API y que el archivo sea público.`;
}
