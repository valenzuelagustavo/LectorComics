/**
 * Ajustes de imagen de un comic. Todo en 0 es la página original.
 * Los nombres son los que guarda el programa de Windows (`PageFilter.cs`), para poder sincronizarlos.
 */
export interface Filter {
  Brightness: number; Contrast: number; Saturation: number;
  Warmth: number; Sepia: number; Sharpness: number; Whiten: number; Levels: number; Paper: number; Dots: number;
  Invert: boolean;
}

export const NONE: Readonly<Filter> = {
  Brightness: 0, Contrast: 0, Saturation: 0, Warmth: 0, Sepia: 0, Sharpness: 0, Whiten: 0, Levels: 0, Paper: 0, Dots: 0, Invert: false,
};

const KEYS = Object.keys(NONE) as (keyof Filter)[];
export const same = (a: Filter, b: Filter) => KEYS.every(k => a[k] === b[k]);

export const PRESETS: readonly { name: string; filter: Filter }[] = [
  { name: "Original", filter: NONE },
  { name: "Papel de los 80", filter: { ...NONE, Paper: 75, Dots: 60, Saturation: -12 } },
  { name: "Escaneo restaurado", filter: { ...NONE, Whiten: 100, Levels: 80, Saturation: 10, Sharpness: 30 } },
  { name: "Más nítido", filter: { ...NONE, Sharpness: 60 } },
  { name: "Lectura nocturna", filter: { ...NONE, Warmth: 65, Brightness: -25 } },
  { name: "Blanco y negro", filter: { ...NONE, Saturation: -100, Contrast: 10 } },
  { name: "Sepia", filter: { ...NONE, Sepia: 85 } },
  { name: "Colores invertidos", filter: { ...NONE, Invert: true } },
];

type Setting = Exclude<keyof Filter, "Invert">;
export const GROUPS: readonly { name: string; sliders: readonly { key: Setting; name: string; min: number }[] }[] = [
  { name: "Impresión antigua", sliders: [
    { key: "Paper", name: "Papel y tintas", min: 0 },
    { key: "Dots", name: "Trama de puntos", min: 0 },
  ] },
  { name: "Color y luz", sliders: [
    { key: "Brightness", name: "Brillo", min: -100 },
    { key: "Contrast", name: "Contraste", min: -100 },
    { key: "Saturation", name: "Saturación", min: -100 },
    { key: "Warmth", name: "Tono cálido", min: 0 },
    { key: "Sepia", name: "Sepia", min: 0 },
  ] },
  { name: "Mejorar escaneos", sliders: [
    { key: "Sharpness", name: "Nitidez", min: 0 },
    { key: "Whiten", name: "Quitar amarillento", min: 0 },
    { key: "Levels", name: "Recuperar colores lavados", min: 0 },
  ] },
];

export const serialize = (filter: Filter) => same(filter, NONE) ? "" : JSON.stringify(filter);

export function parse(json: string | null): Filter {
  const filter = { ...NONE };
  try {
    const saved = JSON.parse(json || "{}");
    for (const key of KEYS) if (typeof saved?.[key] === typeof NONE[key]) Object.assign(filter, { [key]: saved[key] });
  } catch { /* se muestra el original */ }
  return filter;
}
