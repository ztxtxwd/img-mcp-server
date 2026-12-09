import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import type { ImageToolOutput } from "../schemas-image-output.js";

/** Settings shared by every image-generation provider. */
export interface ProviderRuntimeConfig {
  outputDir: string;
  timeoutMs: number;
  maxRetries: number;
  downloadTimeoutMs: number;
}

/** One tool exposed by a provider (either generate or edit). */
export interface ImageToolSpec<TSchema extends z.ZodType> {
  title: string;
  description: string;
  inputSchema: TSchema;
  progressLabel: string;
  run: (
    input: z.infer<TSchema>,
    signal?: AbortSignal,
  ) => Promise<ImageToolOutput>;
}

/**
 * An image-generation model provider. All providers are peers: each one owns
 * its credentials, endpoint, model, parameter schemas and tool descriptions,
 * and registers the same pair of tools (generate_image_<id> /
 * edit_image_<id>).
 */
export interface ImageProvider {
  /** Model identifier used in tool names and configuration. */
  id: string;
  /** Human-readable model family shown in tool titles. */
  label: string;
  /** Configured model id reported in tool outputs. */
  model: string;
  register(server: McpServer): void;
}
