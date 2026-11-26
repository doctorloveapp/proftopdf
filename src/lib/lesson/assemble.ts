import type { LectureDocument, TranscriptSegment } from "@/lib/shared/types";
import type { NotesOutput } from "@/lib/shared/processing";
import { inline, type TextUnit } from "@/lib/notes/assemble";
import { timestamp } from "@/lib/transcription/merge";
import { enrichEditorialLesson } from "./editorial";

/** Give Luna the complete lecture context when it fits. Very long recordings
 * use distributed excerpts instead of silently losing the end of the lecture.
 * Context is not counted as a chapter's own cited source. */
export function lessonContext(segments: TranscriptSegment[]) {
  const texts = segments
    .filter((s) => s.status !== "missing")
    .map((s) => s.text);
  const full = texts.join("\n");
  if (full.length <= 120000) return full;
  const samples: string[] = [];
  for (let i = 0; i < Math.min(120, texts.length); i++) {
    const index = Math.floor((i * texts.length) / Math.min(120, texts.length));
    samples.push(texts[index].slice(0, 950));
  }
  return samples.join("\n").slice(0, 120000);
}

export function enrichLesson(
  document: LectureDocument,
  units: TextUnit[],
  notes: Record<string, NotesOutput>,
  segments: TranscriptSegment[],
) {
  if (
    units.length &&
    units.every((u) => notes[u.id]?.lesson?.editorialVersion === "lesson-v2")
  )
    return enrichEditorialLesson(document, units, notes, segments);
  document.outputMode = "lesson";
  const questions: string[] = [],
    seenQuestions = new Set<string>();
  const rows: string[][] = [];
  const seenCorrections = new Set<string>();
  for (const unit of units) {
    const output = notes[unit.id],
      extra = output.lesson;
    if (!extra)
      throw new Error(
        "La lezione salvata non contiene i contenuti didattici richiesti. La sbobinatura è disponibile.",
      );
    const sourceSegments = (ids: string[]) => [
      ...new Set(ids.map((id) => id.replace(/p\d+$/, ""))),
    ];
    for (const table of extra.tables) {
      const section = document.sections.find(
        (s) => s.id === `${unit.id}-s${table.sectionIndex}`,
      );
      if (!section) throw new Error("Sezione della tabella non disponibile.");
      section.blocks.push({
        type: "table",
        title: table.title,
        columns: table.columns,
        rows: table.rows,
        sourceSegmentIds: section.sourceSegmentIds,
      });
    }
    for (const addition of extra.additions) {
      const section = document.sections.find(
        (s) => s.id === `${unit.id}-s${addition.sectionIndex}`,
      );
      if (!section)
        throw new Error("Sezione dell’approfondimento non disponibile.");
      section.blocks.push({
        type: "addition",
        title: addition.title,
        text: addition.text,
        sourceSegmentIds: section.sourceSegmentIds,
      });
    }
    for (const correction of extra.corrections) {
      const key =
        `${correction.original}\u0000${correction.corrected}`.toLocaleLowerCase(
          "it",
        );
      if (seenCorrections.has(key)) continue;
      seenCorrections.add(key);
      const id = sourceSegments([correction.sourceId])[0],
        source = segments.find((s) => s.id === id);
      rows.push([
        correction.quoteVerified === false
          ? "Citazione non riscontrata: vedere la fonte originale"
          : correction.original,
        correction.corrected,
        `${correction.confidence === "high" ? "Ricostruzione plausibile" : "Ipotesi da verificare"}. ${correction.reason}${source ? ` (${timestamp(source.startSeconds)} - ${timestamp(source.endSeconds)})` : ""}`,
      ]);
    }
    for (const item of extra.questions) {
      const key = item.question
        .toLocaleLowerCase("it")
        .replace(/\s+/g, " ")
        .trim();
      if (!seenQuestions.has(key)) {
        questions.push(item.question);
        seenQuestions.add(key);
      }
    }
  }
  if (!questions.length)
    throw new Error(
      "Domande di ripasso non disponibili. La sbobinatura è conservata.",
    );
  document.sections.push({
    id: "lesson-review",
    level: 1,
    title: "Domande di ripasso",
    sourceSegmentIds: [],
    blocks: [
      {
        type: "list",
        ordered: true,
        items: questions.map(inline),
        sourceSegmentIds: [],
      },
    ],
  });
  if (rows.length)
    document.sections.push({
      id: "lesson-corrections",
      level: 1,
      title: "Correzioni proposte alla sbobinatura",
      sourceSegmentIds: [],
      blocks: [
        {
          type: "table",
          title:
            "Le interpretazioni seguenti non sostituiscono la registrazione originale",
          columns: [
            "Nella sbobinatura",
            "Interpretazione proposta",
            "Motivo e riferimento",
          ],
          rows,
          sourceSegmentIds: [],
        },
      ],
    });
  return document;
}
