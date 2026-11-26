import { z } from "zod";
import type { NotesRequest } from "@/lib/shared/processing";

const text = z.string().trim().min(1);
export const lessonSectionSchema = z
  .object({
    title: text,
    paragraphs: z.array(text),
    bullets: z.array(text),
    concepts: z.array(text),
  })
  .strict();
export function lessonContract(input: NotesRequest) {
  const ids = input.sources.map((s) => s.id) as [string, ...string[]];
  const ref = z.enum(ids);
  const v2 = input.documentStyle === "lesson-v2";
  const section = v2
    ? lessonSectionSchema.extend({ topicKey: text }).strict()
    : lessonSectionSchema;
  const table = z
    .object({
      sectionIndex: z.number().int().min(0),
      title: text,
      columns: z.array(text).min(2).max(4),
      rows: z.array(z.array(text).min(2).max(4)).min(1),
    })
    .strict();
  const correction = z
    .object({
      sourceId: ref,
      original: text,
      corrected: text,
      reason: text,
      confidence: z.enum(["high", "low"]),
    })
    .strict();
  const contract = {
    sections: z.array(section).min(1),
    sourceSections: z
      .object(
        Object.fromEntries(ids.map((id) => [id, z.number().int().min(0)])),
      )
      .strict(),
    tables: z
      .array(
        v2
          ? table
              .extend({ provenance: z.enum(["source", "integration"]) })
              .strict()
          : table,
      )
      .max(4),
    additions: z.array(
      z
        .object({ sectionIndex: z.number().int().min(0), title: text, text })
        .strict(),
    ),
    corrections: z.array(
      v2
        ? correction
            .extend({
              importance: z.enum(["substantive", "routine"]),
              note: z.string(),
            })
            .strict()
        : correction,
    ),
    questions: z
      .array(
        z.object({ question: text, sourceIds: z.array(ref).min(1) }).strict(),
      )
      .min(v2 ? 0 : 1),
    glossary: z.array(
      z
        .object({
          term: text,
          definition: text,
          sourceIds: z.array(ref).min(v2 ? 0 : 1),
        })
        .strict(),
    ),
  };
  return v2
    ? z
        .object({
          sourceInventory: z
            .object(
              Object.fromEntries(
                ids.map((id) => [
                  id,
                  z
                    .object({
                      recoverable: z.array(text),
                      unresolved: z.array(text),
                    })
                    .strict(),
                ]),
              ),
            )
            .strict(),
          conceptChecks: z.array(
            z
              .object({
                topic: text,
                distinction: text,
                conclusion: text,
                status: z.enum([
                  "source",
                  "reconstruction",
                  "integration",
                  "uncertain",
                ]),
              })
              .strict(),
          ),
          ...contract,
          reviewNotes: z.array(
            z
              .object({ topic: text, text, sourceIds: z.array(ref).min(1) })
              .strict(),
          ),
        })
        .strict()
    : z.object(contract).strict();
}
