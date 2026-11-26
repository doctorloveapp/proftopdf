import type {
  LectureDocument,
  LectureSection,
  TranscriptSegment,
} from "@/lib/shared/types";
import { timestamp } from "./merge";

/** Layout only. Preserve recognized words, repetitions, language and punctuation.
 * Overlap deduplication has already happened at real audio boundaries. */
export function assembleTranscriptDocument(options: {
  jobId: string;
  title: string;
  subject: string;
  language: string;
  segments: TranscriptSegment[];
}): LectureDocument {
  const sections: LectureSection[] = [];
  for (const segment of options.segments) {
    let section = sections.at(-1);
    if (!section || section.id !== `transcript-${segment.chunkId}`) {
      section = {
        id: `transcript-${segment.chunkId}`,
        title: "",
        level: 1,
        blocks: [],
        sourceSegmentIds: [],
      };
      sections.push(section);
    }
    section.sourceSegmentIds.push(segment.id);
    if (segment.status !== "missing") {
      section.blocks.push({
        type: "paragraph",
        content: [{ text: segment.text }],
        sourceSegmentIds: [segment.id],
      });
    }
    if (segment.status !== "confirmed")
      section.blocks.push({
        type: "uncertainty",
        sourceSegmentIds: [segment.id],
        text: `${timestamp(segment.startSeconds)} - ${timestamp(segment.endSeconds)}: ${
          segment.status === "missing"
            ? "Segmento non trascritto: il testo non è stato ricostruito."
            : "Passaggio incerto: confrontare il testo con la registrazione originale."
        }`,
      });
  }
  for (const section of sections) {
    const ids = new Set(section.sourceSegmentIds);
    const included = options.segments.filter((s) => ids.has(s.id));
    section.title = `${timestamp(included[0].startSeconds)} - ${timestamp(included.at(-1)!.endSeconds)}`;
  }
  const now = new Date().toISOString();
  return {
    version: 1,
    outputMode: "transcript",
    jobId: options.jobId,
    title: options.title,
    subject: options.subject,
    language: options.language,
    createdAt: now,
    updatedAt: now,
    sections,
    glossary: [],
    complete: !options.segments.some((s) => s.status === "missing"),
    gaps: options.segments
      .filter((s) => s.status !== "confirmed")
      .map((s) => ({
        startSeconds: s.startSeconds,
        endSeconds: s.endSeconds,
        reason:
          s.status === "missing"
            ? "Segmento non trascritto"
            : "Passaggio da verificare nella registrazione originale",
      })),
  };
}

/** Plain text is also the editable transcript draft. Markdown-like speech is
 * literal content: e.g. **word**, [label](url), # and TeX are never interpreted. */
export function transcriptBody(document: LectureDocument) {
  return document.sections
    .map((section) =>
      [
        `[${section.title}]`,
        ...section.blocks.map((block) =>
          block.type === "uncertainty"
            ? `[Da verificare: ${block.text}]`
            : block.type === "paragraph" || block.type === "key-concept"
              ? block.content.map((p) => p.text).join("")
              : block.type === "table" ? [block.columns, ...block.rows].map(row => row.join(" | ")).join("\n")
              : block.type === "addition" ? block.text : block.items
                  .map((item) => item.map((p) => p.text).join(""))
                  .join("\n"),
        ),
      ].join("\n\n"),
    )
    .join("\n\n");
}
