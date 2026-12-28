/** Niveles medidos en una página, de 0 a 1. Mismo cálculo que `PageLevels` en Windows. */
export interface Levels { paper: [number, number, number]; black: number; white: number }

/** `rgba`: píxeles de una versión reducida de la página. */
export function measure(rgba: ArrayLike<number>): Levels {
  const [r, g, b, light] = Array.from({ length: 4 }, () => new Uint32Array(256));
  const count = rgba.length >> 2;
  for (let i = 0; i < count * 4; i += 4) {
    r[rgba[i]]++; g[rgba[i + 1]]++; b[rgba[i + 2]]++;
    light[(rgba[i] * 54 + rgba[i + 1] * 183 + rgba[i + 2] * 19) >> 8]++;
  }
  const percentile = (histogram: Uint32Array, fraction: number) => {
    let sum = 0;
    for (let i = 0; i < 256; i++) if ((sum += histogram[i]) >= count * fraction) return i / 255;
    return 1;
  };
  let paper: Levels["paper"] = [percentile(r, 0.97), percentile(g, 0.97), percentile(b, 0.97)];
  const [wr, wg, wb] = paper;
  // Sólo se corrige lo que parece papel viejo: claro y tirando a amarillo.
  if (!(wr >= 0.55 && wr >= wg - 0.02 && wg >= wb && wb >= 0.3)) paper = [1, 1, 1];
  // Límites para no convertir una página oscura a propósito en una gris.
  return { paper, black: Math.min(percentile(light, 0.01), 0.3), white: Math.max(percentile(light, 0.99), 0.65) };
}
