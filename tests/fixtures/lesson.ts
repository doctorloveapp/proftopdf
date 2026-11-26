import type { NotesRequest } from "../../src/lib/shared/processing";
export function lessonRaw(input: NotesRequest) {
  const first = input.sources[0];
  const original = first.text.includes("Zose")
    ? "Zose"
    : first.text.slice(0, 14);
  return {
    sections: [
      {
        title: "L’Antico Egitto",
        paragraphs: [
          "I complessi funerari esprimono il potere del faraone. La piramide di Gioser a Saqqara è una piramide a gradoni.",
        ],
        bullets: [],
        concepts: ["La forma delle piramidi cambia nel tempo."],
      },
    ],
    sourceSections: Object.fromEntries(input.sources.map((s) => [s.id, 0])),
    tables: [
      {
        sectionIndex: 0,
        title: "Cronologia essenziale",
        columns: ["Periodo", "Caratteristiche"],
        rows: [
          ["Antico Regno", "Piramidi monumentali"],
          ["Medio Regno", "Riunificazione politica"],
        ],
      },
    ],
    additions: [
      {
        sectionIndex: 0,
        title: "Imhotep",
        text: "Imhotep è tradizionalmente associato alla progettazione del complesso funerario di Gioser.",
      },
    ],
    corrections: [
      {
        sourceId: first.id,
        original,
        corrected: "Gioser",
        reason: "Il contesto riguarda Saqqara e la piramide a gradoni.",
        confidence: "high" as const,
      },
    ],
    questions: [
      {
        question: "Perché i complessi funerari sono anche opere politiche?",
        sourceIds: [first.id],
      },
    ],
    glossary: [
      {
        term: "Necropoli",
        definition: "Area destinata alle sepolture.",
        sourceIds: [first.id],
      },
    ],
  };
}
