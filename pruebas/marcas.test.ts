import { test } from "node:test";
import assert from "node:assert/strict";
import { fromBackup, matches, merge, parseTags, tagCounts, toBackup, toCsv, toMarkdown, type Mark, type MarkedComic } from "../src/marks/marks.ts";

const mark = (id: string, more: Partial<Mark> = {}): Mark =>
  ({ id, type: "bookmark", page: 4, text: "", tags: [], createdUtc: "2026-12-28T15:00:00Z", updatedUtc: "2026-12-28T15:00:00Z", ...more });
const comic = (...marks: Mark[]): MarkedComic => ({ id: "abc", title: "La Telaraña 2", size: 1, marks });

test("etiquetas", () => {
  assert.deepEqual(parseTags("villano, primera aparición; #Villano,, "), ["villano", "primera aparición"]);
  assert.deepEqual(tagCounts([comic(mark("1", { tags: ["Época", "x"] }), mark("2", { tags: ["epoca"] }))]),
    [{ name: "Época", count: 2 }, { name: "x", count: 1 }]);
});
test("búsqueda sin acentos, por todas las palabras", () => {
  const m = mark("1", { text: "Aparición de Venom", tags: ["villano"] });
  assert.ok(matches("telarana #villano APARICION", comic(m), m));
  assert.ok(matches("", comic(m), m));
  assert.ok(!matches("villano duende", comic(m), m));
});
test("al unir queda la versión más nueva", () => {
  const result = merge([mark("1", { text: "viejo" }), mark("2", { text: "mío", updatedUtc: "2026-12-30T00:00:00Z" })],
    [mark("1", { text: "nuevo", updatedUtc: "2026-12-29T00:00:00Z" }), mark("2", { text: "suyo" }), mark("3")]);
  assert.deepEqual(result.map(m => m.text), ["nuevo", "mío", ""]);
});
test("exportar", () => {
  const all = [comic(mark("1", { tags: ["a"], text: "=HOY()" }), mark("2", { type: "note", page: null, text: 'dijo "hola"; chau' }))];
  assert.match(toMarkdown(all), /## La Telaraña 2[\s\S]*\*\*General · 28\/12\/2026\*\*[\s\S]*- Página 5: =HOY\(\) `#a`/);
  assert.match(toCsv(all), /;Marcador;5;'=HOY\(\);a;/);
  assert.match(toCsv(all), /;Nota;;"dijo ""hola""; chau";;/);
});
test("la copia vuelve igual, y se descarta lo inválido", () => {
  const good = comic(mark("1", { tags: ["a"] }), mark("2", { type: "note", page: null, text: "x" }));
  assert.deepEqual(fromBackup(toBackup([good]))?.map(c => c.marks), [good.marks]);
  assert.equal(fromBackup("hola"), null);
  assert.equal(fromBackup('{"comics":[]}'), null);
  const bad = [{ ...good, id: "../x" }, { ...good, marks: [null, mark("1", { page: -1 }), { ...mark("2"), tags: "a" }, mark("3", { createdUtc: "x" })] }];
  assert.deepEqual(fromBackup(toBackup(bad as MarkedComic[]))?.map(c => c.marks), [[]]);
});
