import type { IngestionResponse, TelemetryEnvelope } from "@closedloop/contracts";
import { and, desc, eq, lt, lte, or, sql } from "drizzle-orm";
import type { Database } from "../client.js";
import { decodeTimestampCursor, encodeTimestampCursor, normalizePageLimit } from "../cursor.js";
import { events, issues } from "../schema.js";
import { RepositoryConflictError } from "./errors.js";

const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

type IssueStatus = "open" | "processing" | "resolved" | "ignored";

export interface IngestTelemetryEventInput {
  culprit?: string | null;
  envelope: TelemetryEnvelope;
  fingerprint: string;
  projectId: string;
  title: string;
}

export interface ListIssuesInput {
  cursor?: string;
  limit?: number;
  projectId: string;
  status?: IssueStatus;
}

export interface ListIssueEventsInput {
  cursor?: string;
  issueId: string;
  limit?: number;
  projectId: string;
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

function toIngestionResponse(
  issue: typeof issues.$inferSelect,
  eventId: string,
): IngestionResponse {
  return {
    eventId,
    fingerprint: issue.fingerprint,
    issueId: issue.id,
    occurrenceCount: issue.occurrenceCount,
    workflowRunId: issue.activeWorkflowRunId,
  };
}

export class TelemetryRepository {
  constructor(private readonly db: Database) {}

  async ingestEvent(input: IngestTelemetryEventInput): Promise<IngestionResponse> {
    return this.ingest(input);
  }

  async ingest(input: IngestTelemetryEventInput): Promise<IngestionResponse> {
    if (!FINGERPRINT_PATTERN.test(input.fingerprint)) {
      throw new TypeError("Telemetry fingerprint must be 64 lowercase hexadecimal characters");
    }
    if (input.title.length === 0 || input.title.length > 8_192) {
      throw new RangeError("Issue title must contain between 1 and 8192 characters");
    }

    const occurredAt = new Date(input.envelope.occurredAt);
    if (!Number.isFinite(occurredAt.valueOf())) {
      throw new TypeError("Telemetry occurredAt must be a valid timestamp");
    }

    return this.db.transaction(async (tx) => {
      // Serializes concurrent retries of the same client event without blocking unrelated events.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${input.envelope.eventId}, 0))`,
      );

      const [existing] = await tx
        .select({ eventProjectId: events.projectId, issue: issues })
        .from(events)
        .innerJoin(issues, eq(issues.id, events.issueId))
        .where(eq(events.id, input.envelope.eventId))
        .limit(1);

      if (existing !== undefined) {
        if (existing.eventProjectId !== input.projectId) {
          throw new RepositoryConflictError("The event ID is already used by another project");
        }
        return toIngestionResponse(existing.issue, input.envelope.eventId);
      }

      const [groupedIssue] = await tx
        .insert(issues)
        .values({
          culprit: input.culprit ?? null,
          fingerprint: input.fingerprint,
          firstSeenAt: occurredAt,
          lastSeenAt: occurredAt,
          level: input.envelope.level,
          projectId: input.projectId,
          title: input.title,
        })
        .onConflictDoNothing({
          target: [issues.projectId, issues.fingerprint],
        })
        .returning();

      const issue =
        groupedIssue ??
        (await updateExistingIssue(tx, {
          culprit: input.culprit ?? null,
          fingerprint: input.fingerprint,
          level: input.envelope.level,
          occurredAt,
          projectId: input.projectId,
          title: input.title,
        }));

      await tx.insert(events).values({
        environment: input.envelope.environment,
        fingerprint: input.fingerprint,
        id: input.envelope.eventId,
        issueId: issue.id,
        level: input.envelope.level,
        message: input.envelope.message ?? null,
        occurredAt,
        payload: input.envelope,
        platform: input.envelope.platform,
        projectId: input.projectId,
        release: input.envelope.release ?? null,
        schemaVersion: input.envelope.schemaVersion,
        spanId: input.envelope.spanId ?? null,
        traceId: input.envelope.traceId ?? null,
        transaction: input.envelope.transaction ?? null,
      });

      await tx
        .update(issues)
        .set({ latestEventId: input.envelope.eventId, updatedAt: sql`now()` })
        .where(and(eq(issues.id, issue.id), lte(issues.lastSeenAt, occurredAt)));

      const [finalIssue] = await tx.select().from(issues).where(eq(issues.id, issue.id)).limit(1);
      if (finalIssue === undefined) {
        throw new Error("The grouped issue disappeared during telemetry ingestion");
      }

      return toIngestionResponse(finalIssue, input.envelope.eventId);
    });
  }

  async getIssue(projectId: string, issueId: string) {
    const [issue] = await this.db
      .select()
      .from(issues)
      .where(and(eq(issues.id, issueId), eq(issues.projectId, projectId)))
      .limit(1);
    return issue ?? null;
  }

  async getIssueById(issueId: string) {
    const [issue] = await this.db.select().from(issues).where(eq(issues.id, issueId)).limit(1);
    return issue ?? null;
  }

  async listIssues(input: ListIssuesInput): Promise<CursorPage<typeof issues.$inferSelect>> {
    const limit = normalizePageLimit(input.limit);
    const cursor = input.cursor === undefined ? null : decodeTimestampCursor(input.cursor);
    const predicate = and(
      eq(issues.projectId, input.projectId),
      input.status === undefined ? undefined : eq(issues.status, input.status),
      cursor === null
        ? undefined
        : or(
            lt(issues.lastSeenAt, cursor.timestamp),
            and(eq(issues.lastSeenAt, cursor.timestamp), lt(issues.id, cursor.id)),
          ),
    );

    const rows = await this.db
      .select()
      .from(issues)
      .where(predicate)
      .orderBy(desc(issues.lastSeenAt), desc(issues.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const lastItem = items.at(-1);

    return {
      items,
      nextCursor:
        rows.length > limit && lastItem !== undefined
          ? encodeTimestampCursor({ id: lastItem.id, timestamp: lastItem.lastSeenAt })
          : null,
    };
  }

  async listEvents(input: ListIssueEventsInput): Promise<CursorPage<typeof events.$inferSelect>> {
    const limit = normalizePageLimit(input.limit);
    const cursor = input.cursor === undefined ? null : decodeTimestampCursor(input.cursor);
    const rows = await this.db
      .select()
      .from(events)
      .where(
        and(
          eq(events.projectId, input.projectId),
          eq(events.issueId, input.issueId),
          cursor === null
            ? undefined
            : or(
                lt(events.occurredAt, cursor.timestamp),
                and(eq(events.occurredAt, cursor.timestamp), lt(events.id, cursor.id)),
              ),
        ),
      )
      .orderBy(desc(events.occurredAt), desc(events.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    const lastItem = items.at(-1);

    return {
      items,
      nextCursor:
        rows.length > limit && lastItem !== undefined
          ? encodeTimestampCursor({ id: lastItem.id, timestamp: lastItem.occurredAt })
          : null,
    };
  }
}

async function updateExistingIssue(
  tx: Parameters<Parameters<Database["transaction"]>[0]>[0],
  input: {
    culprit: string | null;
    fingerprint: string;
    level: IngestTelemetryEventInput["envelope"]["level"];
    occurredAt: Date;
    projectId: string;
    title: string;
  },
): Promise<typeof issues.$inferSelect> {
  const [existingIssue] = await tx
    .select()
    .from(issues)
    .where(and(eq(issues.projectId, input.projectId), eq(issues.fingerprint, input.fingerprint)))
    .limit(1);

  if (existingIssue === undefined) {
    throw new Error("The grouped issue was not available after an insert conflict");
  }

  const isLatest = input.occurredAt >= existingIssue.lastSeenAt;
  const [updatedIssue] = await tx
    .update(issues)
    .set({
      culprit: isLatest ? input.culprit : existingIssue.culprit,
      firstSeenAt:
        input.occurredAt < existingIssue.firstSeenAt ? input.occurredAt : existingIssue.firstSeenAt,
      lastSeenAt:
        input.occurredAt > existingIssue.lastSeenAt ? input.occurredAt : existingIssue.lastSeenAt,
      level: isLatest ? input.level : existingIssue.level,
      occurrenceCount: sql`${issues.occurrenceCount} + 1`,
      status: existingIssue.status === "resolved" ? "open" : existingIssue.status,
      title: isLatest ? input.title : existingIssue.title,
      updatedAt: sql`now()`,
    })
    .where(eq(issues.id, existingIssue.id))
    .returning();

  if (updatedIssue === undefined) {
    throw new Error("Postgres did not return the updated grouped issue");
  }

  return updatedIssue;
}
