export type CheckErrorCode = "INVALID_INPUT" | "OUT_OF_AREA" | "DATA_UNAVAILABLE";

// Errors with a stable code and a message that is safe to show to users.
export class CheckError extends Error {
  readonly code: CheckErrorCode;

  constructor(code: CheckErrorCode, message: string) {
    super(message);
    this.name = "CheckError";
    this.code = code;
  }
}
