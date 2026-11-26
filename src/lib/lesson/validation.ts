import { lessonContract } from "./schema";
import { validateNotesOutput } from "@/lib/notes/request";
import {
  contentError,
  outputError,
  schemaDiagnostics,
} from "@/lib/notes/validation";
import {
  NOTES_RESULT_BYTES,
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
  const sources = input.sources;
  const sections = data.sections.map((s, index) => ({
    ...s,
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
    const preferred = sources.find((s) => s.id === correction.sourceId)!;
    const match = [preferred, ...sources.filter((s) => s !== preferred)].find(
      (s) => normalized(s.text).includes(normalized(correction.original)),
    );
    if (match)
      return { ...correction, sourceId: match.id, quoteVerified: true };
    quoteWarnings.push(correction.sourceId);
    return { ...correction, quoteVerified: false, confidence: "low" as const };
  });
  const base = validateNotesOutput(input, {
    sections,
    glossary: data.glossary,
    uncertainties: [],
    coveredSourceIds: [],
  }) as NotesOutput;
  if (quoteWarnings.length)
    base.uncertainties.push({
      text: "Una citazione associata a una proposta di correzione non è stata riscontrata automaticamente nelle fonti di questa unità. Verificare la proposta sulla sbobinatura originale.",
      sourceIds: [...new Set(quoteWarnings)],
    });
  const result: NotesOutput = {
    ...base,
    lesson: {
      tables: data.tables,
      additions: data.additions,
      corrections,
      questions: data.questions,
    },
  };
  if (utf8Bytes(JSON.stringify(result)) > NOTES_RESULT_BYTES)
    contentError("lesson", "NOTES_SIZE", "normalized_response_too_large");
  return result;
}
