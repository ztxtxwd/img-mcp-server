import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import {
  imageToolOutputSchema,
  type ImageToolOutput,
} from "../schemas-image-output.js";
import { NETWORK_ANNOTATIONS, runTool } from "../tool-runtime.js";
import type { ImageToolSpec } from "./types.js";

interface ProviderRegistration<G extends z.ZodType, E extends z.ZodType> {
  id: string;
  generate: ImageToolSpec<G>;
  edit: ImageToolSpec<E>;
}

/** Type-erased spec used at the MCP registration boundary. */
interface AnyImageToolSpec {
  title: string;
  description: string;
  inputSchema: z.ZodType;
  progressLabel: string;
  run: (input: unknown, signal?: AbortSignal) => Promise<ImageToolOutput>;
}

function eraseInputType<TSchema extends z.ZodType>(
  spec: ImageToolSpec<TSchema>,
): AnyImageToolSpec {
  return {
    title: spec.title,
    description: spec.description,
    inputSchema: spec.inputSchema,
    progressLabel: spec.progressLabel,
    run: (input, signal) =>
      spec.run(input as z.infer<TSchema>, signal),
  };
}

function registerImageTool(
  server: McpServer,
  name: string,
  spec: AnyImageToolSpec,
): void {
  server.registerTool(
    name,
    {
      title: spec.title,
      description: spec.description,
      inputSchema: spec.inputSchema,
      outputSchema: imageToolOutputSchema,
      annotations: NETWORK_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, spec.progressLabel, () => spec.run(args, extra.signal)),
  );
}

/**
 * Register the uniform tool pair for an image provider. Names are derived from
 * the provider id so every model family is exposed at the same level:
 * generate_image_<id> and edit_image_<id>.
 */
export function registerImageProvider<G extends z.ZodType, E extends z.ZodType>(
  server: McpServer,
  provider: ProviderRegistration<G, E>,
): void {
  registerImageTool(
    server,
    `generate_image_${provider.id}`,
    eraseInputType(provider.generate),
  );
  registerImageTool(
    server,
    `edit_image_${provider.id}`,
    eraseInputType(provider.edit),
  );
}
