import type { AgentProvider, AutomationMode } from "@closedloop/contracts";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "../client.js";
import {
  organizationMemberships,
  organizations,
  projects,
  repositoryConnections,
  users,
} from "../schema.js";
import { RepositoryNotFoundError } from "./errors.js";

export interface CreateOrganizationInput {
  name: string;
  slug: string;
}

export interface CreateProjectRecordInput {
  agentProvider: AgentProvider;
  automationMode: AutomationMode;
  environment: string;
  name: string;
  organizationId: string;
  slug: string;
}

export interface UpdateProjectPolicyInput {
  agentProvider: AgentProvider;
  automationMode: AutomationMode;
  projectId: string;
}

export interface UpsertUserInput {
  authSubject: string;
  email?: string | null;
  name?: string | null;
}

export type OrganizationRole = "owner" | "admin" | "member";

export class ProjectRepository {
  constructor(private readonly db: Database) {}

  async createOrganization(input: CreateOrganizationInput) {
    const [organization] = await this.db.insert(organizations).values(input).returning();

    if (organization === undefined) {
      throw new Error("Postgres did not return the created organization");
    }
    return organization;
  }

  async resolveUserByAuthSubject(authSubject: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.authSubject, authSubject))
      .limit(1);
    return user ?? null;
  }

  async upsertUser(input: UpsertUserInput) {
    const [user] = await this.db
      .insert(users)
      .values({
        authSubject: input.authSubject,
        email: input.email ?? null,
        name: input.name ?? null,
      })
      .onConflictDoUpdate({
        set: {
          email: input.email ?? null,
          name: input.name ?? null,
          updatedAt: sql`now()`,
        },
        target: users.authSubject,
      })
      .returning();
    if (user === undefined) {
      throw new Error("Postgres did not return the upserted user");
    }
    return user;
  }

  async addOrganizationMember(organizationId: string, userId: string, role: OrganizationRole) {
    const [membership] = await this.db
      .insert(organizationMemberships)
      .values({ organizationId, role, userId })
      .onConflictDoUpdate({
        set: { role, updatedAt: sql`now()` },
        target: [organizationMemberships.organizationId, organizationMemberships.userId],
      })
      .returning();
    if (membership === undefined) {
      throw new Error("Postgres did not return the organization membership");
    }
    return membership;
  }

  async listOrganizationsForUser(userId: string) {
    return this.db
      .select({ organization: organizations, role: organizationMemberships.role })
      .from(organizationMemberships)
      .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
      .where(eq(organizationMemberships.userId, userId))
      .orderBy(asc(organizations.name), asc(organizations.id));
  }

  async getOrganizationBySlug(slug: string) {
    const [organization] = await this.db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    return organization ?? null;
  }

  async createProject(input: CreateProjectRecordInput) {
    const [project] = await this.db.insert(projects).values(input).returning();
    if (project === undefined) {
      throw new Error("Postgres did not return the created project");
    }
    return project;
  }

  async getProject(projectId: string) {
    const [result] = await this.db
      .select({ project: projects, repository: repositoryConnections })
      .from(projects)
      .leftJoin(repositoryConnections, eq(repositoryConnections.projectId, projects.id))
      .where(eq(projects.id, projectId))
      .limit(1);
    return result ?? null;
  }

  async listProjectsForOrganization(organizationId: string) {
    return this.db
      .select({ project: projects, repository: repositoryConnections })
      .from(projects)
      .leftJoin(repositoryConnections, eq(repositoryConnections.projectId, projects.id))
      .where(eq(projects.organizationId, organizationId))
      .orderBy(asc(projects.name), asc(projects.id));
  }

  async listProjects(organizationId: string) {
    return this.listProjectsForOrganization(organizationId);
  }

  async updateProjectPolicy(input: UpdateProjectPolicyInput) {
    const [project] = await this.db
      .update(projects)
      .set({
        agentProvider: input.agentProvider,
        automationMode: input.automationMode,
        updatedAt: sql`now()`,
      })
      .where(eq(projects.id, input.projectId))
      .returning();

    if (project === undefined) {
      throw new RepositoryNotFoundError("Project");
    }
    return project;
  }

  async belongsToOrganization(projectId: string, organizationId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
      .limit(1);
    return row !== undefined;
  }
}
