import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import { formatError } from "./errors.js";

export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

export const LOCAL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export const READONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const NETWORK_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

function startToolProgress(extra: ToolExtra, label: string): () => void {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) {
    return () => {};
  }

  const startedAt = Date.now();
  let progress = 0;
  const timer = setInterval(() => {
    progress += 1;
    const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const notification: ServerNotification = {
      method: "notifications/progress",
      params: {
        progressToken,
        progress,
        message: `${label} (${seconds}s)`,
      },
    };
    try {
      void extra.sendNotification(notification).catch(() => {});
    } catch {
      // Progress notifications are best-effort only.
    }
  }, 5_000);
  timer.unref();

  return () => clearInterval(timer);
}

function successResult(output: object): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(output, null, 2),
      },
    ],
    structuredContent: output as Record<string, unknown>,
  };
}

function errorResult(error: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: `Error: ${formatError(error)}`,
      },
    ],
    isError: true,
  };
}

export type ToolHandler = (
  extra: ToolExtra,
  label: string,
  run: () => Promise<object>,
) => Promise<CallToolResult>;

export const runTool: ToolHandler = async (extra, label, run) => {
  const stopProgress = startToolProgress(extra, label);
  try {
    return successResult(await run());
  } catch (error) {
    return errorResult(error);
  } finally {
    stopProgress();
  }
};
