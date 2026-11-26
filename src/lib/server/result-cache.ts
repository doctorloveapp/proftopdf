import "server-only";
import { getRedis } from "./redis";
import { CACHE_RESULT_LUA } from "./cache-script";

interface CachedResult {
  owner: string;
  fingerprint: string;
  value: unknown;
}
function cacheKey(
  kind: "stt" | "notes",
  operationId: string,
  owner: string,
  fingerprint: string,
) {
  if (
    ![operationId, owner, fingerprint].every((value) =>
      /^[a-f0-9]{64}$/.test(value),
    )
  )
    throw new Error("Identificativo cache non valido.");
  return `proftopdf:v1:cache:${kind}:${owner}:${operationId}`;
}
// Internal only; owner and fingerprint are derived by the authenticated server.
// 500 results globally: <=56 MB payload at the v2 ceiling; default remains 48 KB.
export async function cacheResult(
  kind: "stt" | "notes",
  operationId: string,
  owner: string,
  fingerprint: string,
  value: unknown,
  jobId?: string,
  contract?: "lesson-v2",
) {
  const key = cacheKey(kind, operationId, owner, fingerprint);
  const payload = JSON.stringify({ owner, fingerprint, value });
  if (
    Buffer.byteLength(payload, "utf8") >
    (contract === "lesson-v2" && kind === "notes" ? 112_000 : 48_000)
  )
    return false;
  const cacheKeys = ["proftopdf:v1:cache:index", key];
  if (jobId) {
    if (!/^[a-f0-9-]{36}$/.test(jobId))
      throw new Error("Identificativo job non valido.");
    const index = `proftopdf:v1:cache:job:${owner}:${jobId}`;
    cacheKeys.push(index, `${index}:deleted`);
  }
  return (
    (await getRedis().eval(
      CACHE_RESULT_LUA,
      cacheKeys,
      // A per-job index permits explicit deletion without scanning Redis.
      [payload],
    )) === 1
  );
}
export async function readCachedResult<T>(
  kind: "stt" | "notes",
  operationId: string,
  owner: string,
  fingerprint: string,
): Promise<T | null> {
  const cached = await getRedis().get<CachedResult>(
    cacheKey(kind, operationId, owner, fingerprint),
  );
  return cached && cached.owner === owner && cached.fingerprint === fingerprint
    ? (cached.value as T)
    : null;
}
