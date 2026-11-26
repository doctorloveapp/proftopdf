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
  return z
    .object({
      sections: z.array(lessonSectionSchema).min(1),
      sourceSections: z
        .object(
          Object.fromEntries(ids.map((id) => [id, z.number().int().min(0)])),
        )
        .strict(),
      tables: z
        .array(
          z
            .object({
              sectionIndex: z.number().int().min(0),
              title: text,
              columns: z.array(text).min(2).max(4),
              rows: z.array(z.array(text).min(2).max(4)).min(1),
            })
            .strict(),
        )
        .max(4),
      additions: z.array(
        z
          .object({ sectionIndex: z.number().int().min(0), title: text, text })
          .strict(),
      ),
      corrections: z.array(
        z
          .object({
            sourceId: ref,
            original: text,
            corrected: text,
            reason: text,
            confidence: z.enum(["high", "low"]),
          })
          .strict(),
      ),
      questions: z
        .array(
          z.object({ question: text, sourceIds: z.array(ref).min(1) }).strict(),
        )
        .min(1),
      glossary: z.array(
        z
          .object({
            term: text,
            definition: text,
            sourceIds: z.array(ref).min(1),
          })
          .strict(),
      ),
    })
    .strict();
}
