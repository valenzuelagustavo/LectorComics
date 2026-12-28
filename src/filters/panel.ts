import { GROUPS, NONE, PRESETS, same, type Filter } from "./filter.ts";

/** Arma los controles dentro de `root`. `onChange` recibe cada cambio, también al arrastrar. */
export function createPanel(root: HTMLElement, onChange: (filter: Filter) => void) {
  let current: Filter = NONE;
  const refreshers: (() => void)[] = [];
  const change = (filter: Filter) => { current = filter; refresh(); onChange(filter); };
  const refresh = () => refreshers.forEach(f => f());
  const add = <K extends keyof HTMLElementTagNameMap>(to: HTMLElement, tag: K, className = "", text = "") => {
    const e = document.createElement(tag);
    e.className = className;
    e.textContent = text;
    to.append(e);
    return e;
  };

  const presets = add(root, "div", "estilos");
  for (const { name, filter } of PRESETS) {
    const button = add(presets, "button", "", name);
    button.addEventListener("click", () => change(filter));
    refreshers.push(() => button.setAttribute("aria-pressed", String(same(current, filter))));
  }

  for (const group of GROUPS) {
    const box = add(root, "fieldset");
    add(box, "legend", "", group.name);
    for (const { key, name, min } of group.sliders) {
      const label = add(box, "label", "control");
      add(label, "span", "", name);
      const value = add(label, "output");
      const input = add(label, "input");
      input.type = "range";
      input.min = String(min);
      input.max = "100";
      input.addEventListener("input", () => change({ ...current, [key]: Number(input.value) }));
      refreshers.push(() => { input.value = value.textContent = String(current[key]); });
    }
  }
  const label = add(root, "label", "marca");
  const invert = add(label, "input");
  invert.type = "checkbox";
  add(label, "span", "", "Invertir colores");
  invert.addEventListener("change", () => change({ ...current, Invert: invert.checked }));
  refreshers.push(() => { invert.checked = current.Invert; });

  refresh();
  return { set(filter: Filter) { current = filter; refresh(); } };
}
