import { createExtractorFromData } from "node-unrar-js/esm";
import wasmUrl from "node-unrar-js/esm/js/unrar.wasm?url";

const wasm = fetch(wasmUrl).then(r => r.arrayBuffer());

addEventListener("message", async (event: MessageEvent<{ id: number; rar: ArrayBuffer }>) => {
  const { id, rar } = event.data;
  try {
    const extractor = await createExtractorFromData({ wasmBinary: await wasm, data: rar });
    const [file] = [...extractor.extract().files];
    if (!file?.extraction) throw new Error("vacío");
    const page = file.extraction.slice();
    postMessage({ id, page }, { transfer: [page.buffer] });
  } catch (e) {
    postMessage({ id, error: String((e as Error)?.message ?? e) });
  }
});
