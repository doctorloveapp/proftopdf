// Authorized native OpenAI text probe through authenticated routes and atomic
// quotas. Input/output remain in ignored tmp/. No Git, audio/STT, or local server.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { NextRequest } from "next/server";
import { POST as login, DELETE as logout } from "../src/app/api/session/route";
import { POST as infer } from "../src/app/api/notes/route";
import { DELETE as cleanup } from "../src/app/api/jobs/[id]/route";
import {
  SESSION_COOKIE,
  clientAddressKey,
} from "../src/lib/server/auth-crypto";
import { getRedis } from "../src/lib/server/redis";
import {
  emptyProcessing,
  LLM_ROUTING_REVISION,
  type NotesRequest,
  type NotesOutput,
  type OutlineOutput,
} from "../src/lib/shared/processing";
import { notesRequestSchema } from "../src/lib/shared/processing";
import { planNotes, groupTextSources } from "../src/lib/notes/batching";
import {
  materializeSections,
  buildOutlineUnits,
  assembleDocument,
} from "../src/lib/notes/assemble";
import { enrichLesson, lessonContext } from "../src/lib/lesson/assemble";
import {
  openAiNotesPayload,
  lunaCostMicros,
} from "../src/lib/notes/provider-payload";
import { buildNotesRequest } from "../src/lib/notes/prompt";
import { reserveTextTokens } from "../src/lib/notes/token-budget";
import type { TranscriptSegment } from "../src/lib/shared/types";
import { createHash } from "node:crypto";
import { LESSON_PROMPT } from "../src/lib/lesson/prompt";
process.loadEnvFile();
const raw = await readFile("tmp/pdfs/v3/original.txt", "utf8");
const text = raw
  .split(/\r?\n/)
  .filter(
    (line) =>
      !line.startsWith("ProfToPdf |") && !/^\s*\d+\s*\/\s*\d+\s*$/.test(line),
  )
  .join("\n")
  .replaceAll("\f", " ");
const matches = [
  ...text.matchAll(
    /\[(\d+):(\d+) - (\d+):(\d+)\]([\s\S]*?)(?=\[\d+:\d+ - \d+:\d+\]|$)/g,
  ),
];
const segments: TranscriptSegment[] = matches.map((m, i) => ({
  id: `s${i}-0`,
  chunkId: `c${i}`,
  startSeconds: +m[1] * 60 + +m[2],
  endSeconds: +m[3] * 60 + +m[4],
  text: m[5]
    .replace(/\[Da verificare:[\s\S]*?\]/g, "")
    .replace(/\s+/g, " ")
    .trim(),
  status: m[5].includes("Da verificare") ? "uncertain" : "confirmed",
}));
assert(segments.length > 10);
const jobId = crypto.randomUUID(),
  origin = process.env.APP_ORIGIN!,
  address = "198.51.100.244";
const context = {
  jobId,
  title: "L’Antico Egitto",
  subject: "Storia",
  languagePolicy: "original" as const,
  documentStyle: "lesson-v1" as const,
  lessonContext: lessonContext(segments),
};
const data = emptyProcessing();
data.notesBudgetProfile = "large";
const plan = await planNotes(segments, data, context);
const probeKey = createHash("sha256")
  .update(
    JSON.stringify({
      segments,
      prompt: LESSON_PROMPT,
      context: context.lessonContext,
    }),
  )
  .digest("hex");
let retained: Record<string, NotesOutput> = {};
try {
  const prior = JSON.parse(
    await readFile("tmp/pdfs/v3/lesson-probe-progress.json", "utf8"),
  );
  if (prior.key === probeKey) retained = prior.notes;
} catch {}
const maximumReservedUsd = plan.units.reduce((sum, unit) => {
  const input: NotesRequest = {
    ...context,
    unitId: unit.id,
    mode: "notes",
    attempt: 0,
    sources: unit.sources,
  };
  const payload = openAiNotesPayload(input),
    common = buildNotesRequest(input, "native");
  const budget = reserveTextTokens(
    common.messages,
    common.response_format,
    payload.max_output_tokens,
  );
  return (
    sum +
    lunaCostMicros(
      Math.ceil(budget.inputTokens * 1.2) + 512,
      payload.max_output_tokens,
    ) /
      1e6
  );
}, 0);
assert(
  plan.units.length <= 8 && maximumReservedUsd < 0.12,
  "Probe budget exceeds the explicit local safety bound",
);
let cookie = "",
  csrf = "",
  stage = "login",
  calls = 0,
  actualUsd = 0;
const started = performance.now();
function request(
  path: string,
  method: string,
  body?: BodyInit,
  headers: Record<string, string> = {},
) {
  return new NextRequest(`${origin}${path}`, {
    method,
    body,
    headers: {
      Origin: origin,
      Cookie: cookie,
      "x-csrf-token": csrf,
      ...headers,
    },
  });
}
async function read(response: Response) {
  const body = await response.json();
  if (!response.ok || !body.ok)
    throw Object.assign(new Error("PROBE_ROUTE_FAILED"), {
      code: body.error?.code,
      diagnostics: body.error?.diagnostics,
    });
  return body.data;
}
async function generate(input: NotesRequest) {
  const value = notesRequestSchema.parse(input);
  calls++;
  const result = await read(
    await infer(
      request("/api/notes", "POST", JSON.stringify(value), {
        "Content-Type": "application/json",
        "x-notes-routing-version": LLM_ROUTING_REVISION,
      }),
    ),
  );
  assert(
    !result.state,
    "Probe primary was rerouted; not a valid Luna comparison",
  );
  assert.equal(
    result.usage?.legs?.at(-1)?.provider ?? result.usage?.provider,
    "openai",
  );
  actualUsd += (result.usage.costMicroUsd ?? 0) / 1e6;
  return result;
}
try {
  const signed = await login(
    request(
      "/api/session",
      "POST",
      JSON.stringify({ password: process.env.APP_ACCESS_PASSWORD }),
      {
        "Content-Type": "application/json",
        "x-forwarded-for": address,
      },
    ),
  );
  csrf = (await read(signed)).csrfToken;
  cookie = `${SESSION_COOKIE}=${signed.cookies.get(SESSION_COOKIE)!.value}`;
  for (const [index, unit] of plan.units.entries()) {
    stage = `lesson-${index + 1}`;
    console.log(
      JSON.stringify({
        stage,
        units: plan.units.length,
        sources: unit.sources.length,
        maximumReservedUsd,
      }),
    );
    const sourceKey = createHash("sha256")
      .update(JSON.stringify(unit.sources))
      .digest("hex");
    data.notes[unit.id] =
      retained[sourceKey] ??
      ((await generate({
        ...context,
        mode: "notes",
        unitId: unit.id,
        sources: unit.sources,
        attempt: 0,
      })) as NotesOutput);
    retained[sourceKey] = data.notes[unit.id];
    await writeFile(
      "tmp/pdfs/v3/lesson-probe-progress.json",
      JSON.stringify({ key: probeKey, notes: retained }),
    );
  }
  const outlines = await groupTextSources(
    buildOutlineUnits(materializeSections(plan.units, data.notes)).flatMap(
      (u) => u.sources,
    ),
    context,
    "outline",
  );
  for (const unit of outlines) {
    stage = "outline";
    data.outlines[unit.id] = (await generate({
      ...context,
      mode: "outline",
      unitId: unit.id,
      sources: unit.sources,
      attempt: 0,
    })) as OutlineOutput;
  }
  const document = enrichLesson(
    assembleDocument({
      ...context,
      segments,
      units: plan.units,
      notes: data.notes,
      outlines: data.outlines,
      outlineUnits: outlines,
    }),
    plan.units,
    data.notes,
    segments,
  );
  await mkdir("tmp/pdfs/v3", { recursive: true });
  await writeFile(
    "tmp/pdfs/v3/lesson-real.json",
    JSON.stringify({ document, segments, notes: data.notes, context }, null, 2),
  );
  const report = {
    ok: true,
    evidence:
      "Real Luna/API/Redis on text extracted from the supplied transcript PDF; not a fresh mobile audio run",
    calls,
    seconds: Math.round((performance.now() - started) / 1000),
    actualUsd,
    maximumReservedUsd,
    sourceSegments: segments.length,
    sourceCount: plan.units.flatMap((u) => u.sources).length,
    sections: document.sections.length,
    tables: document.sections
      .flatMap((s) => s.blocks)
      .filter((b) => b.type === "table").length,
    additions: document.sections
      .flatMap((s) => s.blocks)
      .filter((b) => b.type === "addition").length,
    corrections: Object.values(data.notes).reduce(
      (n, o) => n + o.lesson!.corrections.length,
      0,
    ),
    questions: Object.values(data.notes).reduce(
      (n, o) => n + o.lesson!.questions.length,
      0,
    ),
  };
  await writeFile(
    "tmp/pdfs/v3/lesson-probe-report.json",
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(
    JSON.stringify({
      stage,
      calls,
      code: (error as { code?: string }).code ?? "PROBE_FAILED",
      diagnostics: (error as { diagnostics?: unknown }).diagnostics,
    }),
  );
  process.exitCode = 1;
} finally {
  if (cookie && csrf) {
    await cleanup(request(`/api/jobs/${jobId}`, "DELETE"), {
      params: Promise.resolve({ id: jobId }),
    }).catch(() => {});
    await logout(request("/api/session", "DELETE")).catch(() => {});
  }
  await getRedis()
    .del(
      `proftopdf:v1:rate:login:${clientAddressKey(address, process.env.SESSION_SECRET!)}`,
    )
    .catch(() => {});
}
