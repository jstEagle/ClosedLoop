import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export type Database = PostgresJsDatabase<typeof schema>;

export interface DatabaseClientOptions {
  applicationName?: string;
  connectTimeoutSeconds?: number;
  idleTimeoutSeconds?: number;
  maxConnections?: number;
  prepareStatements?: boolean;
}

export function createDatabaseClient(
  connectionString: string,
  options: DatabaseClientOptions = {},
) {
  if (connectionString.length === 0) {
    throw new Error("A Postgres connection string is required");
  }

  const client = postgres(connectionString, {
    connect_timeout: options.connectTimeoutSeconds ?? 10,
    connection: {
      application_name: options.applicationName ?? "closedloop",
    },
    idle_timeout: options.idleTimeoutSeconds ?? 20,
    max: options.maxConnections ?? 10,
    prepare: options.prepareStatements ?? true,
  });
  const db = drizzle(client, { schema });

  return {
    client,
    db,
    async close(): Promise<void> {
      await client.end({ timeout: 5 });
    },
  };
}

export type DatabaseClient = ReturnType<typeof createDatabaseClient>;
