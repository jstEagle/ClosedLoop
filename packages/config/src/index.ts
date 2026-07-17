import { existsSync, readFileSync } from "node:fs";
import { dirname, parse, resolve } from "node:path";
import { z } from "zod";

const environmentSchema = z.object({
  apiBaseUrl: z.string().url().or(z.literal("")),
});

export const closedLoopConfigSchema = z.object({
  product: z.object({
    name: z.string().min(1),
    supportUrl: z.string().url(),
  }),
  http: z.object({
    host: z.string().min(1),
    defaultPort: z.number().int().positive(),
    maxEnvelopeBytes: z.number().int().positive(),
    allowedOrigins: z.array(z.string().url()),
  }),
  telemetry: z.object({
    retentionDays: z.number().int().positive(),
    fingerprintVersion: z.number().int().positive(),
    sampleRate: z.number().min(0).max(1),
  }),
  workflow: z.object({
    definition: z.string().min(1),
    autoStart: z.boolean(),
    defaultAutomationMode: z.enum(["observe", "pull_request", "merge"]),
    maxAttemptsPerStep: z.number().int().positive(),
    stepTimeoutSeconds: z.number().int().positive(),
    leaseSeconds: z.number().int().positive(),
    requireHumanApprovalForMerge: z.boolean(),
    requireHumanApprovalForProduction: z.boolean(),
  }),
  agents: z.object({
    defaultProvider: z.enum(["codex", "claude", "cursor", "scripted"]),
    allowedProviders: z.array(z.enum(["codex", "claude", "cursor", "scripted"])),
    sandboxMode: z.enum(["scripted_only", "trusted_worker", "isolated_job"]),
    defaultModelByProvider: z.record(z.string(), z.string()),
    workspaceRoot: z.string().min(1),
    keepFailedWorkspaces: z.boolean(),
    maxConcurrentRuns: z.number().int().positive(),
  }),
  github: z.object({
    branchPrefix: z.string().min(1),
    openDraftPullRequests: z.boolean(),
    requiredReviewers: z.number().int().nonnegative(),
    allowDirectPush: z.boolean(),
  }),
  verification: z.object({
    pollIntervalSeconds: z.number().int().positive(),
    timeoutSeconds: z.number().int().positive(),
    requiredHealthySamples: z.number().int().positive(),
  }),
  environments: z.record(z.string(), environmentSchema),
});

export type ClosedLoopConfig = z.infer<typeof closedLoopConfigSchema>;
export type RuntimeEnvironment = keyof ClosedLoopConfig["environments"];

export function loadConfig(path = findConfigPath(process.cwd())): ClosedLoopConfig {
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  return closedLoopConfigSchema.parse(raw);
}

function findConfigPath(startDirectory: string): string {
  let current = resolve(startDirectory);
  const { root } = parse(current);

  while (true) {
    const candidate = resolve(current, "closedloop.config.json");
    if (existsSync(candidate)) return candidate;
    if (current === root) return resolve(startDirectory, "closedloop.config.json");
    current = dirname(current);
  }
}

export function runtimeEnvironmentFromArgs(
  argv: readonly string[],
  fallback: RuntimeEnvironment = "development",
): RuntimeEnvironment {
  const index = argv.indexOf("--environment");
  const value = index >= 0 ? argv[index + 1] : undefined;
  return value ?? fallback;
}

export function environmentConfig(config: ClosedLoopConfig, environment: RuntimeEnvironment) {
  const selected = config.environments[environment];
  if (!selected) throw new Error(`Unknown configured environment: ${environment}`);
  return selected;
}
