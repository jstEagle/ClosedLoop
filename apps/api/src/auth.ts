import { timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { ApiHttpError } from "./errors.js";
import type { ApiServices, ControlPrincipal } from "./services.js";

function firstHeader(request: FastifyRequest, name: string): string | undefined {
  const value = request.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function secureEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function bearerToken(request: FastifyRequest): string | null {
  const header = firstHeader(request, "authorization");
  if (!header?.startsWith("Bearer ")) return null;
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

export async function requireControlPrincipal(input: {
  request: FastifyRequest;
  services: ApiServices;
  internalApiToken?: string;
  development: boolean;
}): Promise<ControlPrincipal> {
  const suppliedToken = firstHeader(input.request, "x-closedloop-internal-token");
  const tokenValid =
    input.internalApiToken !== undefined &&
    suppliedToken !== undefined &&
    secureEqual(suppliedToken, input.internalApiToken);
  if (!tokenValid && !input.development) {
    throw new ApiHttpError(401, "unauthorized", "A trusted control-plane token is required");
  }

  const subject = firstHeader(input.request, "x-closedloop-auth-subject");
  if (!subject) throw new ApiHttpError(401, "unauthorized", "An authenticated subject is required");

  const email = firstHeader(input.request, "x-closedloop-auth-email");
  const name = firstHeader(input.request, "x-closedloop-auth-name");
  return input.services.bootstrapIdentity({
    subject,
    ...(email === undefined ? {} : { email }),
    ...(name === undefined ? {} : { name }),
  });
}

export function requireOrganization(principal: ControlPrincipal, requested?: string): string {
  const organizationId = requested ?? principal.defaultOrganizationId;
  if (!principal.organizationIds.includes(organizationId)) {
    throw new ApiHttpError(403, "forbidden", "You are not a member of this organization");
  }
  return organizationId;
}
