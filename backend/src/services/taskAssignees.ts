import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { tasks, users } from "../db/schema/index.js";

/**
 * Who each account is assigned to: the owner of its newest open task, else of its newest finished
 * one (the lead was still theirs). Cancelled tasks don't count; accounts without a task are absent.
 */
export async function taskAssignees(workspaceId: string, accountIds: string[]): Promise<Map<string, string>> {
  if (!accountIds.length) return new Map();
  const rows = await getDb()
    .selectDistinctOn([tasks.accountId], { accountId: tasks.accountId, name: users.name })
    .from(tasks)
    .innerJoin(users, eq(users.id, tasks.ownerUserId))
    .where(and(eq(tasks.workspaceId, workspaceId), inArray(tasks.accountId, accountIds), ne(tasks.status, "cancelled")))
    .orderBy(tasks.accountId, sql`${tasks.status} = 'completed'`, desc(tasks.createdAt));
  return new Map(rows.map((r) => [r.accountId, r.name]));
}
