// Actual generated worker bundle, local fonts and synthetic transcript. No
// browser, preview server, credentials, recording, or inference request.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import {
  assembleTranscriptDocument,
  transcriptBody,
} from "../src/lib/transcription/document";

const doc = assembleTranscriptDocument({
  jobId: crypto.randomUUID(),
  title: "La rivoluzione scientifica e il metodo sperimentale",
  subject: "Storia",
  language: "auto",
  segments: Array.from({ length: 24 }, (_, index) => ({
    id: `s${index}`,
    chunkId: `c${Math.floor(index / 4)}`,
    startSeconds: index * 30,
    endSeconds: (index + 1) * 30,
    status: index === 7 ? ("uncertain" as const) : ("confirmed" as const),
    text:
      index === 0
        ? String.raw`Ehm, allora, allora: oggi parliamo della rivoluzione scientifica. Ripeto, della rivoluzione scientifica. **parola** [sito](https://example.invalid) # simbolo. \(testo non chiuso. English stays English; cogito ergo sum; λόγος.`
        : `Passaggio ${index + 1}. ` +
          "La professoressa descrive il metodo sperimentale, poi ripete il concetto: osservare, formulare un’ipotesi e verificare i risultati. Non eliminiamo le ripetizioni e non riscriviamo le sue parole. ".repeat(
            7,
          ),
  })),
});
doc.createdAt = "2026-11-26T12:00:00Z";
doc.updatedAt = doc.createdAt;
const nativeFetch = globalThis.fetch;
let deliver!: (value: {
  ok: boolean;
  buffer: ArrayBuffer;
  message?: string;
}) => void;
const result = new Promise<{
  ok: boolean;
  buffer: ArrayBuffer;
  message?: string;
}>((done) => {
  deliver = done;
});
const diagnostics: unknown[] = [];
const fontNames = [
  "NotoSans-Regular.ttf",
  "NotoSans-Bold.ttf",
  "NotoSansMath-Regular.ttf",
];
globalThis.fetch = async (input) => {
  const url = new URL(String(input));
  const name = url.pathname.split("/").at(-1)!;
  assert.equal(url.origin, "https://pdf-test.invalid");
  assert(fontNames.includes(name));
  return new Response(await readFile(resolve("public/fonts", name)));
};
Object.assign(globalThis, {
  self: {
    location: { origin: "https://pdf-test.invalid" },
    postMessage: (data: {
      type?: string;
      ok: boolean;
      buffer: ArrayBuffer;
      message?: string;
    }) => {
      if (data.type === "font-diagnostic") diagnostics.push(data);
      else deliver(data);
    },
  },
});
try {
  await import(pathToFileURL(resolve("public/pdf/pdf.worker.js")).href);
  await (
    globalThis.self as unknown as { onmessage(event: unknown): Promise<void> }
  ).onmessage({ data: { document: doc, markdown: transcriptBody(doc) } });
  const rendered = await result;
  assert(rendered.ok, rendered.message);
  const pdf = await PDFDocument.load(rendered.buffer);
  assert(pdf.getPageCount() >= 4);
  assert.equal(pdf.getTitle(), `Sbobinatura - ${doc.title}`);
  await mkdir("tmp/pdfs", { recursive: true });
  await writeFile(
    "tmp/pdfs/ProfToPdf-sbobinatura-2.0.1.pdf",
    new Uint8Array(rendered.buffer),
  );
  console.log(
    JSON.stringify({
      synthetic: true,
      actualWorkerBundle: true,
      pages: pdf.getPageCount(),
      bytes: rendered.buffer.byteLength,
      output: "tmp/pdfs/ProfToPdf-sbobinatura-2.0.1.pdf",
      diagnostics,
    }),
  );
} finally {
  globalThis.fetch = nativeFetch;
}
