import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  assembleTranscriptDocument,
  transcriptBody,
} from "../../src/lib/transcription/document";
import { documentFileStem, documentHeading } from "../../src/lib/pdf/naming";
import { documentMarkdown } from "../../src/lib/notes/markdown";
import { emptyProcessing } from "../../src/lib/shared/processing";
import {
  saveJob,
  saveOutputMode,
  saveMarkdownDraft,
  savePdfExport,
  listJobs,
  removeJob,
  acquireStoredJob,
  releaseLease,
  type LocalJob,
} from "../../src/lib/storage/jobs";
import {
  exportCheckpoint,
  importCheckpoint,
} from "../../src/lib/storage/checkpoint";
import { prepareAudio } from "../../src/lib/pipeline/prepare-audio";
import {
  processLecture,
  type ProcessingAdapter,
} from "../../src/lib/pipeline/process-lecture";
import { wavHeader } from "../../src/lib/audio/wav";
import { exportAudioLog } from "../../src/lib/audio/diagnostics";
import type { TranscriptSegment } from "../../src/lib/shared/types";
import OutputModePicker from "../../src/components/OutputModePicker";
import StudioApp from "../../src/components/StudioApp";

const literal = String.raw`Ehm, allora, allora: **parola** e [sito](https://example.invalid). English stays English. Cogito ergo sum. λόγος. \(formula non chiusa`;
function initial(file: File): LocalJob {
  const id = crypto.randomUUID(),
    now = new Date().toISOString();
  return {
    title: "Rivoluzione e società",
    subject: "Storia",
    outputMode: "transcript",
    pdfGenerationTracked: true,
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
        mimeType: file.type,
      },
      chunks: [],
    },
    job: {
      version: 1,
      id,
      stage: "selected",
      createdAt: now,
      updatedAt: now,
      sourceFingerprint: "",
      completedChunkIds: [],
      completedNotesUnitIds: [],
      retryAt: null,
      error: null,
    },
  };
}
function wav(seconds: number) {
  const format = {
    channels: 1,
    sampleRate: 16000,
    bits: 16,
    blockAlign: 2,
    byteRate: 32000,
  };
  return new File(
    [wavHeader(format, 32000 * seconds), new Uint8Array(32000 * seconds)],
    "source.wav",
  );
}

test("Transcript assembly preserves every recognized word and literal symbol, keeps uncertainty and never invents missing speech", () => {
  const segments: TranscriptSegment[] = [
    {
      id: "s0-0",
      chunkId: "c0",
      startSeconds: 0,
      endSeconds: 10,
      status: "confirmed",
      text: literal,
    },
    {
      id: "s0-1",
      chunkId: "c0",
      startSeconds: 10,
      endSeconds: 20,
      status: "uncertain",
      text: "Ehm, forse, forse.",
    },
    {
      id: "s1-missing",
      chunkId: "c1",
      startSeconds: 20,
      endSeconds: 30,
      status: "missing",
      text: "[Segmento non trascritto]",
    },
  ];
  const doc = assembleTranscriptDocument({
    jobId: crypto.randomUUID(),
    title: "Lezione",
    subject: "Storia",
    language: "auto",
    segments,
  });
  assert.equal(doc.outputMode, "transcript");
  assert.equal(doc.complete, false);
  assert.equal(doc.sections.length, 2);
  assert.equal(doc.sections[0].title, "00:00 - 00:20");
  assert.deepEqual(
    doc.sections
      .flatMap((s) => s.blocks)
      .filter((b) => b.type === "paragraph")
      .map((b) => b.content.map((p) => p.text).join("")),
    [literal, "Ehm, forse, forse."],
  );
  assert.equal(doc.gaps.length, 2);
  assert.equal(doc.glossary.length, 0);
  assert(transcriptBody(doc).includes(literal));
  assert(transcriptBody(doc).includes("non è stato ricostruito"));
  assert(!documentMarkdown(doc).includes("## Sommario"));
  assert(documentMarkdown(doc).includes("# Sbobinatura"));
  doc.createdAt = "2026-11-26T12:00:00Z";
  assert.equal(documentHeading(doc), "Storia - 26/11/2026");
  assert.equal(
    documentFileStem(doc),
    "Storia - Sbobinatura - Lezione - 26-11-2026",
  );
});

test("New transcript pipeline pauses/resumes with saved STT and produces a document without any notes/outline call", async (t) => {
  t.mock.method(console, "info", () => {});
  const file = wav(205),
    local = initial(file);
  await saveJob(local);
  try {
    const ready = await prepareAudio(
      file,
      local,
      new AbortController().signal,
      () => {},
    );
    assert.equal(ready.outputMode, "transcript");
    const calls: number[] = [];
    const adapter: ProcessingAdapter = {
      transcribe: async (_blob, chunk) => {
        calls.push(chunk.index);
        return {
          sha256: chunk.sha256,
          model: "synthetic",
          status: "transcribed",
          durationSeconds: chunk.endSeconds - chunk.startSeconds,
          segments: [
            {
              start: 0,
              end: chunk.endSeconds - chunk.startSeconds,
              text: `Parte ${chunk.index}: ${literal}`,
              uncertain: chunk.index === 1,
            },
          ],
        };
      },
      notes: async () => {
        throw new Error("Transcript mode MUST NOT invoke an LLM");
      },
      wait: async () => {
        throw new Error("No quota wait expected");
      },
    };
    const aborter = new AbortController();
    const paused = await processLecture(
      ready,
      "test",
      aborter.signal,
      (entry) => {
        if (entry.job.completedChunkIds.length === 1)
          aborter.abort("user-pause");
      },
      {},
      adapter,
    );
    assert.equal(paused.job.stage, "paused");
    assert.equal(paused.outputMode, "transcript");
    const done = await processLecture(
      paused,
      "test",
      new AbortController().signal,
      () => {},
      {},
      adapter,
    );
    assert.equal(done.job.stage, "completed");
    assert.deepEqual(
      calls,
      ready.manifest.chunks.map((c) => c.index),
    );
    assert.equal(done.processing?.document?.outputMode, "transcript");
    assert.equal(done.processing?.document?.complete, true);
    assert.deepEqual(done.processing?.notes, {});
    assert.deepEqual(done.processing?.outlines, {});
    assert.deepEqual(done.processing?.notesUsage, {});
    const paragraphs = done
      .processing!.document!.sections.flatMap((s) => s.blocks)
      .filter((b) => b.type === "paragraph");
    assert.equal(paragraphs.length, ready.manifest.chunks.length);
    assert(paragraphs.every((b) => b.content[0].text.includes(literal)));
    const log = JSON.parse(exportAudioLog(done.job.id, undefined, true, done));
    assert.equal(log.audioSummary.outputMode, "transcript");
    assert.equal(log.aiUsageSummary.trackedOperations, 0);
    assert(
      !log.events.some((e: { event: string }) => e.event.startsWith("notes.")),
    );
    const replay = await processLecture(
      done,
      "test",
      new AbortController().signal,
      () => {},
      {},
      adapter,
    );
    assert.equal(replay.job.stage, "completed");
    assert.equal(calls.length, ready.manifest.chunks.length);
    const beforeEdit = replay.processing!.document!.updatedAt;
    const leased = await acquireStoredJob(local.job.id);
    try {
      await saveMarkdownDraft(
        local.job.id,
        "Ehm, testo corretto: **letterale**.",
        beforeEdit,
        leased.token,
      );
      await assert.rejects(
        () =>
          saveMarkdownDraft(
            local.job.id,
            "Stale edit",
            beforeEdit,
            leased.token,
          ),
        /altra scheda/,
      );
      await assert.rejects(
        () =>
          savePdfExport(
            local.job.id,
            {
              createdAt: new Date().toISOString(),
              documentUpdatedAt: beforeEdit,
              byteLength: 100,
              timingSummary: null,
            },
            leased.token,
          ),
        /modificata/,
      );
    } finally {
      await releaseLease(local.job.id, leased.token);
    }
    const edited = (await listJobs()).find((j) => j.job.id === local.job.id)!;
    assert.equal(
      edited.processing!.markdownDraft,
      "Ehm, testo corretto: **letterale**.",
    );
    assert.notEqual(edited.processing!.document!.updatedAt, beforeEdit);
  } finally {
    await removeJob(local.job.id);
  }
});

test("Mode changes are lease-protected, survive checkpoints, default old lessons to summary and cannot alter an already started job", async (t) => {
  t.mock.method(console, "info", () => {});
  const file = wav(1),
    local = initial(file);
  delete local.outputMode;
  await saveJob(local);
  try {
    const ready = await prepareAudio(
      file,
      local,
      new AbortController().signal,
      () => {},
    );
    const legacy = importCheckpoint(exportCheckpoint(ready));
    assert.equal(legacy.outputMode ?? "summary", "summary");
    const held = await acquireStoredJob(local.job.id);
    await assert.rejects(
      () => saveOutputMode(local.job.id, "transcript"),
      /altra scheda/,
    );
    await releaseLease(local.job.id, held.token);
    const selected = await saveOutputMode(local.job.id, "transcript");
    assert.equal(selected.outputMode, "transcript");
    assert.deepEqual(selected.manifest.chunks, ready.manifest.chunks);
    assert.equal(
      importCheckpoint(exportCheckpoint(selected)).outputMode,
      "transcript",
    );
    const bad = JSON.parse(exportCheckpoint(selected));
    bad.outputMode = "invalid";
    assert.throws(() => importCheckpoint(JSON.stringify(bad)), /compatibile/);
    selected.processing = emptyProcessing();
    await saveJob(selected);
    await assert.rejects(
      () => saveOutputMode(local.job.id, "summary"),
      /già iniziata/,
    );
    assert.equal(
      (await listJobs()).find((j) => j.job.id === local.job.id)!.outputMode,
      "transcript",
    );
  } finally {
    await removeJob(local.job.id);
  }
});

test("The mode picker has accessible exclusive choices and the header shows release below the logo", () => {
  const html = renderToStaticMarkup(
    createElement(OutputModePicker, {
      value: "transcript",
      onChange: () => {},
    }),
  );
  assert(html.includes("Lezione") && html.includes("Sbobinatura"));
  assert(!html.includes("Riassunto"));
  assert.match(
    html,
    /checked=""[^>]*value="transcript"|value="transcript"[^>]*checked=""/,
  );
  assert(html.includes("<fieldset"));
  const header = renderToStaticMarkup(createElement(StudioApp));
  assert(header.indexOf("logo-navbar.webp") < header.indexOf("Ver "));
  assert(header.includes("3.1.0"));
});
