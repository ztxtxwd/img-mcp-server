import { createReadStream } from "node:fs";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import OpenAI from "openai";
import {
  extractImageEntries,
  materializeImages,
  type ApiImageResponse,
} from "../api-images.js";
import type { GptImageConfig } from "../config.js";
import { ToolInputError } from "../errors.js";
import { normalizeImageFormat } from "../image-info.js";
import {
  MAX_MASK_BYTES,
  MAX_SOURCE_IMAGE_BYTES,
  MAX_SOURCE_IMAGES,
  validateImageFile,
} from "../local-files.js";
import { prepareOutput, type PreparedOutput } from "../output.js";
import type { ImageToolOutput } from "../schemas-image-output.js";
import {
  gptImageEditInputSchema,
  gptImageGenerateInputSchema,
  normalizeGptImageSize,
  type GptImageEditInput,
  type GptImageGenerateInput,
} from "../schemas-gpt-image.js";
import { registerImageProvider } from "./register.js";
import type { ImageProvider, ProviderRuntimeConfig } from "./types.js";

interface FinishContext extends PreparedOutput {
  model: string;
  requestedSize?: string;
  requestedQuality?: string;
  requestedBackground?: string;
  requestedFormat?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * GPT Image provider backed by the OpenAI Images API. Registered as
 * generate_image_gpt_image / edit_image_gpt_image.
 */
export class GptImageProvider implements ImageProvider {
  readonly id = "gpt_image";
  readonly label = "GPT Image";
  readonly model: string;

  private client?: OpenAI;

  constructor(
    private readonly config: GptImageConfig,
    private readonly runtime: ProviderRuntimeConfig,
  ) {
    this.model = config.model;
  }

  register(server: McpServer): void {
    registerImageProvider(server, {
      id: this.id,
      generate: {
        title: `Generate image (${this.label})`,
        description:
          "Generate one or more images with GPT Image models through the OpenAI Images API (POST /v1/images/generations), save them to local disk, and return absolute file paths plus metadata. Image bytes are never returned. The model defaults to GPT_IMAGE_MODEL (gpt-image-2.6-sunburst). Requires GPT_IMAGE_API_KEY; set GPT_IMAGE_BASE_URL for OpenAI-compatible gateways. Use generate_image_nano_banana for Google's Nano Banana model instead — its parameters differ.",
        inputSchema: gptImageGenerateInputSchema,
        progressLabel: "Generating image with GPT Image",
        run: (input, signal) => this.generate(input, signal),
      },
      edit: {
        title: `Edit image (${this.label})`,
        description:
          "Edit or extend one or more local images with GPT Image models through the OpenAI Images API (POST /v1/images/edits), optionally using a mask or markup, then save the results to local disk and return absolute file paths plus metadata. Source images must be local absolute paths (PNG, JPEG or WebP, under 50 MB each, up to 16). Requires GPT_IMAGE_API_KEY. Image bytes are never returned. Use edit_image_nano_banana for Google's Nano Banana model instead — its parameters differ.",
        inputSchema: gptImageEditInputSchema,
        progressLabel: "Editing image with GPT Image",
        run: (input, signal) => this.edit(input, signal),
      },
    });
  }

  private getClient(): OpenAI {
    if (!this.config.apiKey) {
      throw new ToolInputError(
        "GPT_IMAGE_API_KEY is required for generate_image_gpt_image and edit_image_gpt_image. All local image tools work without it.",
      );
    }
    this.client ??= new OpenAI({
      apiKey: this.config.apiKey,
      baseURL: this.config.baseURL,
      organization: this.config.organization,
      project: this.config.project,
      timeout: this.runtime.timeoutMs,
      maxRetries: this.runtime.maxRetries,
    });
    return this.client;
  }

  private async generate(
    input: GptImageGenerateInput,
    signal?: AbortSignal,
  ): Promise<ImageToolOutput> {
    const model = input.model ?? this.model;
    const size = normalizeGptImageSize(input.size);
    const output = await prepareOutput(input, this.runtime.outputDir);

    const response = await this.getClient().images.generate(
      {
        prompt: input.prompt,
        model,
        n: input.n,
        size,
        quality: input.quality,
        background: input.background,
        output_format: input.output_format,
        output_compression: input.output_compression,
        moderation: input.moderation,
        complexity: input.complexity,
        frame_count: input.frame_count,
        frame_duration_ms: input.frame_duration_ms,
        safety_identifier: input.safety_identifier,
        user: input.user,
        svg: input.svg,
      },
      { signal },
    );

    return this.finish(response as unknown as ApiImageResponse, {
      model,
      ...output,
      requestedSize: size,
      requestedQuality: input.quality,
      requestedBackground: input.background,
      requestedFormat: input.output_format,
    });
  }

  private async edit(
    input: GptImageEditInput,
    signal?: AbortSignal,
  ): Promise<ImageToolOutput> {
    const model = input.model ?? this.model;
    const size = normalizeGptImageSize(input.size);
    const output = await prepareOutput(input, this.runtime.outputDir);
    const sourcePaths = Array.isArray(input.image) ? input.image : [input.image];

    if (sourcePaths.length > MAX_SOURCE_IMAGES) {
      throw new ToolInputError(
        `image accepts at most ${MAX_SOURCE_IMAGES} files.`,
      );
    }
    if (input.mask && input.markup) {
      throw new ToolInputError("mask and markup cannot be used together.");
    }

    const validatedSources: string[] = [];
    for (const [index, source] of sourcePaths.entries()) {
      validatedSources.push(
        await validateImageFile(source, {
          label: sourcePaths.length > 1 ? `image[${index}]` : "image",
          maxBytes: MAX_SOURCE_IMAGE_BYTES,
          allowed: ["png", "jpeg", "webp"],
        }),
      );
    }

    const maskPath = input.mask
      ? await validateImageFile(input.mask, {
          label: "mask",
          maxBytes: MAX_MASK_BYTES,
          allowed: ["png"],
        })
      : undefined;

    const markupPath = input.markup
      ? await validateImageFile(input.markup, {
          label: "markup",
          maxBytes: MAX_SOURCE_IMAGE_BYTES,
          allowed: ["png"],
        })
      : undefined;

    const imageStreams = validatedSources.map((filePath) =>
      createReadStream(filePath),
    );

    const response = await this.getClient().images.edit(
      {
        image: imageStreams.length === 1 ? imageStreams[0] : imageStreams,
        mask: maskPath ? createReadStream(maskPath) : undefined,
        markup: markupPath ? createReadStream(markupPath) : undefined,
        prompt: input.prompt,
        model,
        n: input.n,
        size,
        quality: input.quality,
        background: input.background,
        input_fidelity: input.input_fidelity,
        output_format: input.output_format,
        output_compression: input.output_compression,
        complexity: input.complexity,
        frame_count: input.frame_count,
        frame_duration_ms: input.frame_duration_ms,
        safety_identifier: input.safety_identifier,
        user: input.user,
        svg: input.svg,
      },
      { signal },
    );

    return this.finish(response as unknown as ApiImageResponse, {
      model,
      ...output,
      requestedSize: size,
      requestedQuality: input.quality,
      requestedBackground: input.background,
      requestedFormat: input.output_format,
    });
  }

  private async finish(
    response: ApiImageResponse,
    context: FinishContext,
  ): Promise<ImageToolOutput> {
    const entries = extractImageEntries(response);
    if (entries.length === 0) {
      throw new Error(
        "The API response did not contain any image data (expected data[].b64_json, data[].url, or candidates[].content.parts).",
      );
    }

    const images = await materializeImages(entries, {
      outputDir: context.outputDir,
      fileName: context.fileName,
      responseOutputFormat: response.output_format,
      requestedOutputFormat: context.requestedFormat,
      downloadTimeoutMs: this.runtime.downloadTimeoutMs,
    });

    const first = images[0];
    const derivedSize =
      first?.width && first?.height
        ? `${first.width}x${first.height}`
        : undefined;
    const size = response.size ?? derivedSize ?? context.requestedSize;

    const quality =
      typeof response.quality === "string" && response.quality.trim()
        ? response.quality
        : context.requestedQuality;
    const background =
      typeof response.background === "string" && response.background.trim()
        ? response.background
        : context.requestedBackground;
    const outputFormat =
      first?.format ??
      normalizeImageFormat(response.output_format) ??
      normalizeImageFormat(context.requestedFormat);

    const created =
      typeof response.created === "number" && Number.isFinite(response.created)
        ? Math.floor(response.created)
        : Math.floor(Date.now() / 1000);

    return {
      model: context.model,
      created,
      ...(size ? { size } : {}),
      ...(quality ? { quality } : {}),
      ...(background ? { background } : {}),
      ...(outputFormat ? { output_format: outputFormat } : {}),
      images,
      ...(isRecord(response.usage) ? { usage: response.usage } : {}),
      ...(isRecord(response.svg_usage)
        ? { svg_usage: response.svg_usage }
        : {}),
    };
  }
}
