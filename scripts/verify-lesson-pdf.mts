// Real generated worker and local fonts; no inference, browser or preview server.
// Requires the private output of verify:lesson (or an equivalent local fixture).
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PDFDocument } from "pdf-lib";
import { documentMarkdown } from "../src/lib/notes/markdown";
import {
  assembleTranscriptDocument,
  transcriptBody,
} from "../src/lib/transcription/document";
import type {
  LectureDocument,
  TranscriptSegment,
} from "../src/lib/shared/types";

const input = JSON.parse(
  await readFile("tmp/pdfs/v3/lesson-real.json", "utf8"),
) as {
  document: LectureDocument;
  segments: TranscriptSegment[];
};
const raw = assembleTranscriptDocument({
  jobId: input.document.jobId,
  title: input.document.title,
  subject: input.document.subject,
  language: input.document.language,
  segments: input.segments,
});
let deliver!: (result: {
  ok: boolean;
  buffer: ArrayBuffer;
  message?: string;
}) => void;
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const parsed = new URL(String(url)),
    name = parsed.pathname.split("/").at(-1)!;
  assert.equal(parsed.origin, "https://pdf-test.invalid");
  assert(
    [
      "NotoSans-Regular.ttf",
      "NotoSans-Bold.ttf",
      "NotoSansMath-Regular.ttf",
    ].includes(name),
  );
  return new Response(await readFile(resolve("public/fonts", name)));
};
const diagnostics: unknown[] = [];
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
  await mkdir("tmp/pdfs/v3", { recursive: true });
  await import(pathToFileURL(resolve("public/pdf/pdf.worker.js")).href);
  for (const [name, document, markdown] of [
    ["Lezione-Egitto-3.0.0", input.document, documentMarkdown(input.document)],
    ["Sbobinatura-Egitto-3.0.0", raw, transcriptBody(raw)],
  ] as const) {
    const result = new Promise<{
      ok: boolean;
      buffer: ArrayBuffer;
      message?: string;
    }>((done) => {
      deliver = done;
    });
    await (
      globalThis.self as unknown as { onmessage(event: unknown): Promise<void> }
    ).onmessage({ data: { document, markdown } });
    const rendered = await result;
    assert(rendered.ok, rendered.message);
    const pdf = await PDFDocument.load(rendered.buffer);
    assert(pdf.getPageCount() > 1);
    await writeFile(`tmp/pdfs/v3/${name}.pdf`, new Uint8Array(rendered.buffer));
    await writeFile(`tmp/pdfs/v3/${name}.md`, markdown);
    console.log(
      JSON.stringify({
        actualWorkerBundle: true,
        name,
        pages: pdf.getPageCount(),
        bytes: rendered.buffer.byteLength,
      }),
    );
  }
  await writeFile(
    "tmp/pdfs/v3/worker-diagnostics.json",
    JSON.stringify(diagnostics, null, 2),
  );
} finally {
  globalThis.fetch = nativeFetch;
}
