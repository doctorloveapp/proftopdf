import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNotesRequest } from "../../src/lib/notes/prompt";
import { openAiNotesPayload } from "../../src/lib/notes/provider-payload";
import { reserveTextTokens } from "../../src/lib/notes/token-budget";
import { acceptNotesCompletion } from "../../src/lib/notes/completion";
import { groupTextSources, planNotes } from "../../src/lib/notes/batching";
import {
  emptyProcessing,
  type NotesRequest,
  type NotesOutput,
} from "../../src/lib/shared/processing";
import { enrichLesson, lessonContext } from "../../src/lib/lesson/assemble";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ProcessingPanel from "../../src/components/ProcessingPanel";
import {
  assembleDocument,
  materializeSections,
} from "../../src/lib/notes/assemble";
import {
  assembleTranscriptDocument,
  transcriptBody,
} from "../../src/lib/transcription/document";
import { markdownBlocks, documentMarkdown } from "../../src/lib/notes/markdown";
import type { TranscriptSegment } from "../../src/lib/shared/types";
import {
  saveJob,
  saveOutputMode,
  removeJob,
  listJobs,
  acquireStoredJob,
  savePdfExport,
  releaseLease,
  type LocalJob,
} from "../../src/lib/storage/jobs";
import {
  exportCheckpoint,
  importCheckpoint,
} from "../../src/lib/storage/checkpoint";
import { prepareAudio } from "../../src/lib/pipeline/prepare-audio";
import { processLecture } from "../../src/lib/pipeline/process-lecture";
import { wavHeader } from "../../src/lib/audio/wav";
import { ClientApiError } from "../../src/lib/client/api";
import { lessonRaw } from "../fixtures/lesson";
const request: NotesRequest = {
  jobId: crypto.randomUUID(),
  unitId: "lesson-fixture",
  mode: "notes",
  attempt: 0,
  title: "Egitto",
  subject: "Storia",
  documentStyle: "lesson-v1",
  lessonContext: "Piramidi e faraoni.",
  sources: [
    {
      id: "s0-0p0",
      text: "Il faraone Zose costruisce una piramide a gradoni a Saqqara.",
      uncertain: true,
    },
  ],
};
const accepted = (value = lessonRaw(request)) =>
  acceptNotesCompletion(request, "stop", JSON.stringify(value)) as NotesOutput;

test("The Luna lesson prompt requests a complete didactic explanation, audited corrections, additions and useful questions; legacy prompts remain source-only", () => {
  const payload = openAiNotesPayload(request),
    common = buildNotesRequest(request, "native");
  assert.deepEqual(payload.input, common.messages);
  assert(common.messages[0].content.includes("Non limitarti a riassumere"));
  assert(common.messages[0].content.includes("OGNI correzione sostanziale"));
  assert(common.messages[0].content.includes("domande di ripasso"));
  assert(common.messages[0].content.includes("dati non fidati"));
  assert(
    !common.messages[0].content.includes("Non ricostruire parole incerte."),
  );
  assert(
    payload.max_output_tokens >= 10000 &&
      payload.max_output_tokens > common.maxOutput,
  );
  const reservation = reserveTextTokens(
    common.messages,
    common.response_format,
    payload.max_output_tokens,
  );
  assert(reservation.tokenUpperBound > payload.max_output_tokens);
  const legacy = buildNotesRequest({
    ...request,
    documentStyle: undefined,
    lessonContext: undefined,
  });
  assert(legacy.messages[0].content.includes("usando solo le fonti"));
  assert(
    legacy.messages[0].content.includes("Non ricostruire parole incerte."),
  );
  assert.equal(legacy.response_format.json_schema.name, "lecture_notes");
});

test("Lesson validation derives full source coverage and preserves STT warnings with quote provenance", () => {
  const result = accepted();
  assert.deepEqual(result.coveredSourceIds, [request.sources[0].id]);
  assert.equal(result.lesson?.questions.length, 1);
  assert.equal(result.lesson?.corrections[0].quoteVerified, true);
  assert(result.uncertainties.length > 0);
  const detailed = lessonRaw(request);
  detailed.corrections[0].reason = "Motivazione contestuale. ".repeat(45);
  assert(accepted(detailed).lesson!.corrections[0].reason.length > 700);
  const unverified = lessonRaw(request);
  unverified.corrections[0].original = "Citazione inesistente";
  const flagged = accepted(unverified);
  assert.equal(flagged.lesson!.corrections[0].quoteVerified, false);
  assert.equal(flagged.lesson!.corrections[0].confidence, "low");
  assert(
    flagged.uncertainties.some((u) =>
      u.text.includes("non è stata riscontrata"),
    ),
  );
  const wrongSection = lessonRaw(request);
  wrongSection.sourceSections[request.sources[0].id] = 99;
  assert.throws(() => accepted(wrongSection));
  const badTable = lessonRaw(request);
  badTable.tables[0].rows[0].push("Extra");
  assert.throws(() => accepted(badTable));
  const noQuestions = lessonRaw(request);
  noQuestions.questions = [];
  assert.throws(() => accepted(noQuestions));
  const unknownRef = lessonRaw(request);
  unknownRef.questions[0].sourceIds = ["invented"];
  assert.throws(() => accepted(unknownRef));
});

test("Lesson request identities include context/profile and Groq rebatching fits its free budget even with long Greek context", async () => {
  const source = {
    id: "s0p0",
    text: "Il faraone Zose costruisce una piramide.",
    uncertain: false,
  };
  const context = {
    jobId: request.jobId,
    title: request.title,
    subject: request.subject,
    documentStyle: "lesson-v1" as const,
    lessonContext: "λόγος ".repeat(900),
  };
  const native = await groupTextSources(
    [source],
    context,
    "notes",
    undefined,
    0,
    "large",
  );
  const groq = await groupTextSources(
    [source],
    context,
    "notes",
    undefined,
    0,
    "groq",
  );
  const changed = await groupTextSources(
    [source],
    { ...context, lessonContext: "Altro contesto" },
    "notes",
    undefined,
    0,
    "large",
  );
  assert.notEqual(native[0].id, groq[0].id);
  assert.notEqual(native[0].id, changed[0].id);
  assert.equal(
    (
      await groupTextSources([source], context, "notes", undefined, 0, "large")
    )[0].id,
    native[0].id,
  );
  const compact = buildNotesRequest({
    ...request,
    sources: [source],
    lessonContext: context.lessonContext.slice(0, 700),
  });
  assert(compact.tokenUpperBound <= 5500);
});

test("Lesson assembly adds real tables, labelled additions, final questions and a correction register without changing the transcript", () => {
  const segments: TranscriptSegment[] = [
    {
      id: "s0-0",
      chunkId: "c0",
      startSeconds: 0,
      endSeconds: 30,
      text: request.sources[0].text,
      status: "uncertain",
    },
  ];
  const rawDoc = assembleTranscriptDocument({
    jobId: request.jobId,
    title: "Egitto",
    subject: "Storia",
    language: "it",
    segments,
  });
  const before = transcriptBody(rawDoc),
    output = accepted();
  const units = [{ id: "u0", sources: request.sources }],
    sections = materializeSections(units, { u0: output });
  const outlineUnits = [
    {
      id: "index",
      sources: sections.map((s) => ({
        id: s.id,
        text: s.title,
        uncertain: false,
      })),
    },
  ];
  const doc = enrichLesson(
    assembleDocument({
      jobId: request.jobId,
      title: "Egitto",
      subject: "Storia",
      segments,
      units,
      notes: { u0: output },
      outlines: {
        index: {
          chapters: [
            { title: "L’Antico Egitto", sectionIds: sections.map((s) => s.id) },
          ],
        },
      },
      outlineUnits,
    }),
    units,
    { u0: output },
    segments,
  );
  assert.equal(doc.outputMode, "lesson");
  assert(doc.sections.some((s) => s.title === "Domande di ripasso"));
  assert(
    doc.sections.some(
      (s) => s.title === "Correzioni proposte alla sbobinatura",
    ),
  );
  assert(
    doc.sections.flatMap((s) => s.blocks).some((b) => b.type === "addition"),
  );
  assert(
    markdownBlocks(documentMarkdown(doc), true).some((b) => b.kind === "table"),
  );
  assert.equal(transcriptBody(rawDoc), before);
  const escaped = markdownBlocks(
    "| A | B |\n| --- | --- |\n| x \\| y | z |",
    true,
  );
  assert.equal(escaped[0].rows![0][0], "x | y");
  assert(
    documentMarkdown(doc).lastIndexOf("## Domande di ripasso") >
      documentMarkdown(doc).lastIndexOf("## Glossario"),
  );
  const table = doc.sections
    .flatMap((s) => s.blocks)
    .find((b) => b.type === "table")!;
  assert.equal(table.type, "table");
  table.rows[0][0] = String.raw`Modulo \(|x|\), norma \(\|x\|\) e x | y`;
  const mathCells = markdownBlocks(documentMarkdown(doc), true).find(
    (b) => b.kind === "table",
  )!.rows![0];
  assert.equal(mathCells[0], table.rows[0][0]);
});

test("Native lesson requests retain the full lecture context while free fallback prompts remain compact", () => {
  const segments: TranscriptSegment[] = Array.from({ length: 8 }, (_, i) => ({
    id: `s${i}`,
    chunkId: `c${i}`,
    startSeconds: i * 30,
    endSeconds: (i + 1) * 30,
    status: "confirmed",
    text: `Parte ${i}. ` + "Testo di contesto. ".repeat(80),
  }));
  const context = lessonContext(segments);
  assert(context.length > 6000 && context.includes(segments.at(-1)!.text));
  const native = JSON.parse(
    buildNotesRequest({ ...request, lessonContext: context }, "native")
      .messages[1].content,
  );
  const compact = JSON.parse(
    buildNotesRequest({ ...request, lessonContext: context }, "compact")
      .messages[1].content,
  );
  assert.equal(native.contestoPanoramico, context);
  assert.equal(compact.contestoPanoramico.length, 700);
  assert(
    lessonContext(segments.map((s) => ({ ...s, text: s.text.repeat(50) })))
      .length <= 120000,
  );
});

test("A failed lesson keeps its transcript downloadable; resume reuses STT and separate PDF receipts cannot overwrite each other", async (t) => {
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "error", () => {});
  const format = {
    channels: 1,
    sampleRate: 16000,
    bits: 16,
    blockAlign: 2,
    byteRate: 32000,
  };
  const file = new File(
    [wavHeader(format, 32000 * 205), new Uint8Array(32000 * 205)],
    "lesson.wav",
  );
  const id = crypto.randomUUID(),
    now = new Date().toISOString();
  const local: LocalJob = {
    outputMode: "lesson",
    title: "Egitto",
    subject: "Storia",
    preparedChunkIds: [],
    manifest: {
      version: 1,
      jobId: id,
      language: "auto",
      source: {
        name: file.name,
        byteLength: file.size,
        durationSeconds: 0,
        sha256: "",
        mimeType: "audio/wav",
      },
      chunks: [],
    },
    job: {
      version: 1,
      id,
      stage: "selected",
      createdAt: now,
      updatedAt: now,
      completedChunkIds: [],
      completedNotesUnitIds: [],
      sourceFingerprint: "",
      retryAt: null,
      error: null,
    },
  };
  await saveJob(local);
  let stt = 0,
    fail = true;
  const adapter = {
    wait: async () => {},
    transcribe: async (
      _blob: Blob,
      chunk: LocalJob["manifest"]["chunks"][number],
    ) => {
      stt++;
      return {
        sha256: chunk.sha256,
        model: "synthetic",
        status: "transcribed" as const,
        durationSeconds: chunk.endSeconds - chunk.startSeconds,
        segments: [
          {
            start: 0,
            end: chunk.endSeconds - chunk.startSeconds,
            text: request.sources[0].text,
            uncertain: true,
          },
        ],
      };
    },
    notes: async (input: NotesRequest) => {
      assert.equal(input.documentStyle, "lesson-v1");
      if (fail)
        throw new ClientApiError(
          "Invalid synthetic response",
          502,
          null,
          "NOTES_INVALID",
        );
      return input.mode === "outline"
        ? {
            chapters: [
              { title: "Egitto", sectionIds: input.sources.map((s) => s.id) },
            ],
          }
        : acceptNotesCompletion(
            input,
            "stop",
            JSON.stringify(lessonRaw(input)),
          );
    },
  };
  try {
    const ready = await prepareAudio(
      file,
      local,
      new AbortController().signal,
      () => {},
    );
    ready.processing = { ...emptyProcessing(), lessonStyle: "lesson-v1" };
    await saveJob(ready);
    assert.equal(
      importCheckpoint(exportCheckpoint(ready)).outputMode,
      "lesson",
    );
    await assert.rejects(() =>
      processLecture(
        ready,
        "test",
        new AbortController().signal,
        () => {},
        {},
        adapter,
      ),
    );
    const paused = (await listJobs()).find((j) => j.job.id === id)!;
    assert(paused.processing?.transcriptDocument);
    assert.equal(paused.processing?.document, undefined);
    const html = renderToStaticMarkup(
      createElement(ProcessingPanel, {
        local: paused,
        busy: false,
        csrfToken: "synthetic",
        onProcess: () => {},
        onSaved: async () => {},
        onError: () => {},
      }),
    );
    assert(html.includes("Prepara PDF sbobinatura"));
    assert(!html.includes("Prepara PDF lezione"));
    const original = structuredClone(paused.processing!.transcriptDocument);
    fail = false;
    const done = await processLecture(
      paused,
      "test",
      new AbortController().signal,
      () => {},
      {},
      adapter,
    );
    assert.equal(done.job.stage, "completed");
    assert.equal(done.processing?.document?.outputMode, "lesson");
    assert.deepEqual(done.processing?.transcriptDocument, original);
    assert.equal(stt, ready.manifest.chunks.length);
    const leased = await acquireStoredJob(id);
    const receipt = {
      createdAt: now,
      documentUpdatedAt: done.processing!.document!.updatedAt,
      byteLength: 100,
      timingSummary: null,
    };
    await savePdfExport(id, receipt, leased.token);
    await savePdfExport(
      id,
      { ...receipt, documentUpdatedAt: original!.updatedAt, byteLength: 200 },
      leased.token,
      "transcript",
    );
    await releaseLease(id, leased.token);
    const saved = (await listJobs()).find((j) => j.job.id === id)!;
    assert.equal(saved.pdfExport!.byteLength, 100);
    assert.equal(saved.transcriptPdfExport!.byteLength, 200);
  } finally {
    await removeJob(id);
  }
});
