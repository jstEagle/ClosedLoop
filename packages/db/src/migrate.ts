import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDatabaseClient } from "./client.js";

export async function runMigrations(connectionString: string): Promise<void> {
  const database = createDatabaseClient(connectionString, {
    applicationName: "closedloop-migrate",
    maxConnections: 1,
  });

  try {
    await migrate(database.db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
  } finally {
    await database.close();
  }
}

if (process.argv[1] !== undefined && import.meta.url === new URL(process.argv[1], "file:").href) {
  const connectionString = process.env.DATABASE_URL;
  if (connectionString === undefined || connectionString.length === 0) {
    throw new Error("DATABASE_URL is required to run Postgres migrations");
  }
  await runMigrations(connectionString);
}
