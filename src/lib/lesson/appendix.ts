import type {
  LectureDocument,
  LectureSection,
  TranscriptSegment,
} from "@/lib/shared/types";
import type { NotesOutput } from "@/lib/shared/processing";
import { inline } from "@/lib/notes/assemble";
import { timestamp } from "@/lib/transcription/merge";

/** Condense presentation by topic, never discard an important uncertainty. */
export function studentAppendix(
  document: LectureDocument,
  outputs: NotesOutput[],
  segments: TranscriptSegment[],
): LectureSection | undefined {
  const candidates: { text: string; refs: string[]; topic?: string }[] = [],
    seen = new Set<string>();
  const add = (text: string, ids: string[], topic?: string) => {
    const refs = [...new Set(ids.map((id) => id.replace(/p\d+$/, "")))];
    const key =
      text.normalize("NFC").replace(/\s+/g, " ").trim() +
      JSON.stringify(refs.slice().sort());
    if (!seen.has(key)) {
      candidates.push({ text, refs, topic });
      seen.add(key);
    }
  };
  for (const output of outputs) {
    const extra = output.lesson;
    for (const c of extra?.corrections ?? [])
      if (c.importance === "substantive" && c.note) add(c.note, [c.sourceId]); // quotation matching is technical audit, not academic uncertainty
    for (const note of extra?.reviewNotes ?? [])
      add(note.text, note.sourceIds, note.topic);
  }
  for (const s of segments.filter((s) => s.status === "missing"))
    add(
      "Audio non trascritto: consultare la registrazione; questi contenuti non sono stati ricostruiti.",
      [s.id],
    );
  if (!candidates.length) return undefined;
  const chapters = document.sections.filter(
    (s) =>
      (s.level === 2 || (s.level === 1 && s.blocks.length > 0)) &&
      !["lesson-review", "lesson-corrections"].includes(s.id),
  );
  const groups: { title: string; parts: string[]; refs: string[] }[] = [];
  const location = (ids: string[]) => {
    const spans: { start: number; end: number }[] = [];
    for (const s of segments
      .filter((s) => ids.includes(s.id))
      .sort((a, b) => a.startSeconds - b.startSeconds)) {
      const last = spans.at(-1);
      if (last && s.startSeconds <= last.end)
        last.end = Math.max(last.end, s.endSeconds);
      else spans.push({ start: s.startSeconds, end: s.endSeconds });
    }
    return spans.length
      ? ` [${spans.length === 1 ? "segmento" : "segmenti"} ${spans.map((s) => `${timestamp(s.start)} - ${timestamp(s.end)}`).join("; ")}]`
      : "";
  };
  for (const item of candidates) {
    const ranked = chapters
      .map((chapter) => ({
        chapter,
        score: item.refs.filter((id) => chapter.sourceSegmentIds.includes(id))
          .length,
      }))
      .sort((a, b) => b.score - a.score);
    const title =
      item.topic ??
      (ranked[0]?.score ? ranked[0].chapter.title : "Registrazione");
    const part = item.text + location(item.refs);
    let group = groups.findLast(
      (g) => g.title === title && g.parts.join(" ").length + part.length < 600,
    );
    if (!group) {
      group = { title, parts: [], refs: [] };
      groups.push(group);
    }
    group.parts.push(part);
    group.refs.push(...item.refs);
  }
  return {
    id: "lesson-corrections",
    title: "Note su ricostruzioni e punti da verificare",
    level: 1,
    sourceSegmentIds: [...new Set(candidates.flatMap((c) => c.refs))],
    blocks: [
      {
        type: "list",
        ordered: false,
        items: groups.map((g) =>
          inline(`**${g.title}.** ${g.parts.join(" ")}`),
        ),
        sourceSegmentIds: [],
      },
    ],
  };
}
