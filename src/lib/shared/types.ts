/** All audio timestamps and durations are in seconds; sizes are decimal bytes. */
export interface AudioChunk {
  /** Zero/absent preserves legacy STT operation IDs; rebuilt audio gets a new ID. */
  generation?: number;
  /** Absent in legacy single-audio lessons. Times below are always global. */
  sourcePartIndex?: number;
  id: string;
  index: number;
  startSeconds: number;
  endSeconds: number;
  overlapSeconds: number;
  byteLength: number;
  sha256: string;
  mimeType: string;
  container: string;
  codec: string;
}

export interface AudioSourcePart {
  index: number;
  name: string;
  byteLength: number;
  durationSeconds: number;
  sha256: string;
  mimeType: string;
  lastModified: number;
  startSeconds: number;
}

export interface AudioManifest {
  /** Optional extension: IndexedDB/checkpoint v1 single-audio stays valid. */
  sources?: AudioSourcePart[];
  version: 1;
  jobId: string;
  source: {
    name: string;
    byteLength: number;
    durationSeconds: number;
    sha256: string;
    mimeType: string;
  };
  language: string;
  chunks: AudioChunk[];
}

export interface TranscriptSegment {
  id: string;
  chunkId: string;
  startSeconds: number;
  endSeconds: number;
  text: string;
  status: "confirmed" | "uncertain" | "missing";
  confidence?: number;
}

export type InlineContent = { text: string; bold?: boolean; italic?: boolean };
export type DocumentBlock =
  | {
      type: "table";
      title: string;
      columns: string[];
      rows: string[][];
      sourceSegmentIds: string[];
    }
  | {
      type: "addition";
      title: string;
      text: string;
      sourceSegmentIds: string[];
    }
  | { type: "paragraph"; content: InlineContent[]; sourceSegmentIds: string[] }
  | {
      type: "list";
      ordered: boolean;
      items: InlineContent[][];
      sourceSegmentIds: string[];
    }
  | {
      type: "key-concept";
      content: InlineContent[];
      sourceSegmentIds: string[];
    }
  | { type: "uncertainty"; text: string; sourceSegmentIds: string[] };

export interface LectureSection {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  blocks: DocumentBlock[];
  sourceSegmentIds: string[];
}

export type OutputMode = "lesson" | "summary" | "transcript";

export interface LectureDocument {
  editorialVersion?: "lesson-v2";
  /** Absent on existing documents, which remain summaries. */
  outputMode?: OutputMode;
  version: 1;
  jobId: string;
  title: string;
  subject: string;
  language: string;
  createdAt: string;
  updatedAt: string;
  sections: LectureSection[];
  glossary: { term: string; definition: string; sourceSegmentIds: string[] }[];
  gaps: { startSeconds: number; endSeconds: number; reason: string }[];
  complete: boolean;
}

export interface QuotaWindow {
  resource:
    "audio-seconds" | "tokens" | "requests" | "redis-commands" | "micro-usd";
  windowSeconds: number;
  limit: number;
  used: number;
  reserved: number;
  remaining: number;
  retryAt: string | null;
}

export interface QuotaState {
  checkedAt: string;
  available: boolean;
  provider: "groq" | "upstash" | "openai" | "openrouter";
  model: string | null;
  windows: QuotaWindow[];
  reason: "available" | "quota-exhausted" | "unavailable" | "disabled";
}

export type ProcessingStage =
  | "selected"
  | "analyzing"
  | "preparing"
  | "transcribing"
  | "waiting-quota"
  | "ready"
  | "generating-notes"
  | "generating-pdf"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed";

export interface ProcessingJob {
  version: 1;
  id: string;
  stage: ProcessingStage;
  createdAt: string;
  updatedAt: string;
  completedChunkIds: string[];
  completedNotesUnitIds: string[];
  sourceFingerprint: string;
  retryAt: string | null;
  error: AppError | null;
}

export interface AppError {
  code: string;
  message: string;
  recoverable: boolean;
  retryAt: string | null;
  diagnostics?: ErrorDiagnostics;
}
/** Schema locations/codes only. Never content, raw model errors or credentials. */
export interface NotesUsage {
  reservedTokens: number;
  confirmedTokens: number | null;
  provider?: LlmProvider;
  model?: string;
  leg?: number;
  costMicroUsd?: number | null;
  legs?: Omit<NotesUsage, "legs">[];
}
export type LlmProvider = "openai" | "openrouter" | "groq";
export interface ErrorDiagnostics {
  stage:
    | "structure"
    | "content"
    | "coverage"
    | "json"
    | "completion"
    | "size"
    | "quota"
    | "provider";
  issueCount: number;
  issues: { path: string; code: string; expected?: string }[];
  usage?: NotesUsage;
  quota?: (QuotaWindow & { required: number })[];
  coverage?: {
    sourceCount: number;
    missingSectionSourceCount: number;
    unknownReferenceCount: number;
    emptyReferenceCount: number;
  };
  transcription?: { measuredSeconds: number; providerSeconds: number };
}

export type ApiResult<T> =
  { ok: true; data: T } | { ok: false; error: AppError };
