// Isolated real Redis cache probe, no inference or private lecture content.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { cacheResult, readCachedResult } from "../src/lib/server/result-cache";
import { getRedis } from "../src/lib/server/redis";
process.loadEnvFile();
const hash = () => createHash("sha256").update(randomUUID()).digest("hex");
const owner = hash(),
  operation = hash(),
  fingerprint = hash(),
  job = randomUUID();
const key = `proftopdf:v1:cache:notes:${owner}:${operation}`,
  jobKey = `proftopdf:v1:cache:job:${owner}:${job}`;
const value = { synthetic: true, data: "a".repeat(96000) };
try {
  assert.equal(
    await cacheResult("notes", operation, owner, fingerprint, value, job),
    false,
  );
  assert.equal(
    await cacheResult(
      "notes",
      operation,
      owner,
      fingerprint,
      value,
      job,
      "lesson-v2",
    ),
    true,
  );
  assert.deepEqual(
    await readCachedResult("notes", operation, owner, fingerprint),
    value,
  );
  assert.equal(await readCachedResult("notes", operation, owner, hash()), null);
  assert.equal(
    await cacheResult(
      "notes",
      operation,
      owner,
      fingerprint,
      { data: "a".repeat(112001) },
      job,
      "lesson-v2",
    ),
    false,
  );
  console.log(
    JSON.stringify({
      ok: true,
      realRedis: true,
      synthetic: true,
      defaultBoundPreserved: true,
      v2RoundTripBytes: 96000,
      wrongFingerprintRejected: true,
      oversizedRejected: true,
    }),
  );
} finally {
  await getRedis().eval(
    "redis.call('ZREM',KEYS[1],KEYS[2]); redis.call('DEL',KEYS[2],KEYS[3]); return 1",
    ["proftopdf:v1:cache:index", key, jobKey],
    [],
  );
}
