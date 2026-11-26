/// <reference lib="webworker" />
import { renderLecturePdf } from "../lib/pdf/render";
import type { LectureDocument } from "../lib/shared/types";
import type { PdfDiagnostic } from "../lib/pdf/diagnostics";
const worker = self as unknown as DedicatedWorkerGlobalScope;
worker.onmessage = async ({
  data,
}: {
  data: { document: LectureDocument; markdown?: string };
}) => {
  try {
    const fetchFont = async (name: string) => {
      const response = await fetch(
        new URL(`/fonts/${name}`, worker.location.origin),
      );
      if (!response.ok)
        throw new Error(`PDF_FONT_HTTP ${name} ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    };
    const fonts = await Promise.all(
      ["NotoSans-Regular.ttf", "NotoSans-Bold.ttf"].map(async (name) => {
        return fetchFont(name);
      }),
    );
    const bytes = await renderLecturePdf(data.document, data.markdown, {
      regular: fonts[0],
      bold: fonts[1],
      loadMath: () => fetchFont("NotoSansMath-Regular.ttf"),
      onDiagnostic: ((event, details) =>
        worker.postMessage({
          type: "font-diagnostic",
          event,
          details,
        })) satisfies PdfDiagnostic,
    });
    const buffer = new Uint8Array(bytes).buffer;
    worker.postMessage({ ok: true, buffer }, [buffer]);
  } catch (error) {
    const verbatim = data.document.outputMode === "transcript";
    const native =
      error instanceof Error ? error.message : "Unknown worker error";
    let code = "PDF_RENDER_FAILED",
      message = `Generazione PDF non riuscita. Esporta il log diagnostico; puoi comunque scaricare ${verbatim ? "il testo della sbobinatura" : "gli appunti Markdown"}.`;
    if (native.startsWith("PDF_UNSUPPORTED_GLYPH")) {
      code = "PDF_UNSUPPORTED_GLYPH";
      message = `I font PDF disponibili non contengono un simbolo (${native.split(" ").at(-1)}). Il testo è salvato: esporta il log oppure modifica il simbolo e riprova solo "Prepara PDF", senza rifare la trascrizione.`;
    } else if (/^PDF_TABLE_/.test(native)) {
      code = "PDF_TABLE_LAYOUT";
      message = "Una tabella non può essere impaginata: controlla numero di colonne e dimensione delle celle nel testo modificato. La lezione e la sbobinatura sono conservate.";
    } else if (/^PDF_MATH_/.test(native)) {
      code = native.startsWith("PDF_MATH_LAYOUT")
        ? "PDF_MATH_LAYOUT"
        : "PDF_MATH_INVALID";
      message =
        "Una formula non può essere composta correttamente. Gli appunti sono salvati: esporta il log o correggi la formula, poi riprova solo Prepara PDF.";
    } else if (/import|module|chunk/i.test(native)) {
      code = "PDF_MATH_LOAD";
      message =
        "Caricamento del compositore matematico fallito. Ricarica l’app e riprova solo Prepara PDF.";
    } else if (/PDF_FONT_HTTP|fetch|network/i.test(native)) {
      code = "PDF_FONT_LOAD";
      message =
        "Download dei font PDF fallito. Verifica la connessione e riprova.";
    } else if (/memory|allocation/i.test(native)) {
      code = "PDF_MEMORY";
      message =
        "Memoria insufficiente per il PDF. Chiudi altre schede e riprova.";
    }
    worker.postMessage({
      ok: false,
      code,
      nativeName: error instanceof Error ? error.name : "UnknownError",
      technicalMessage: native
        .replace(/(?:https?|file):\/\/\S+/g, "[worker]")
        .slice(0, 500),
      message,
    });
  }
};
