/** De dónde salen los bytes de un comic. Drive es una implementación; otra nube sería otra. */
export interface ByteSource {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  /** Cambia si cambia el contenido: sirve de clave para el índice guardado. */
  readonly version: string;
  read(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array>;
}

export class ComicError extends Error {}
/** Falla pasajera: el archivo está bien, conviene insistir más tarde. */
export class ConnectionError extends ComicError {}

export const stats = { requests: 0, bytes: 0 };
