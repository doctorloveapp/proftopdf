import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNotesRequest } from "../../src/lib/notes/prompt";
import { acceptNotesCompletion } from "../../src/lib/notes/completion";
import { validateNotesOutput } from "../../src/lib/notes/request";
import { planNotes, groupTextSources } from "../../src/lib/notes/batching";
import {
  assembleDocument,
  materializeSections,
} from "../../src/lib/notes/assemble";
import { enrichLesson } from "../../src/lib/lesson/assemble";
import {
  selectLessonStyle,
  lessonOutlineSources,
} from "../../src/lib/lesson/editorial";
import {
  lessonPresentation,
  normalizeLessonDraft,
} from "../../src/lib/lesson/presentation";
import { documentMarkdown } from "../../src/lib/notes/markdown";
import {
  emptyProcessing,
  type NotesOutput,
  type NotesRequest,
} from "../../src/lib/shared/processing";
import type { TranscriptSegment } from "../../src/lib/shared/types";
import { editorialRaw } from "../fixtures/lesson";
import {
  saveJob,
  listJobs,
  removeJob,
  type LocalJob,
} from "../../src/lib/storage/jobs";
import { prepareAudio } from "../../src/lib/pipeline/prepare-audio";
import { processLecture } from "../../src/lib/pipeline/process-lecture";
import { ClientApiError } from "../../src/lib/client/api";
import { wavHeader } from "../../src/lib/audio/wav";
import { boundedLessonContext } from "../../src/lib/lesson/context";

const input: NotesRequest = {
  jobId: crypto.randomUUID(),
  unitId: "editorial-fixture",
  mode: "notes",
  attempt: 0,
  documentStyle: "lesson-v2",
  title: "La lezione",
  subject: "Storia",
  sources: [
    {
      id: "s0p0",
      text: "Il faraone Zose costruì una piramide; il titolo è corrotto, ma le donne potevano stipulare contratti e lasciare eredità.",
      uncertain: true,
    },
    {
      id: "s1p0",
      text: "Questa divinità era collegata al potere del sovrano.",
      uncertain: false,
    },
  ],
};
const accept = (raw = editorialRaw(input)) =>
  acceptNotesCompletion(input, "stop", JSON.stringify(raw)) as NotesOutput;
function assembled(output = accept()) {
  const segments: TranscriptSegment[] = input.sources.map((s, i) => ({
    id: `s${i}`,
    chunkId: `c${i}`,
    text: s.text,
    startSeconds: i * 90,
    endSeconds: (i + 1) * 90,
    status: s.uncertain ? "uncertain" : "confirmed",
  }));
  const units = [{ id: "u0", sources: input.sources }],
    notes = { u0: output };
  const sections = materializeSections(units, notes),
    outlineUnits = [{ id: "index", sources: lessonOutlineSources(sections) }];
  return enrichLesson(
    assembleDocument({
      jobId: input.jobId,
      title: input.title,
      subject: input.subject,
      segments,
      units,
      notes,
      outlineUnits,
      outlines: {
        index: {
          chapters: [
            {
              title: "Piramidi e potere",
              sectionIds: sections.map((s) => s.id),
            },
          ],
        },
      },
    }),
    units,
    notes,
    segments,
  );
}

test("Editorial prompt is general, inventories sources before writing, separates evidence and keeps study tools optional", () => {
  const prompt = buildNotesRequest(input, "native");
  assert(prompt.messages[0].content.includes("sourceInventory"));
  assert(prompt.messages[0].content.includes("conceptChecks"));
  const review = buildNotesRequest(
    { ...input, editorialDraft: "{}" },
    "native",
  );
  assert(
    /capitale|sede politica|sede del governo/.test(review.messages[0].content),
  );
  assert(review.messages[0].content.includes("NON autorevole"));
  assert(
    !/Egitto|Tutank|Qadesh|Menfi|Gilgamesh/.test(prompt.messages[0].content),
  );
  const properties = prompt.response_format.json_schema.schema
    .properties as Record<string, unknown>;
  assert.equal(Object.keys(properties)[0], "sourceInventory");
  const raw = editorialRaw(input);
  raw.tables = [];
  raw.additions = [];
  raw.questions = [];
  raw.glossary = [];
  raw.corrections = [];
  const result = accept(raw);
  assert.equal(result.lesson!.questions.length, 0);
  assert.equal(result.uncertainties.length, 0); // raw recognition warning is not a blanket content warning
  assert.equal(
    result.lesson!.audit!.sourceInventory.s0p0.recoverable.length,
    1,
  );
  const missingInventory = {
    ...raw,
    sourceInventory: { s0p0: raw.sourceInventory.s0p0 },
  };
  const unreferenced = editorialRaw(input);
  unreferenced.corrections[0].note = ""; // routine corrections have no student note
  unreferenced.glossary.push({
    term: "Voce senza fonte",
    definition: "Definizione non attribuita.",
    sourceIds: [],
  });
  const safe = accept(unreferenced);
  assert(!safe.glossary.some((t) => t.term === "Voce senza fonte"));
  assert.equal(safe.lesson!.audit!.unreferencedGlossary!.length, 1);
  const substantive = editorialRaw(input);
  const important = {
    ...substantive.corrections[0],
    importance: "substantive" as const,
    note: "",
  };
  const recovered = acceptNotesCompletion(
    input,
    "stop",
    JSON.stringify({ ...substantive, corrections: [important] }),
  ) as NotesOutput;
  assert(recovered.lesson!.corrections[0].note!.includes(important.corrected));
  assert.throws(() =>
    acceptNotesCompletion(input, "stop", JSON.stringify(missingInventory)),
  );
});

test("Only substantive and specific notes appear in a final short appendix; diagnostics stay private and tools match contents", () => {
  const output = accept();
  output.lesson!.corrections = Array.from({ length: 60 }, (_, i) => ({
    sourceId: "s0p0",
    original: `Nome${i}`,
    corrected: `Forma${i}`,
    reason: "Dettaglio diagnostico privato",
    confidence: "high",
    importance: "routine",
    note: `Refuso${i}`,
    quoteVerified: false,
  }));
  output.lesson!.corrections.push({
    sourceId: "s0p0",
    original: "titolo",
    corrected: "lettura incerta",
    reason: "Dettaglio diagnostico privato",
    confidence: "low",
    importance: "substantive",
    note: "Titolo del sovrano: verificare la lettura nel confronto con la divinità.",
    quoteVerified: false,
  });
  output.lesson!.reviewNotes = [
    {
      topic: "Data",
      text: "L'intervallo numerico non è leggibile; controllare la data della transizione.",
      sourceIds: ["s0p0"],
    },
  ];
  output.lesson!.additions[0].title =
    "Approfondimento (integrazione): Approfondimento: Un confronto";
  const doc = assembled(output),
    markdown = documentMarkdown(doc),
    presentation = lessonPresentation(doc);
  assert.equal(presentation.at(-1)!.id, "lesson-corrections");
  assert.equal(presentation.at(-2)!.id, "lesson-review");
  assert(
    markdown.lastIndexOf("## Note su ricostruzioni") >
      markdown.lastIndexOf("## Domande di ripasso"),
  );
  assert(
    markdown.lastIndexOf("## Domande di ripasso") >
      markdown.lastIndexOf("## Glossario"),
  );
  assert.equal(doc.sections.at(-1)!.blocks[0].type, "list");
  assert(
    !markdown.includes("Refuso0") && !markdown.includes("diagnostico privato"),
  );
  assert(
    !markdown.includes("Questo passaggio") &&
      !markdown.includes("citazione non"),
  );
  assert(markdown.includes("[segmento 00:00 - 01:30]"));
  assert(!markdown.includes("Ricostruzione da controllare"));
  assert(!markdown.includes("Approfondimento (integrazione): Approfondimento"));
  assert(markdown.includes("Integrazione: **Un confronto**"));
  assert.equal(doc.gaps.length, 0);
  const toc = markdown
    .split("## Sommario\n\n")[1]
    .split(/^## /m)[0]
    .split("\n")
    .filter((s) => /^\d+\. /.test(s))
    .map((s) => s.replace(/^\d+\. /, ""));
  assert.deepEqual(
    toc,
    presentation.filter((s) => s.level === 1).map((s) => s.title),
  );
  assert.equal(doc.sections.filter((s) => /Piramidi/.test(s.title)).length, 1);
});

test("Important uncertainty notes are not silently truncated to a decorative quota", () => {
  const output = accept();
  output.lesson!.reviewNotes = Array.from({ length: 8 }, (_, i) => ({
    topic: `Questione ${i}`,
    text: `Verificare il dettaglio ${i}.`,
    sourceIds: ["s0p0"],
  }));
  const last = assembled(output).sections.at(-1)!;
  assert.equal(last.blocks[0].type, "list");
  const text = last.blocks[0].items
    .map((item) => item.map((p) => p.text).join(""))
    .join(" ");
  for (let i = 0; i < 8; i++)
    assert(text.includes(`Verificare il dettaglio ${i}.`));
});

test("Edited lessons retain final appendix order and a rebuilt contents list, while transcripts remain literal", () => {
  const output = accept();
  output.lesson!.reviewNotes = [
    {
      topic: "Nome",
      text: "Verificare soltanto questo nome.",
      sourceIds: ["s0p0"],
    },
  ];
  const doc = assembled(output);
  const edited =
    "# Lezione\n\n## Sommario\n\n1. Indice vecchio\n\n## Note su ricostruzioni e punti da verificare\n\nNota conservata.\n\n## Capitolo\n\nTesto conservato.\n\n## Domande di ripasso\n\nUna domanda.\n";
  const normalized = normalizeLessonDraft(edited, doc);
  assert(
    normalized.indexOf("Testo conservato") <
      normalized.indexOf("Nota conservata"),
  );
  assert(
    normalized.indexOf("Una domanda") < normalized.indexOf("Nota conservata"),
  );
  assert(
    normalized.includes(
      "1. Capitolo\n2. Domande di ripasso\n3. Note su ricostruzioni",
    ),
  );
  assert(!normalized.includes("Indice vecchio"));
  assert.equal(
    normalizeLessonDraft(edited, {
      ...doc,
      editorialVersion: undefined,
      outputMode: "transcript",
    }),
    edited,
  );
  assert.equal(normalizeLessonDraft(normalized, doc), normalized);
});

test("Editorial outline may reorder topics but must contain every section once; legacy chronological validation is unchanged", () => {
  const outline: NotesRequest = { ...input, mode: "outline" };
  const reordered = {
    chapters: [{ title: "Un percorso", sectionIds: ["s1p0", "s0p0"] }],
  };
  assert.doesNotThrow(() => validateNotesOutput(outline, reordered));
  assert.throws(() =>
    validateNotesOutput({ ...outline, documentStyle: "lesson-v1" }, reordered),
  );
  assert.throws(() =>
    validateNotesOutput(outline, {
      chapters: [{ title: "Doppio", sectionIds: ["s0p0", "s0p0"] }],
    }),
  );
  assert.throws(() =>
    validateNotesOutput(outline, {
      chapters: [{ title: "Manca", sectionIds: ["s0p0"] }],
    }),
  );
});

test("Complete v2 lessons can exceed the legacy response bound while retaining strict size ceilings and draft request headroom", async () => {
  const raw = editorialRaw(input);
  raw.sections[0].paragraphs = [
    "Spiegazione completa e pertinente. ".repeat(1600),
  ];
  assert(Buffer.byteLength(JSON.stringify(raw)) > 44000);
  assert.doesNotThrow(() => accept(raw));
  assert.throws(() =>
    acceptNotesCompletion(
      { ...input, documentStyle: "lesson-v1" },
      "stop",
      JSON.stringify(raw),
    ),
  );
  raw.sections[0].paragraphs = ["Spiegazione. ".repeat(9000)];
  assert.throws(() => accept(raw));
  const context = boundedLessonContext(
    "INIZIO" + "漢字".repeat(59990) + "FINE",
  );
  assert(Buffer.byteLength(context) <= 200000);
  assert(context.includes("INIZIO") && context.includes("FINE"));
  const sources = Array.from({ length: 30 }, (_, i) => ({
    id: `s${i}`,
    text: "x".repeat(1900),
    uncertain: false,
  }));
  const wire = {
    ...input,
    sources,
    lessonContext: context,
    editorialDraft: '"'.repeat(96000),
  };
  assert(Buffer.byteLength(JSON.stringify(wire)) < 512000);
});

test("Editorial batching uses complete bounded sources and preserves paid work when resized for free fallback", async () => {
  const segments: TranscriptSegment[] = Array.from({ length: 23 }, (_, i) => ({
    id: `s${i}`,
    chunkId: `c${i}`,
    startSeconds: i * 90,
    endSeconds: (i + 1) * 90,
    status: "confirmed",
    text: `Argomento ${i}. ` + "Testo recuperabile. ".repeat(60),
  }));
  const data = emptyProcessing();
  data.notesBudgetProfile = "large";
  const plan = await planNotes(segments, data, input);
  assert.equal(plan.units.length, 1);
  assert.equal(plan.units[0].sources.length, 23);
  assert(plan.units[0].sources.every((s) => Buffer.byteLength(s.text) <= 1900));
  const greek = {
    ...input,
    sources: [{ id: "g0", text: "λόγος ".repeat(150), uncertain: true }],
  };
  const compact = await groupTextSources(
    greek.sources,
    greek,
    "notes",
    undefined,
    0,
    "groq",
  );
  assert.equal(compact.length, 1);
  assert(
    buildNotesRequest({ ...greek, sources: compact[0].sources })
      .tokenUpperBound <= 5500,
  );
  data.notesPlan = plan;
  data.notes[plan.units[0].id] = accept();
  data.notesBudgetProfile = "groq";
  const resized = await planNotes(segments, data, input);
  assert.equal(resized.units[0].id, plan.units[0].id);
});

test("Lesson style is frozen for started v1 work and selected as v2 only before LLM operations begin", () => {
  assert.equal(selectLessonStyle(emptyProcessing()), "lesson-v2");
  const prior = emptyProcessing();
  prior.notes.u0 = accept();
  assert.equal(selectLessonStyle(prior), "lesson-v1");
  const pending = emptyProcessing();
  pending.failedUnitId = "outline-started";
  assert.equal(selectLessonStyle(pending), "lesson-v1");
  const current = emptyProcessing();
  current.lessonStyle = "lesson-v2";
  current.failedUnitId = "notes-started";
  assert.equal(selectLessonStyle(current), "lesson-v2");
});

test("Editorial pipeline persists an outline rebatch across failure/resume without repeating paid notes or STT", async (t) => {
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "error", () => {});
  const id = crypto.randomUUID(),
    now = new Date().toISOString();
  const format = {
    channels: 1,
    sampleRate: 16000,
    bits: 16,
    blockAlign: 2,
    byteRate: 32000,
  };
  const file = new File(
    [wavHeader(format, 32000 * 205), new Uint8Array(32000 * 205)],
    "editorial.wav",
  );
  const local: LocalJob = {
    outputMode: "lesson",
    title: "Lezione",
    subject: "Storia",
    preparedChunkIds: [],
    manifest: {
      version: 1,
      jobId: id,
      language: "auto",
      source: {
        name: file.name,
        mimeType: "audio/wav",
        byteLength: file.size,
        durationSeconds: 0,
        sha256: "",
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
      error: null,
      retryAt: null,
    },
  };
  let stt = 0,
    notes = 0,
    rebatch = false,
    fail = true;
  let failReview = true,
    draftCalls = 0;
  const reviewIds: string[] = [];
  const outlines: string[] = [];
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
            text: input.sources[0].text,
            uncertain: true,
          },
        ],
      };
    },
    notes: async (request: NotesRequest) => {
      assert.equal(request.documentStyle, "lesson-v2");
      if (request.mode === "notes") {
        notes++;
        if (request.editorialDraft) {
          reviewIds.push(request.unitId);
          if (failReview)
            throw new ClientApiError(
              "Synthetic lost review result",
              503,
              null,
              "RESULT_UNCERTAIN",
            );
        } else draftCalls++;
        return acceptNotesCompletion(
          request,
          "stop",
          JSON.stringify(editorialRaw(request)),
        );
      }
      if (!rebatch) {
        rebatch = true;
        throw new ClientApiError(
          "Synthetic pre-inference resize",
          413,
          null,
          "NOTES_REBATCH",
        );
      }
      outlines.push(request.unitId);
      if (fail)
        throw new ClientApiError(
          "Synthetic lost result",
          503,
          null,
          "RESULT_UNCERTAIN",
        );
      return {
        chapters: [
          {
            title: "Una lezione coerente",
            sectionIds: request.sources.map((s) => s.id),
          },
        ],
      };
    },
  };
  try {
    await saveJob(local);
    const ready = await prepareAudio(
      file,
      local,
      new AbortController().signal,
      () => {},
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
    const failedReview = (await listJobs()).find((j) => j.job.id === id)!;
    assert(failedReview.processing!.lessonDrafts);
    assert.equal(Object.keys(failedReview.processing!.notes).length, 0);
    assert.equal(draftCalls, 1);
    failReview = false;
    await assert.rejects(() =>
      processLecture(
        failedReview,
        "test",
        new AbortController().signal,
        () => {},
        {},
        adapter,
      ),
    );
    const failed = (await listJobs()).find((j) => j.job.id === id)!;
    assert.equal(failed.processing!.lessonOutlinePlan!.profile, "groq");
    assert(failed.processing!.transcriptDocument);
    const pendingId = failed.processing!.lessonOutlinePlan!.units[0].id;
    assert(outlines.every((value) => value === pendingId));
    fail = false;
    const done = await processLecture(
      failed,
      "test",
      new AbortController().signal,
      () => {},
      {},
      adapter,
    );
    assert.equal(done.processing!.document!.editorialVersion, "lesson-v2");
    assert.equal(done.job.stage, "completed");
    assert.equal(draftCalls, 1);
    assert.equal(new Set(reviewIds).size, 1); // retrieval keeps the same operation
    assert.equal(notes, 1 + reviewIds.length);
    assert.equal(stt, ready.manifest.chunks.length);
    assert.equal(outlines.at(-1), pendingId);
  } finally {
    await removeJob(id);
  }
});
