import OpenAI from "openai";

/** An invalid tool argument that can be reported to the caller as-is. */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

export function formatError(error: unknown): string {
  if (error instanceof ToolInputError) {
    return error.message;
  }

  if (error instanceof OpenAI.APIError) {
    const status = error.status ? `HTTP ${error.status}` : "request failed";
    const code = error.code ? `, code: ${error.code}` : "";
    const type = error.type ? `, type: ${error.type}` : "";
    const requestId = error.requestID ? ` (request id: ${error.requestID})` : "";
    return `OpenAI API error: ${status}${code}${type}. ${error.message}${requestId}`;
  }

  if (error instanceof Error) {
    if (error.name === "AbortError" || error.name === "APIUserAbortError") {
      return "The request was cancelled.";
    }
    return error.message;
  }

  return String(error);
}
