// Export the actual production prompts for owner review. No API or credentials.
import { mkdir, writeFile } from "node:fs/promises";
import {
  LESSON_V2_PROMPT,
  LESSON_REVIEW_V2_PROMPT,
  LESSON_OUTLINE_V2_PROMPT,
  COMPACT_LESSON_V2_PROMPT,
} from "../src/lib/lesson/prompt-v2";
await mkdir("docs", { recursive: true });
const blocks = [
  "# ProfToPdf — Prompt definitivi per Luna",
  "La pipeline usa tre richieste distinte: stesura, revisione critica e indice. Fonti originali e contesto sono dati JSON separati. La revisione riceve anche la bozza, che non è trattata come fonte autorevole. Il materiale sull’Egitto non compare nei prompt generali.",
  "## 1. Stesura: recuperare senza perdere contenuti",
  LESSON_V2_PROMPT,
  "## 2. Revisione: testo di sistema completo",
  LESSON_REVIEW_V2_PROMPT + LESSON_V2_PROMPT,
  "## 3. Organizzazione dell’indice",
  LESSON_OUTLINE_V2_PROMPT,
  "## Fallback gratuito compatto",
  COMPACT_LESSON_V2_PROMPT,
  "Quando Groq richiede il rebatching, viene usato un passaggio compatto per rispettare le quote; non viene promessa la stessa qualità della doppia revisione nativa. Il messaggio operativo aggiunge le istruzioni linguistiche per materia già presenti nel progetto, la sintassi LaTeX e il richiamo al contratto nei tentativi correttivi. Schema e validazione sono definiti in src/lib/lesson/schema.ts e src/lib/lesson/validation.ts. Inventario, citazioni e audit diagnostici non vengono stampati nel PDF dello studente. Nessuna verifica web automatica è svolta dall’app.",
];
await writeFile("docs/prompt_definitivo_luna.md", blocks.join("\n\n") + "\n");
console.log(
  "Prompt esportati in docs/prompt_definitivo_luna.md (locale, senza chiamate API).",
);
