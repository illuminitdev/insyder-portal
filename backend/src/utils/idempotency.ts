import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { idempotencyRecords } from "../db/schema/index.js";
import { conflict, validationError } from "./errors.js";
import { newId } from "./ids.js";

function canonicalHash(payload: unknown): string {
  const json = JSON.stringify(payload ?? null, (_key, val) => {
    if (val && typeof val === "object" && !Array.isArray(val)) {
      return Object.keys(val as Record<string, unknown>)
        .sort()
        .reduce<Record<string, unknown>>((acc, k) => {
          acc[k] = (val as Record<string, unknown>)[k];
          return acc;
        }, {});
    }
    return val;
  });
  return createHash("sha256").update(json).digest("hex");
}

/**
 * Enforces idempotency on mutating /v1 endpoints (Shared Contract §8).
 * - Identical retries replay the saved response without re-running work or double-charging.
 * - Mismatched payloads with the same Idempotency-Key return 409 Conflict.
 */
export async function runIdempotent<T>(opts: {
  workspaceId: string;
  routeKey: string;
  idempotencyKey: string | undefined;
  payload: unknown;
  execute: () => Promise<{ statusCode: number; body: T }>;
}): Promise<{ replayed: boolean; statusCode: number; body: T }> {
  const key = opts.idempotencyKey?.trim();
  if (!key) {
    throw validationError("Idempotency-Key header is required for this operation.");
  }

  const db = getDb();
  const payloadHash = canonicalHash(opts.payload);

  const [existing] = await db
    .select()
    .from(idempotencyRecords)
    .where(
      and(
        eq(idempotencyRecords.workspaceId, opts.workspaceId),
        eq(idempotencyRecords.routeKey, opts.routeKey),
        eq(idempotencyRecords.idempotencyKey, key),
      ),
    )
    .limit(1);

  if (existing) {
    if (existing.payloadHash !== payloadHash) {
      throw conflict("Idempotency-Key was already used with a different request payload.");
    }
    return {
      replayed: true,
      statusCode: existing.statusCode,
      body: existing.responseJson as T,
    };
  }

  const res = await opts.execute();

  await db
    .insert(idempotencyRecords)
    .values({
      id: newId(),
      workspaceId: opts.workspaceId,
      routeKey: opts.routeKey,
      idempotencyKey: key,
      payloadHash,
      statusCode: res.statusCode,
      responseJson: res.body as unknown,
    })
    .onConflictDoNothing();

  return { replayed: false, ...res };
}
