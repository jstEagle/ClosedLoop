export class RepositoryNotFoundError extends Error {
  constructor(resource: string) {
    super(`${resource} was not found`);
    this.name = "RepositoryNotFoundError";
  }
}

export class RepositoryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryConflictError";
  }
}

export class WorkflowLeaseLostError extends Error {
  constructor() {
    super("The workflow lease is missing, expired, or owned by another worker");
    this.name = "WorkflowLeaseLostError";
  }
}
