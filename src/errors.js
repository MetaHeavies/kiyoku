// A request the caller can fix: shown to the user as-is, sent as HTTP 422.
export class ValidationError extends Error {
  constructor(message, details = []) { super(message); this.status = 422; this.details = details; }
}
