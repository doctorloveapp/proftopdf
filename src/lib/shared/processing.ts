import { z } from "zod";
import type { LectureDocument, NotesUsage } from "./types";

export const PROCESSING_REVISION = "pipeline-2026-10-16-v1";
export const NOTES_SOURCE_BYTES = 1200;
export const NOTES_MAX_OUTPUT = 2400;
export const MAX_ATTEMPTS = 3;
export const NOTES_RESULT_BYTES = 44_000;
export const LESSON_RESULT_BYTES = 96_000;
export const notesResultLimit = (input: { documentStyle?: string }) =>
  input.documentStyle === "lesson-v2"
    ? LESSON_RESULT_BYTES
    : NOTES_RESULT_BYTES;
export const NOTES_BUDGET_REVISION = "source-map-math-v2";
export const STT_UNCERTAINTY_NOTICE =
  "Questo passaggio della trascrizione è segnalato come incerto: confrontalo con la registrazione originale prima di studiarlo.";
export const REPAIRABLE_NOTES_CODES = new Set([
  "NOTES_INVALID",
  "NOTES_JSON",
  "NOTES_EMPTY",
  "NOTES_CONTENT",
  "NOTES_COVERAGE",
  "NOTES_TRUNCATED",
  "NOTES_SIZE",
]);
export const idSchema = z.string().uuid();
export const sourceItemSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9:_-]{1,90}$/),
    text: z.string().min(1).max(2000),
    uncertain: z.boolean(),
  })
  .strict();
export type SourceItem = z.infer<typeof sourceItemSchema>;
export const notesRequestSchema = z
  .object({
    jobId: idSchema,
    unitId: z.string().regex(/^[a-z0-9-]{1,80}$/),
    mode: z.enum(["notes", "outline"]),
    attempt: z
      .number()
      .int()
      .min(0)
      .max(MAX_ATTEMPTS - 1),
    title: z.string().min(1).max(200),
    subject: z.string().max(200),
    languagePolicy: z.literal("original").optional(),
    documentStyle: z.enum(["lesson-v1", "lesson-v2"]).optional(),
    lessonContext: z.string().max(120000).optional(),
    editorialDraft: z.string().min(1).max(LESSON_RESULT_BYTES).optional(),
    sources: z.array(sourceItemSchema).min(1).max(30),
  })
  .strict();
export type NotesRequest = z.infer<typeof notesRequestSchema>;
export const notesOutputSchema = z
  .object({
    sections: z.array(
      z
        .object({
          title: z.string(),
          paragraphs: z.array(z.string()),
          bullets: z.array(z.string()),
          concepts: z.array(z.string()),
          sourceIds: z.array(z.string()),
        })
        .strict(),
    ),
    glossary: z.array(
      z
        .object({
          term: z.string(),
          definition: z.string(),
          sourceIds: z.array(z.string()),
        })
        .strict(),
    ),
    uncertainties: z.array(
      z
        .object({
          text: z.string(),
          sourceIds: z.array(z.string()),
        })
        .strict(),
    ),
    coveredSourceIds: z.array(z.string()),
  })
  .strict();
export type NotesOutput = z.infer<typeof notesOutputSchema> & {
  usage?: NotesUsage;
  lesson?: {
    editorialVersion?: "lesson-v2";
    sectionTopics?: string[];
    reviewNotes?: { topic: string; text: string; sourceIds: string[] }[];
    audit?: {
      unreferencedGlossary?: {
        term: string;
        definition: string;
        sourceIds: string[];
      }[];
      sourceInventory: Record<
        string,
        { recoverable: string[]; unresolved: string[] }
      >;
      conceptChecks: {
        topic: string;
        distinction: string;
        conclusion: string;
        status: "source" | "reconstruction" | "integration" | "uncertain";
      }[];
    };
    tables: {
      sectionIndex: number;
      title: string;
      columns: string[];
      rows: string[][];
      provenance?: "source" | "integration";
    }[];
    additions: { sectionIndex: number; title: string; text: string }[];
    corrections: {
      sourceId: string;
      original: string;
      corrected: string;
      reason: string;
      confidence: "high" | "low";
      quoteVerified?: boolean;
      importance?: "substantive" | "routine";
      note?: string;
    }[];
    questions: { question: string; sourceIds: string[] }[];
  };
};
export const outlineOutputSchema = z
  .object({
    chapters: z.array(
      z
        .object({
          title: z.string(),
          sectionIds: z.array(z.string()),
        })
        .strict(),
    ),
  })
  .strict();
export type OutlineOutput = z.infer<typeof outlineOutputSchema> & {
  usage?: NotesUsage;
};
// Wire/operation identity stays stable: changing routing policy must not
// duplicate previously started paid requests. Policy lives in CascadeState.
export const LLM_ROUTING_REVISION = "cascade-luna-v1";
export const LLM_POLICY_REVISION = "groq-first-15m-v2";
export type NotesRemote =
  | NotesOutput
  | OutlineOutput
  | {
      state: "reroute";
      provider: import("./types").LlmProvider;
    }
  | { state: "rebatch"; provider: "groq"; usage?: NotesUsage };
export interface ChunkTranscript {
  sha256: string;
  model: string;
  durationSeconds: number;
  status: "transcribed" | "missing";
  segments: { start: number; end: number; text: string; uncertain: boolean }[];
  timing?: {
    mode: "clip" | "clamped";
    measuredSeconds: number;
    providerSeconds: number;
    issueCount: number;
    issues: { index: number; reason: string; start: number; end: number }[];
  };
}
export interface ProcessingData {
  lessonStyle?: "lesson-v1" | "lesson-v2";
  lessonDrafts?: Record<string, NotesOutput>;
  lessonOutlinePlan?: {
    sourceDigest: string;
    profile: "large" | "groq";
    units: { id: string; sources: SourceItem[] }[];
  };
  revision: string;
  transcripts: Record<string, ChunkTranscript>;
  attempts: Record<string, number>;
  accurateChunks: number[];
  notes: Record<string, NotesOutput>;
  outlines: Record<string, OutlineOutput>;
  document?: LectureDocument;
  transcriptDocument?: LectureDocument;
  failedChunkIndex?: number;
  failedUnitId?: string;
  quotaBlockedUnitId?: string;
  notesUsage?: Record<string, NotesUsage>;
  usageHistoryComplete?: boolean;
  notesBudgetProfile?: "large" | "groq";
  routingRevision?: string;
  routingPolicy?: string;
  markdownDraft?: string;
  notesPlan?: {
    version: "bpe-v1";
    budgetRevision?: string;
    splitDepths?: Record<string, number>;
    sourceDigest: string;
    units: { id: string; sources: SourceItem[] }[];
  };
}
export function emptyProcessing(): ProcessingData {
  return {
    revision: PROCESSING_REVISION,
    transcripts: {},
    attempts: {},
    accurateChunks: [],
    notes: {},
    outlines: {},
    notesUsage: {},
    usageHistoryComplete: true,
  };
}
export const utf8Bytes = (value: string) =>
  new TextEncoder().encode(value).byteLength;
