import { lessonContract } from "./schema";
import { validateNotesOutput } from "@/lib/notes/request";
import {
  contentError,
  outputError,
  schemaDiagnostics,
} from "@/lib/notes/validation";
import {
  notesResultLimit,
  utf8Bytes,
  type NotesRequest,
  type NotesOutput,
} from "@/lib/shared/processing";

export function acceptLessonOutput(
  input: NotesRequest,
  raw: unknown,
): NotesOutput {
  const parsed = lessonContract(input).safeParse(raw);
  if (!parsed.success)
    outputError(
      "NOTES_INVALID",
      "La lezione ricevuta richiede una correzione di struttura. La sbobinatura è salvata.",
      schemaDiagnostics(parsed.error.issues),
    );
  const data = parsed.data;
  const v2 = input.documentStyle === "lesson-v2";
  const sources = input.sources;
  const sections = data.sections.map((s, index) => ({
    title: s.title,
    paragraphs: s.paragraphs,
    bullets: s.bullets,
    concepts: s.concepts,
    sourceIds: sources
      .filter((source) => data.sourceSections[source.id] === index)
      .map((source) => source.id),
  }));
  for (const [index, source] of sources.entries())
    if (!sections[data.sourceSections[source.id]])
      contentError(
        `sourceSections.${index}`,
        "NOTES_COVERAGE",
        "invalid_section_index",
      );
  for (const [index, table] of data.tables.entries()) {
    if (!sections[table.sectionIndex])
      contentError(`tables.${index}.sectionIndex`);
    if (table.rows.some((row) => row.length !== table.columns.length))
      contentError(
        `tables.${index}.rows`,
        "NOTES_CONTENT",
        "unequal_table_columns",
      );
  }
  for (const [index, addition] of data.additions.entries())
    if (!sections[addition.sectionIndex])
      contentError(`additions.${index}.sectionIndex`);
  const normalized = (s: string) =>
    s
      .normalize("NFC")
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\s+/gu, " ")
      .trim();
  const quoteWarnings: string[] = [];
  const corrections = data.corrections.map((correction) => {
    if (
      v2 &&
      "importance" in correction &&
      correction.importance === "substantive" &&
      "note" in correction &&
      !String(correction.note).trim()
    ) {
      correction.note =
        correction.corrected +
        (correction.confidence === "low"
          ? " (ricostruzione da verificare)."
          : ".");
    }
    const preferred = sources.find((s) => s.id === correction.sourceId)!;
    const match = [preferred, ...sources.filter((s) => s !== preferred)].find(
      (s) => normalized(s.text).includes(normalized(correction.original)),
    );
    if (match)
      return { ...correction, sourceId: match.id, quoteVerified: true };
    quoteWarnings.push(correction.sourceId);
    return { ...correction, quoteVerified: false, confidence: "low" as const };
  });
  // STT uncertainty is a recognition/timing diagnostic, not a verdict on every
  // sentence. V2 retains it in the raw transcript, not as generic lesson prose.
  const base = validateNotesOutput(
    v2
      ? { ...input, sources: sources.map((s) => ({ ...s, uncertain: false })) }
      : input,
    {
      sections,
      glossary: v2
        ? data.glossary.filter((term) => term.sourceIds.length > 0)
        : data.glossary,
      uncertainties: [],
      coveredSourceIds: [],
    },
  ) as NotesOutput;
  if (quoteWarnings.length && !v2)
    base.uncertainties.push({
      text: "Una citazione associata a una proposta di correzione non è stata riscontrata automaticamente nelle fonti di questa unità. Verificare la proposta sulla sbobinatura originale.",
      sourceIds: [...new Set(quoteWarnings)],
    });
  const result: NotesOutput = {
    ...base,
    lesson: {
      ...(v2
        ? {
            editorialVersion: "lesson-v2" as const,
            sectionTopics: data.sections.map((s) =>
              "topicKey" in s ? String(s.topicKey) : s.title,
            ),
            reviewNotes:
              "reviewNotes" in data
                ? (data.reviewNotes as NonNullable<
                    NotesOutput["lesson"]
                  >["reviewNotes"])
                : [],
            audit:
              "sourceInventory" in data && "conceptChecks" in data
                ? ({
                    sourceInventory: data.sourceInventory,
                    conceptChecks: data.conceptChecks,
                    unreferencedGlossary: data.glossary.filter(
                      (term) => !term.sourceIds.length,
                    ),
                  } as NonNullable<NotesOutput["lesson"]>["audit"])
                : undefined,
          }
        : {}),
      tables: data.tables,
      additions: data.additions,
      corrections,
      questions: data.questions,
    },
  };
  if (utf8Bytes(JSON.stringify(result)) > notesResultLimit(input))
    contentError("lesson", "NOTES_SIZE", "normalized_response_too_large");
  return result;
}
