import type { Database } from "./client.js";
import { ProjectApiKeyRepository } from "./repositories/api-keys.js";
import { AuditRepository } from "./repositories/audit.js";
import { ConnectionRepository } from "./repositories/connections.js";
import { DeploymentRepository } from "./repositories/deployments.js";
import { ProjectRepository } from "./repositories/projects.js";
import { TelemetryRepository } from "./repositories/telemetry.js";
import { WorkflowRepository } from "./repositories/workflows.js";

export * from "./api-keys.js";
export * from "./client.js";
export * from "./cursor.js";
export * from "./repositories/api-keys.js";
export * from "./repositories/audit.js";
export * from "./repositories/connections.js";
export * from "./repositories/deployments.js";
export * from "./repositories/errors.js";
export * from "./repositories/projects.js";
export * from "./repositories/telemetry.js";
export * from "./repositories/workflows.js";
export * from "./schema.js";

export function createRepositories(db: Database) {
  return {
    audit: new AuditRepository(db),
    connections: new ConnectionRepository(db),
    deployments: new DeploymentRepository(db),
    projectApiKeys: new ProjectApiKeyRepository(db),
    projects: new ProjectRepository(db),
    telemetry: new TelemetryRepository(db),
    workflows: new WorkflowRepository(db),
  };
}
