import type {
  LectureDocument,
  LectureSection,
  DocumentBlock,
  TranscriptSegment,
} from "@/lib/shared/types";
import type { ProcessingData, NotesOutput } from "@/lib/shared/processing";
import { inline, unitId, type TextUnit } from "@/lib/notes/assemble";
import { studentAppendix } from "./appendix";

export function lessonDraftContent(output: NotesOutput) {
  // Provider usage is accounting data, not text for the editorial reviewer.
  return JSON.stringify({
    sections: output.sections,
    glossary: output.glossary,
    lesson: output.lesson,
  });
}

export function selectLessonStyle(data: ProcessingData) {
  // Never change prompt/schema or operation identity after an inference starts.
  return (data.lessonStyle ??=
    data.notesPlan ||
    Object.keys(data.notes).length ||
    /^(notes|outline)-/.test(data.failedUnitId ?? "")
      ? "lesson-v1"
      : "lesson-v2");
}
export const editorialKey = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("it")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
export function lessonOutlineSources(sections: LectureSection[]) {
  return sections.map((section) => ({
    id: section.id,
    uncertain: false,
    text: `${section.title}\n${section.blocks
      .filter((b) => b.type === "paragraph")
      .map((b) => b.content.map((p) => p.text).join(""))
      .join(" ")}`.slice(0, 1900),
  }));
}
export function editorialOutlineUnits(sections: LectureSection[]) {
  const sources = lessonOutlineSources(sections);
  return [{ id: unitId("editorial-index", 0, sources), sources }];
}
function uniqueBlocks(blocks: DocumentBlock[]) {
  // Only remove exact textual duplicates; semantic differences remain intact.
  const seen = new Set<string>();
  return blocks.filter((block) => {
    const key = (
      block.type === "table"
        ? JSON.stringify([block.columns, block.rows])
        : block.type === "addition"
          ? block.text
          : block.type === "list"
            ? block.items.map((i) => i.map((p) => p.text).join("")).join(" ")
            : block.type === "uncertainty"
              ? block.text
              : block.content.map((p) => p.text).join("")
    )
      .normalize("NFC")
      .replace(/\s+/gu, " ")
      .trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export function enrichEditorialLesson(
  document: LectureDocument,
  units: TextUnit[],
  notes: Record<string, NotesOutput>,
  segments: TranscriptSegment[],
) {
  document.outputMode = "lesson";
  document.editorialVersion = "lesson-v2";
  const questions: { text: string; sourceSegmentIds: string[] }[] = [];
  const topics = new Map<string, string>();
  const originalIds = (ids: string[]) => [
    ...new Set(ids.map((id) => id.replace(/p\d+$/, ""))),
  ];
  for (const unit of units) {
    const output = notes[unit.id],
      extra = output.lesson;
    if (extra?.editorialVersion !== "lesson-v2")
      throw new Error(
        "Il contratto editoriale della lezione non è coerente. La sbobinatura è conservata.",
      );
    output.sections.forEach((section, index) =>
      topics.set(
        `${unit.id}-s${index}`,
        extra.sectionTopics?.[index] ?? section.title,
      ),
    );
    for (const table of extra.tables) {
      const section = document.sections.find(
        (s) => s.id === `${unit.id}-s${table.sectionIndex}`,
      )!;
      section.blocks.push({
        type: "table",
        title:
          table.title.replace(
            /^(?:approfondimento|integrazione)\s*[:–-]?\s*/i,
            "",
          ) +
          (table.provenance === "integration"
            ? " (integrazione di contesto)"
            : ""),
        columns: table.columns,
        rows: table.rows,
        sourceSegmentIds: section.sourceSegmentIds,
      });
    }
    for (const addition of extra.additions) {
      const section = document.sections.find(
        (s) => s.id === `${unit.id}-s${addition.sectionIndex}`,
      )!;
      section.blocks.push({
        type: "addition",
        title: addition.title.replace(
          /^(?:(?:approfondimento|integrazione)(?:\s*\([^)]*\))?\s*[:–-]?\s*)+/i,
          "",
        ),
        text: addition.text,
        sourceSegmentIds: section.sourceSegmentIds,
      });
    }
    for (const item of extra.questions) {
      if (
        !questions.some(
          (q) => editorialKey(q.text) === editorialKey(item.question),
        )
      )
        questions.push({
          text: item.question,
          sourceSegmentIds: originalIds(item.sourceIds),
        });
    }
  }
  const body = document.sections.filter(
    (s) => !["lesson-review", "lesson-corrections"].includes(s.id),
  );
  const result: LectureSection[] = [];
  for (let index = 0; index < body.length;) {
    const chapter = body[index++],
      children: LectureSection[] = [];
    while (index < body.length && body[index].level !== 1)
      children.push(body[index++]);
    const byTopic = new Map<string, LectureSection>();
    for (const source of children) {
      const child = {
        ...source,
        blocks: source.blocks.filter((b) => b.type !== "uncertainty"),
      };
      const key = editorialKey(topics.get(child.id) ?? child.title),
        prior = byTopic.get(key);
      if (prior) {
        prior.blocks = uniqueBlocks([...prior.blocks, ...child.blocks]);
        prior.sourceSegmentIds = [
          ...new Set([...prior.sourceSegmentIds, ...child.sourceSegmentIds]),
        ];
      } else byTopic.set(key, { ...child, blocks: uniqueBlocks(child.blocks) });
    }
    const grouped = [...byTopic.values()];
    // One topic needs one heading, not a parent plus its paraphrased title.
    if (grouped.length === 1)
      result.push({
        ...chapter,
        blocks: grouped[0].blocks,
        sourceSegmentIds: grouped[0].sourceSegmentIds,
      });
    else result.push(chapter, ...grouped);
  }
  if (questions.length)
    result.push({
      id: "lesson-review",
      title: "Domande di ripasso",
      level: 1,
      sourceSegmentIds: [
        ...new Set(questions.flatMap((q) => q.sourceSegmentIds)),
      ],
      blocks: [
        {
          type: "list",
          ordered: true,
          items: questions.map((q) => inline(q.text)),
          sourceSegmentIds: [],
        },
      ],
    });
  document.sections = result;
  const appendix = studentAppendix(
    document,
    units.map((u) => notes[u.id]),
    segments,
  );
  if (appendix) document.sections.push(appendix);
  document.gaps = document.gaps.filter(
    (g) => g.reason === "Segmento non trascritto",
  );
  return document;
}
