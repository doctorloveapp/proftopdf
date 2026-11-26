import type { LectureDocument, LectureSection } from "@/lib/shared/types";
import { inline } from "@/lib/notes/assemble";
import { timestamp } from "@/lib/transcription/merge";

/** Single source of truth for body order AND contents. Corrections are last. */
export function lessonPresentation(
  document: LectureDocument,
): LectureSection[] {
  const body = document.sections.filter(
    (s) => !["lesson-review", "lesson-corrections"].includes(s.id),
  );
  if (document.glossary.length)
    body.push({
      id: "lesson-glossary",
      title: "Glossario",
      level: 1,
      sourceSegmentIds: [],
      blocks: document.glossary.map((term) => ({
        type: "paragraph",
        content: inline(`**${term.term}:** ${term.definition}`),
        sourceSegmentIds: term.sourceSegmentIds,
      })),
    });
  if (document.gaps.length && document.editorialVersion !== "lesson-v2")
    body.push({
      id: "lesson-gaps",
      title: "Passaggi da verificare",
      level: 1,
      sourceSegmentIds: [],
      blocks: [
        {
          type: "list",
          ordered: false,
          items: document.gaps.map((g) =>
            inline(
              `${timestamp(g.startSeconds)} - ${timestamp(g.endSeconds)}: ${g.reason}`,
            ),
          ),
          sourceSegmentIds: [],
        },
      ],
    });
  for (const id of ["lesson-review", "lesson-corrections"]) {
    const section = document.sections.find((s) => s.id === id);
    if (section) body.push(section);
  }
  return body;
}

/** Align edited contents and keep the known appendix last, without rewriting prose. */
export function normalizeLessonDraft(
  markdown: string,
  document: LectureDocument,
) {
  if (document.editorialVersion !== "lesson-v2") return markdown;
  let text = markdown;
  const appendix = document.sections.find((s) => s.id === "lesson-corrections");
  const headings = () => [...text.matchAll(/^## ([^\r\n]+)\r?$/gm)];
  if (appendix) {
    const matches = headings(),
      index = matches.findIndex((m) => m[1].trim() === appendix.title);
    if (index >= 0 && index < matches.length - 1) {
      const start = matches[index].index!,
        end = matches[index + 1].index!;
      const chunk = text.slice(start, end).trimEnd();
      text =
        text.slice(0, start) +
        text.slice(end).trimEnd() +
        "\n\n" +
        chunk +
        "\n";
    }
  }
  const matches = headings(),
    contents = matches.findIndex((m) => m[1].trim() === "Sommario");
  if (contents >= 0 && contents < matches.length - 1) {
    const at = matches[contents],
      firstBody = matches[contents + 1];
    const list = matches
      .slice(contents + 1)
      .map((m, i) => `${i + 1}. ${m[1].trim()}`)
      .join("\n");
    text =
      text.slice(0, at.index! + at[0].length) +
      "\n\n" +
      list +
      "\n\n" +
      text.slice(firstBody.index!);
  }
  return text;
}
