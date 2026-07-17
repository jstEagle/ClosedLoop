import {
  type AgentProvider,
  type Issue,
  issueSchema,
  type Project,
  projectSchema,
  type WorkflowRun,
  workflowRunSchema,
} from "@closedloop/contracts";
import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleDashed,
  GitPullRequest,
  KeyRound,
  LockKeyhole,
  Play,
  ShieldCheck,
  TerminalSquare,
  Workflow,
  XCircle,
} from "lucide-react";
import { closedLoopWebConfig } from "../../closedloop.web.config";

type DashboardData = {
  projects: Project[];
  issues: Issue[];
  selectedProject: Project | null;
  selectedIssue: Issue | null;
  activeWorkflow: WorkflowRun | null;
  connected: boolean;
  error: string | null;
};

const demoProject: Project = {
  agentProvider: "scripted",
  automationMode: "pull_request",
  createdAt: new Date("2026-07-17T00:00:00.000Z").toISOString(),
  environment: "production",
  id: "11111111-1111-4111-8111-111111111111",
  name: "ClosedLoop Demo",
  organizationId: "org-demo",
  repository: {
    defaultBranch: "main",
    installationId: null,
    name: "ClosedLoop",
    owner: "jstEagle",
  },
  slug: "closedloop-demo",
  updatedAt: new Date("2026-07-17T00:00:00.000Z").toISOString(),
};

const demoIssue: Issue = {
  activeWorkflowRunId: "33333333-3333-4333-8333-333333333333",
  culprit: "captureException packages/sdk-node/src/client.ts",
  fingerprint: "f".repeat(64),
  firstSeenAt: new Date("2026-07-17T03:08:00.000Z").toISOString(),
  id: "22222222-2222-4222-8222-222222222222",
  lastSeenAt: new Date("2026-07-17T10:14:00.000Z").toISOString(),
  latestEventId: "44444444-4444-4444-8444-444444444444",
  level: "error",
  occurrenceCount: 183,
  projectId: demoProject.id,
  status: "processing",
  title: "TypeError: Cannot read properties of undefined",
};

const demoWorkflow: WorkflowRun = {
  automationMode: "pull_request",
  branch: "closedloop/22222222",
  completedAt: null,
  createdAt: new Date("2026-07-17T10:16:00.000Z").toISOString(),
  currentStep: "review",
  definition: "repair-v1",
  deploymentUrl: null,
  id: "33333333-3333-4333-8333-333333333333",
  issueId: demoIssue.id,
  projectId: demoProject.id,
  provider: "scripted",
  pullRequestNumber: 17,
  pullRequestUrl: "https://github.com/jstEagle/ClosedLoop/pull/17",
  startedAt: new Date("2026-07-17T10:16:10.000Z").toISOString(),
  status: "running",
  steps: [
    "intake",
    "diagnose",
    "reproduce",
    "implement",
    "regression_test",
    "review",
    "security_review",
    "open_pull_request",
    "await_checks",
  ].map((name, sequence) => ({
    agentRole: sequence > 0 && sequence < 7 ? "agent" : null,
    attempt: sequence < 5 ? 1 : name === "review" ? 1 : 0,
    completedAt:
      sequence < 5 ? new Date(`2026-07-17T10:${18 + sequence}:00.000Z`).toISOString() : null,
    error: null,
    id: `55555555-5555-4555-855${sequence}-${String(sequence).repeat(12)}`.slice(0, 36),
    name: name as WorkflowRun["steps"][number]["name"],
    output: sequence < 5 ? { summary: "Evidence captured and patch candidate advanced." } : null,
    runId: "33333333-3333-4333-8333-333333333333",
    sequence,
    startedAt:
      sequence <= 5 ? new Date(`2026-07-17T10:${17 + sequence}:00.000Z`).toISOString() : null,
    status: sequence < 5 ? "succeeded" : name === "review" ? "running" : "pending",
  })),
};

const loadDashboard = createServerFn({ method: "GET" }).handler(
  async (): Promise<DashboardData> => {
    if (!closedLoopWebConfig.apiBaseUrl || !process.env.INTERNAL_API_TOKEN) {
      return {
        activeWorkflow: demoWorkflow,
        connected: false,
        error: null,
        issues: [demoIssue],
        projects: [demoProject],
        selectedIssue: demoIssue,
        selectedProject: demoProject,
      };
    }

    try {
      const projects = await apiGet<{ items: Project[] }>(
        "/api/v1/projects",
        projectSchema.array(),
      );
      const selectedProject = projects.items[0] ?? null;
      const issues =
        selectedProject === null
          ? []
          : (
              await apiGet<{ items: Issue[] }>(
                `/api/v1/issues?projectId=${encodeURIComponent(selectedProject.id)}`,
                issueSchema.array(),
              )
            ).items;
      const selectedIssue = issues[0] ?? null;
      const activeWorkflow = selectedIssue?.activeWorkflowRunId
        ? await apiGet<WorkflowRun>(
            `/api/v1/workflow-runs/${selectedIssue.activeWorkflowRunId}`,
            workflowRunSchema,
          )
        : null;

      return {
        activeWorkflow,
        connected: true,
        error: null,
        issues,
        projects: projects.items,
        selectedIssue,
        selectedProject,
      };
    } catch (error) {
      return {
        activeWorkflow: demoWorkflow,
        connected: false,
        error: error instanceof Error ? error.message : "The control plane is unreachable",
        issues: [demoIssue],
        projects: [demoProject],
        selectedIssue: demoIssue,
        selectedProject: demoProject,
      };
    }
  },
);

export const Route = createFileRoute("/")({
  component: Console,
  loader: () => loadDashboard(),
});

function Console() {
  const data = Route.useLoaderData();
  const completedSteps =
    data.activeWorkflow?.steps.filter((step) => step.status === "succeeded").length ?? 0;
  const totalSteps = data.activeWorkflow?.steps.length ?? 0;

  return (
    <main className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="mark">
            <Workflow size={18} />
          </div>
          <div>
            <div className="brand-name">{closedLoopWebConfig.appName}</div>
            <div className="brand-subtitle">Maintenance plane</div>
          </div>
        </div>
        <nav aria-label="Primary">
          <a className="nav-item active" href="/">
            <Activity size={16} />
            Issues
          </a>
          <a className="nav-item" href="#workflow">
            <Bot size={16} />
            Workflows
          </a>
          <a className="nav-item" href="#settings">
            <ShieldCheck size={16} />
            Policy
          </a>
        </nav>
        <div className="sidebar-footer">
          <div className={data.connected ? "status-dot ok" : "status-dot muted"} />
          {data.connected ? "API connected" : "Demo data"}
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">Production feedback loop</p>
            <h1>{data.selectedProject?.name ?? "Create a project"}</h1>
          </div>
          <button className="primary" type="button">
            <Play size={16} />
            New repair
          </button>
        </header>

        {data.error ? <div className="notice">{data.error}</div> : null}

        <section className="metrics" aria-label="Project health summary">
          <Metric
            icon={<AlertTriangle size={18} />}
            label="Open issues"
            value={data.issues.length}
          />
          <Metric
            icon={<CircleDashed size={18} />}
            label="Active run"
            value={data.activeWorkflow?.status ?? "none"}
          />
          <Metric
            icon={<GitPullRequest size={18} />}
            label="PR"
            value={
              data.activeWorkflow?.pullRequestNumber
                ? `#${data.activeWorkflow.pullRequestNumber}`
                : "none"
            }
          />
          <Metric
            icon={<ShieldCheck size={18} />}
            label="Mode"
            value={data.selectedProject?.automationMode ?? "observe"}
          />
        </section>

        <section className="grid">
          <div className="panel">
            <PanelHeader title="Issue inbox" action="View all" />
            <div className="issue-list">
              {data.issues.map((issue) => (
                <IssueRow key={issue.id} issue={issue} />
              ))}
            </div>
          </div>

          <div className="panel detail">
            <PanelHeader title="Selected issue" action="Open trace" />
            {data.selectedIssue ? <IssueDetail issue={data.selectedIssue} /> : <EmptyState />}
          </div>
        </section>

        <section className="panel" id="workflow">
          <PanelHeader
            title="Repair workflow"
            action={`${completedSteps}/${totalSteps} complete`}
          />
          {data.activeWorkflow ? (
            <WorkflowTimeline workflow={data.activeWorkflow} />
          ) : (
            <EmptyState />
          )}
        </section>

        <section className="grid bottom" id="settings">
          <div className="panel">
            <PanelHeader title="Automation policy" action="Project scoped" />
            <Policy project={data.selectedProject} />
          </div>
          <div className="panel">
            <PanelHeader title="Integrations" action="Least privilege" />
            <Integrations project={data.selectedProject} />
          </div>
        </section>
      </section>
    </main>
  );
}

function Metric({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="metric">
      <span className="metric-icon">{icon}</span>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function PanelHeader({ title, action }: { title: string; action: string }) {
  return (
    <div className="panel-header">
      <h2>{title}</h2>
      <button className="ghost" type="button">
        {action}
        <ChevronRight size={14} />
      </button>
    </div>
  );
}

function IssueRow({ issue }: { issue: Issue }) {
  return (
    <button className="issue-row" type="button">
      <span className={`level ${issue.level}`}>{issue.level}</span>
      <span className="issue-main">
        <strong>{issue.title}</strong>
        <small>{issue.culprit ?? "No culprit frame"}</small>
      </span>
      <span className="occurrences">{issue.occurrenceCount}</span>
    </button>
  );
}

function IssueDetail({ issue }: { issue: Issue }) {
  return (
    <div className="issue-detail">
      <div className="stack-title">
        <AlertTriangle size={18} />
        <span>{issue.title}</span>
      </div>
      <dl>
        <div>
          <dt>Fingerprint</dt>
          <dd>{issue.fingerprint.slice(0, 16)}</dd>
        </div>
        <div>
          <dt>Last seen</dt>
          <dd>{formatRelative(issue.lastSeenAt)}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{issue.status}</dd>
        </div>
      </dl>
      <pre>{`at captureException (${issue.culprit ?? "unknown"})\nat groupedIssue (packages/db/src/repositories/telemetry.ts)\nat repairWorkflow (packages/workflows/src/definition.ts)`}</pre>
    </div>
  );
}

function WorkflowTimeline({ workflow }: { workflow: WorkflowRun }) {
  return (
    <ol className="timeline">
      {workflow.steps.map((step) => (
        <li className={`timeline-row ${step.status}`} key={step.id}>
          <span className="step-icon">{iconForStep(step.status)}</span>
          <span>
            <strong>{step.name.replaceAll("_", " ")}</strong>
            <small>
              {step.agentRole ?? "system"} · attempt {step.attempt}
            </small>
          </span>
          <span className="step-status">{step.status.replaceAll("_", " ")}</span>
        </li>
      ))}
    </ol>
  );
}

function Policy({ project }: { project: Project | null }) {
  const mode = project?.automationMode ?? "observe";
  return (
    <div className="policy">
      <Segment label="Observe" active={mode === "observe"} />
      <Segment label="Pull request" active={mode === "pull_request"} />
      <Segment label="Merge gated" active={mode === "merge"} />
      <p>
        Agents diagnose, patch, test, and review. Publishing and merge authority stays with the
        integration layer.
      </p>
    </div>
  );
}

function Integrations({ project }: { project: Project | null }) {
  return (
    <div className="integrations">
      <Integration
        icon={<GitPullRequest size={17} />}
        label="GitHub App"
        value={
          project?.repository
            ? `${project.repository.owner}/${project.repository.name}`
            : "Not connected"
        }
      />
      <Integration
        icon={<KeyRound size={17} />}
        label="Provider keys"
        value={providerLabel(project?.agentProvider)}
      />
      <Integration icon={<LockKeyhole size={17} />} label="Sandbox" value="scripted_only" />
    </div>
  );
}

function Integration({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="integration">
      {icon}
      <span>
        <strong>{label}</strong>
        <small>{value}</small>
      </span>
    </div>
  );
}

function Segment({ active, label }: { active: boolean; label: string }) {
  return <span className={active ? "segment active" : "segment"}>{label}</span>;
}

function EmptyState() {
  return (
    <div className="empty">
      <TerminalSquare size={22} />
      <span>No data yet</span>
    </div>
  );
}

function iconForStep(status: WorkflowRun["steps"][number]["status"]) {
  if (status === "succeeded") return <CheckCircle2 size={16} />;
  if (status === "failed" || status === "cancelled") return <XCircle size={16} />;
  if (status === "running") return <CircleDashed size={16} />;
  return <ArrowRight size={16} />;
}

function providerLabel(provider: AgentProvider | undefined): string {
  if (!provider) return "Not configured";
  return provider === "scripted" ? "Scripted provider" : provider;
}

function formatRelative(value: string): string {
  const diff = Date.now() - new Date(value).valueOf();
  const minutes = Math.max(1, Math.round(diff / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return `${hours}h ago`;
}

async function apiGet<T>(path: string, itemSchema: { parse(input: unknown): unknown }): Promise<T> {
  const response = await fetch(`${closedLoopWebConfig.apiBaseUrl}${path}`, {
    headers: {
      authorization: `Bearer ${process.env.INTERNAL_API_TOKEN}`,
      "x-closedloop-auth-email": closedLoopWebConfig.demoIdentity.email,
      "x-closedloop-auth-name": closedLoopWebConfig.demoIdentity.name,
      "x-closedloop-auth-subject": closedLoopWebConfig.demoIdentity.subject,
      "x-closedloop-internal-token": process.env.INTERNAL_API_TOKEN ?? "",
    },
  });
  if (!response.ok) throw new Error(`ClosedLoop API returned HTTP ${response.status}`);
  const payload = (await response.json()) as { items?: unknown };
  if (Array.isArray(payload.items)) itemSchema.parse(payload.items);
  else itemSchema.parse(payload);
  return payload as T;
}
