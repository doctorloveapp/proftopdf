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

export function editorialRaw(input: NotesRequest) {
  const base = lessonRaw(input);
  return {
    ...base,
    sourceInventory: Object.fromEntries(
      input.sources.map((s) => [
        s.id,
        { recoverable: [s.text], unresolved: [] as string[] },
      ]),
    ),
    conceptChecks: [] as {
      topic: string;
      distinction: string;
      conclusion: string;
      status: "source" | "reconstruction" | "integration" | "uncertain";
    }[],
    sections: base.sections.map((s) => ({
      ...s,
      topicKey: "Architettura funeraria",
    })),
    tables: base.tables.map((t) => ({ ...t, provenance: "source" as const })),
    corrections: base.corrections.map((c) => ({
      ...c,
      importance: "routine" as const,
      note: "Nome riconoscibile dal contesto.",
    })),
    reviewNotes: [] as { topic: string; text: string; sourceIds: string[] }[],
  };
}
