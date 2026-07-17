import type { JsonValue } from "@closedloop/contracts";
import { and, desc, eq, lt, or } from "drizzle-orm";
import type { Database } from "../client.js";
import { decodeTimestampCursor, encodeTimestampCursor, normalizePageLimit } from "../cursor.js";
import { auditEvents } from "../schema.js";
import type { CursorPage } from "./telemetry.js";

export interface AppendAuditEventInput {
  action: string;
  actorId: string;
  actorType: "user" | "system" | "agent" | "integration";
  metadata?: Record<string, JsonValue>;
  projectId: string;
  subjectId: string;
  subjectType: string;
  workflowRunId?: string | null;
}

export interface ListAuditEventsInput {
  cursor?: string;
  limit?: number;
  projectId: string;
}

export class AuditRepository {
  constructor(private readonly db: Database) {}

  async append(input: AppendAuditEventInput) {
    const [event] = await this.db
      .insert(auditEvents)
      .values({
        action: input.action,
        actorId: input.actorId,
        actorType: input.actorType,
        metadata: input.metadata ?? {},
        projectId: input.projectId,
        subjectId: input.subjectId,
        subjectType: input.subjectType,
        workflowRunId: input.workflowRunId ?? null,
      })
      .returning();
    if (event === undefined) {
      throw new Error("Postgres did not return the appended audit event");
    }
    return event;
  }

  async list(input: ListAuditEventsInput): Promise<CursorPage<typeof auditEvents.$inferSelect>> {
    const limit = normalizePageLimit(input.limit);
    const cursor = input.cursor === undefined ? null : decodeTimestampCursor(input.cursor);
    const rows = await this.db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.projectId, input.projectId),
          cursor === null
            ? undefined
            : or(
                lt(auditEvents.createdAt, cursor.timestamp),
                and(eq(auditEvents.createdAt, cursor.timestamp), lt(auditEvents.id, cursor.id)),
              ),
        ),
      )
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const lastItem = items.at(-1);

    return {
      items,
      nextCursor:
        rows.length > limit && lastItem !== undefined
          ? encodeTimestampCursor({ id: lastItem.id, timestamp: lastItem.createdAt })
          : null,
    };
  }
}
