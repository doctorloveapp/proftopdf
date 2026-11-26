import type { LectureDocument, InlineContent } from "@/lib/shared/types";
import { timestamp } from "@/lib/transcription/merge";
import { documentHeading } from "@/lib/pdf/naming";
import { transcriptBody } from "@/lib/transcription/document";
import { splitMath } from "@/lib/pdf/math-spans";
import { lessonPresentation } from "@/lib/lesson/presentation";
const tableCell = (text: string) => {
  try {
    return splitMath(text)
      .map((p) =>
        "math" in p
          ? `${p.math.display ? "\\[" : "\\("}${p.math.tex}${p.math.display ? "\\]" : "\\)"}`
          : p.text.replace(/\|/g, "\\|"),
      )
      .join("")
      .replace(/[\r\n]+/g, " ");
  } catch {
    return text.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ");
  }
};
const content = (parts: InlineContent[]) =>
  parts
    .map((p) => (p.bold ? `**${p.text}**` : p.italic ? `*${p.text}*` : p.text))
    .join("");
export function documentMarkdown(document: LectureDocument) {
  if (document.outputMode === "transcript")
    return `# ${documentHeading(document)}\n\n# Sbobinatura\n\n## ${document.title}\n\n${transcriptBody(document)}\n`;
  const presentation =
    document.outputMode === "lesson"
      ? lessonPresentation(document)
      : document.sections;
  const lines = [
    `# ${documentHeading(document)}`,
    document.outputMode === "lesson"
      ? `# Lezione\n\n## ${document.title}`
      : `# ${document.title}`,
    !document.complete
      ? "> Dispensa parziale: sono presenti segmenti non trascritti."
      : "",
    document.outputMode === "lesson"
      ? document.editorialVersion === "lesson-v2"
        ? "> Lezione rielaborata dalla registrazione. Le integrazioni sono indicate; le note su ricostruzioni e dubbi sono raccolte in fondo."
        : "> Lezione rielaborata dalla sbobinatura. Le correzioni sono interpretazioni proposte; gli approfondimenti sono integrazioni generate e non verifiche su fonti esterne. La sbobinatura originale è disponibile separatamente."
      : "",
    "## Sommario",
    ...presentation
      .filter((s) => s.level === 1)
      .map((s, i) => `${i + 1}. ${s.title}`),
  ];
  const sections = presentation;
  const appendSection = (section: LectureDocument["sections"][number]) => {
    lines.push(
      `${"#".repeat(Math.min(3, section.level + 1))} ${section.title}`,
    );
    for (const block of section.blocks) {
      if (block.type === "table") {
        const cell = tableCell;
        lines.push(
          `### ${block.title}`,
          `| ${block.columns.map(cell).join(" | ")} |\n| ${block.columns.map(() => "---").join(" | ")} |\n${block.rows.map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n")}`,
        );
      } else if (block.type === "addition")
        lines.push(
          `> Integrazione: **${block.title.replace(/^(?:(?:approfondimento|integrazione)(?:\s*\([^)]*\))?\s*[:–-]?\s*)+/i, "")}**. ${block.text}`,
        );
      else if (block.type === "list")
        lines.push(
          block.items
            .map(
              (item, i) =>
                `${block.ordered ? `${i + 1}.` : "-"} ${content(item)}`,
            )
            .join("\n"),
        );
      else if (block.type === "uncertainty")
        lines.push(`> Da verificare: ${block.text}`);
      else
        lines.push(
          block.type === "key-concept"
            ? `**Concetto chiave:** ${content(block.content)}`
            : content(block.content),
        );
    }
  };
  for (const section of sections) appendSection(section);
  if (document.outputMode !== "lesson" && document.glossary.length) {
    lines.push("## Glossario");
    for (const term of document.glossary)
      lines.push(`**${term.term}:** ${term.definition}`);
  }
  if (document.outputMode !== "lesson" && document.gaps.length) {
    lines.push("## Passaggi da verificare");
    lines.push(
      ...document.gaps.map(
        (gap) =>
          `- ${timestamp(gap.startSeconds)} - ${timestamp(gap.endSeconds)}: ${gap.reason}`,
      ),
    );
  }
  return lines.filter(Boolean).join("\n\n") + "\n";
}
export interface MarkdownBlock {
  kind: "heading" | "paragraph" | "bullet" | "quote" | "table";
  text: string;
  level?: number;
  marker?: string;
  columns?: string[];
  rows?: string[][];
}
// Deliberately small, plain-text PDF subset: no arbitrary HTML/remote resources.
export function markdownBlocks(
  markdown: string,
  tables = false,
): MarkdownBlock[] {
  const result: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length)
      result.push({ kind: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  const sourceLines = markdown.replace(/\r/g, "").split("\n");
  const cells = (line: string) => {
    const value = line.trim().replace(/^\|/, "").replace(/\|$/, ""),
      result = [""];
    let parts;
    try {
      parts = splitMath(value);
    } catch {
      parts = [{ text: value }];
    }
    for (const part of parts) {
      if ("math" in part)
        result[result.length - 1] +=
          `${part.math.display ? "\\[" : "\\("}${part.math.tex}${part.math.display ? "\\]" : "\\)"}`;
      else {
        const pieces = part.text
          .split(/(?<!\\)\|/)
          .map((text) => text.replace(/\\\|/g, "|"));
        result[result.length - 1] += pieces[0];
        result.push(...pieces.slice(1));
      }
    }
    return result.map((s) => s.trim());
  };
  for (let index = 0; index < sourceLines.length; index++) {
    const line = sourceLines[index];
    if (
      tables &&
      line.trim().startsWith("|") &&
      /^\s*\|?\s*:?-{3,}:?\s*\|/.test(sourceLines[index + 1] ?? "")
    ) {
      const columns = cells(line),
        rows: string[][] = [];
      if (columns.length < 2 || columns.length > 4)
        throw new Error("PDF_TABLE_LAYOUT: invalid_columns");
      flush();
      index++;
      while (sourceLines[index + 1]?.trim().startsWith("|")) {
        const row = cells(sourceLines[++index]);
        if (row.length !== columns.length)
          throw new Error("PDF_TABLE_LAYOUT: unequal_columns");
        rows.push(row);
      }
      result.push({ kind: "table", text: "", columns, rows });
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/),
      bullet = line.match(/^\s*(?:[-*]|\d+[.)])\s+(.+)$/);
    if (!line.trim()) {
      flush();
      continue;
    }
    if (heading) {
      flush();
      result.push({
        kind: "heading",
        level: heading[1].length,
        text: heading[2],
      });
    } else if (bullet) {
      flush();
      result.push({
        kind: "bullet",
        text: bullet[1],
        marker: line.match(/^\s*(\d+[.)])\s+/)?.[1] ?? "•",
      });
    } else if (line.startsWith(">")) {
      flush();
      result.push({ kind: "quote", text: line.replace(/^>\s?/, "") });
    } else paragraph.push(line);
  }
  flush();
  return result;
}
