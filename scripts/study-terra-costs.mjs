// Offline arithmetic only: no credentials, network, inference or model changes.
// Inputs are local evidence files, deliberately excluded from the repository.
import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";

const folder = process.argv[2] ?? "tmp/pdfs/editorial-v2";
const evidence = JSON.parse(await readFile(`${folder}/lesson-probe-report.json`, "utf8"));
const saved = JSON.parse(await readFile(`${folder}/lesson-real.json`, "utf8"));
assert.equal(evidence.ok, true);
assert.equal(evidence.calls, 3);
assert.equal(evidence.reusedDrafts, 0);
const cost = (items) => Object.values(items).reduce((sum, item) => {
  assert(Number.isFinite(item.usage?.costMicroUsd));
  return sum + item.usage.costMicroUsd / 1e6;
}, 0);
const draft = cost(saved.drafts);
const revision = cost(saved.notes);
const outline = evidence.actualUsd - draft - revision;
assert(outline > 0);
const round = (n) => Math.round(n * 1e6) / 1e6;
const allTerra = evidence.actualUsd * 10;
const revisionTerra = draft + revision * 10 + outline;
const scale = 4200 / 1998; // 70 minutes / source intervals ending at 33:18.
const report = {
  reviewedOn: "2026-11-27",
  evidence: "Offline same-token repricing; application-calculated Luna usage, not billing reconciliation or Terra inference",
  model: "gpt-6.1-terra",
  standardUsdPerMillion: {
    luna: { input: 0.1, cachedInput: 0.01, cacheWrite30m: 0.125, output: 0.5 },
    terra: { input: 1, cachedInput: 0.05, cacheWrite30m: 1.25, output: 5 },
  },
  measuredWorkload: { seconds: 1998, calls: evidence.calls, llmSeconds: evidence.seconds },
  lunaApplicationCalculatedUsd: { draft, revision, outline: round(outline), total: evidence.actualUsd },
  sameTokensEstimateUsd: {
    allTerra: round(allTerra), revisionOnlyTerra: round(revisionTerra),
    allTerraWithConservativeCacheWriteAllowance: round(allTerra * 1.25),
    revisionOnlyTerraWithConservativeCacheWriteAllowance: round(revisionTerra * 1.25),
  },
  illustrative70MinutesUsd: {
    method: "Linear duration scaling, same speech density; not a forecast or hard ceiling",
    allTerra: round(allTerra * scale), revisionOnlyTerra: round(revisionTerra * scale),
    allTerraWithConservativeCacheWriteAllowance: round(allTerra * scale * 1.25),
    revisionOnlyTerraWithConservativeCacheWriteAllowance: round(revisionTerra * scale * 1.25),
  },
  warning: "Saved usage lacks input/output/cache-write breakdown. 10x is a conservative same-token factor for ordinary pricing; 25% is a deliberately broad allowance for default 30m writes across the calculated total. Model output/reasoning, cache hits, batching, retries, taxes and exchange rates can change actual cost. No paid probe performed.",
};
await mkdir("docs", { recursive: true });
await writeFile("docs/studio_costi_terra_3.1.0.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
