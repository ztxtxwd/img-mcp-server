import { readFile } from "node:fs/promises";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { materializeImages, type ApiImage } from "../api-images.js";
import type { NanoBananaConfig } from "../config.js";
import { ToolInputError } from "../errors.js";
import {
  detectImageFormat,
  mimeTypeFor,
  normalizeImageFormat,
} from "../image-info.js";
import { validateImageFile } from "../local-files.js";
import { prepareOutput, type PreparedOutput } from "../output.js";
import type { ImageToolOutput } from "../schemas-image-output.js";
import {
  nanoBananaEditInputSchema,
  nanoBananaGenerateInputSchema,
  type NanoBananaEditInput,
  type NanoBananaGenerateInput,
} from "../schemas-nano-banana.js";
import { SERVER_NAME, SERVER_VERSION } from "../version.js";
import { registerImageProvider } from "./register.js";
import type { ImageProvider, ProviderRuntimeConfig } from "./types.js";

/** Gemini inline-data requests are capped well below the OpenAI limit. */
export const MAX_NANO_BANANA_IMAGE_BYTES = 20 * 1024 * 1024;
/** Combined raw size of all reference images in one request. */
export const MAX_NANO_BANANA_TOTAL_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_NANO_BANANA_SOURCE_IMAGES = 14;

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_ERROR_DETAIL = 500;

interface GeminiInlineData {
  mimeType?: string;
  mime_type?: string;
  data?: string;
  oss_url?: string;
}

interface GeminiFileData {
  fileUri?: string;
  file_uri?: string;
  mimeType?: string;
  mime_type?: string;
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: GeminiInlineData;
  inline_data?: GeminiInlineData;
  fileData?: GeminiFileData;
  file_data?: GeminiFileData;
  url?: string;
}

export interface GeminiCandidate {
  content?: {
    parts?: GeminiPart[];
  };
  finishReason?: string;
  finish_reason?: string;
}

export interface GeminiResponse {
  candidates?: GeminiCandidate[];
  promptFeedback?: {
    blockReason?: string;
    block_reason?: string;
  };
  prompt_feedback?: {
    blockReason?: string;
    block_reason?: string;
  };
  usageMetadata?: Record<string, unknown>;
  usage_metadata?: Record<string, unknown>;
  error?: unknown;
}

export interface ExtractedGeminiImages {
  entries: ApiImage[];
  text: string[];
  finishReasons: string[];
  blockReason?: string;
  mimeType?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

/**
 * Pull image parts and diagnostics out of a native Gemini generateContent
 * response. Both camelCase (Google) and snake_case (some relays) are accepted.
 */
export function extractGeminiImages(
  response: GeminiResponse,
): ExtractedGeminiImages {
  const entries: ApiImage[] = [];
  const text: string[] = [];
  const finishReasons: string[] = [];
  let mimeType: string | undefined;

  const blockReason =
    response.promptFeedback?.blockReason ??
    response.promptFeedback?.block_reason ??
    response.prompt_feedback?.blockReason ??
    response.prompt_feedback?.block_reason;

  for (const candidate of response.candidates ?? []) {
    const reason = candidate.finishReason ?? candidate.finish_reason;
    if (reason) finishReasons.push(reason);

    for (const part of candidate.content?.parts ?? []) {
      if (part.thought === true) continue;

      const inline = part.inlineData ?? part.inline_data;
      const file = part.fileData ?? part.file_data;
      const base64 =
        typeof inline?.data === "string" && inline.data.trim()
          ? inline.data
          : undefined;
      const url =
        part.url ?? file?.fileUri ?? file?.file_uri ?? inline?.oss_url;

      if (base64) {
        entries.push({ b64_json: base64 });
        mimeType ??= inline?.mimeType ?? inline?.mime_type;
      } else if (url) {
        entries.push({ url });
        mimeType ??= file?.mimeType ?? file?.mime_type;
      }

      if (typeof part.text === "string" && part.text.trim()) {
        text.push(part.text.trim());
      }
    }
  }

  return {
    entries,
    text,
    finishReasons,
    ...(blockReason ? { blockReason } : {}),
    ...(mimeType ? { mimeType } : {}),
  };
}

export function buildGeminiRequestUrl(
  baseURL: string,
  model: string,
  apiKey: string,
): string {
  const base = baseURL.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/\S+$/i.test(base)) {
    throw new ToolInputError(
      `NANO_BANANA_BASE_URL must be an http(s) URL including the API version path (received: ${baseURL}).`,
    );
  }
  const modelPath = model
    .trim()
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  if (!modelPath) {
    throw new ToolInputError("NANO_BANANA_MODEL must not be empty.");
  }
  return `${base}/models/${modelPath}:generateContent?key=${encodeURIComponent(apiKey)}`;
}

function describeApiError(parsed: unknown, raw: string): string {
  if (isRecord(parsed) && isRecord(parsed.error)) {
    const message =
      typeof parsed.error.message === "string"
        ? parsed.error.message.trim()
        : "";
    const status =
      typeof parsed.error.status === "string" ? parsed.error.status.trim() : "";
    const details = [status, message].filter(Boolean).join(": ");
    if (details) return details;
  }
  if (isRecord(parsed) && typeof parsed.error === "string") {
    return parsed.error.trim();
  }
  const detail = raw.trim();
  return detail ? truncate(detail, MAX_ERROR_DETAIL) : "empty response body";
}

function parseJson(raw: string): unknown {
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" ||
      error.name === "APIUserAbortError" ||
      error.name === "TimeoutError")
  );
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("The request was cancelled."));
      return;
    }

    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("The request was cancelled."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref();
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function retryDelayMs(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8_000) + Math.floor(Math.random() * 250);
}

/**
 * Nano Banana provider backed by the Gemini generateContent API. Registered as
 * generate_image_nano_banana / edit_image_nano_banana.
 */
export class NanoBananaProvider implements ImageProvider {
  readonly id = "nano_banana";
  readonly label = "Nano Banana";
  readonly model: string;

  constructor(
    private readonly config: NanoBananaConfig,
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
          "Generate images with Google's Nano Banana model through the Gemini generateContent API, then save them to local disk and return absolute file paths plus metadata. The model defaults to NANO_BANANA_MODEL (gemini-nano-banana-3). Nano Banana is strong at prompt adherence, photorealistic detail, legible in-image text, and consistent characters/styles. It takes only prompt plus optional aspect_ratio and image_size hints; it has no GPT Image options such as size, quality, background, n or output_format. Requires NANO_BANANA_API_KEY; set NANO_BANANA_BASE_URL for Gemini-compatible gateways. Image bytes are never returned.",
        inputSchema: nanoBananaGenerateInputSchema,
        progressLabel: "Generating image with Nano Banana",
        run: (input, signal) => this.generate(input, signal),
      },
      edit: {
        title: `Edit image (${this.label})`,
        description:
          "Edit, combine or extend local images with Google's Nano Banana model through the Gemini generateContent API, then save the results to local disk and return absolute file paths plus metadata. Pass one or more local absolute paths as reference images plus a prompt; the model preserves subjects and characters and can fuse multiple references. Editing is prompt-based: there is no mask, markup or GPT Image option. Supports optional aspect_ratio and image_size hints. Requires NANO_BANANA_API_KEY. Image bytes are never returned.",
        inputSchema: nanoBananaEditInputSchema,
        progressLabel: "Editing image with Nano Banana",
        run: (input, signal) => this.edit(input, signal),
      },
    });
  }

  private async generate(
    input: NanoBananaGenerateInput,
    signal?: AbortSignal,
  ): Promise<ImageToolOutput> {
    const output = await prepareOutput(input, this.runtime.outputDir);
    return this.request(this.buildRequestBody(input, []), output, signal);
  }

  private async edit(
    input: NanoBananaEditInput,
    signal?: AbortSignal,
  ): Promise<ImageToolOutput> {
    const output = await prepareOutput(input, this.runtime.outputDir);
    const sourcePaths = Array.isArray(input.image) ? input.image : [input.image];

    if (sourcePaths.length > MAX_NANO_BANANA_SOURCE_IMAGES) {
      throw new ToolInputError(
        `image accepts at most ${MAX_NANO_BANANA_SOURCE_IMAGES} files for Nano Banana.`,
      );
    }

    const imageParts: Record<string, unknown>[] = [];
    let totalBytes = 0;

    for (const [index, source] of sourcePaths.entries()) {
      const label = sourcePaths.length > 1 ? `image[${index}]` : "image";
      const validated = await validateImageFile(source, {
        label,
        maxBytes: MAX_NANO_BANANA_IMAGE_BYTES,
        allowed: ["png", "jpeg", "webp"],
      });
      const buffer = await readFile(validated);
      totalBytes += buffer.length;
      if (totalBytes > MAX_NANO_BANANA_TOTAL_IMAGE_BYTES) {
        throw new ToolInputError(
          `The combined size of the reference images exceeds ${MAX_NANO_BANANA_TOTAL_IMAGE_BYTES / (1024 * 1024)} MB; use fewer or smaller images.`,
        );
      }

      const format = detectImageFormat(buffer);
      if (!format) {
        throw new ToolInputError(
          `${label} is not a supported image file: ${validated}`,
        );
      }

      imageParts.push({
        inlineData: {
          mimeType: mimeTypeFor(format),
          data: buffer.toString("base64"),
        },
      });
    }

    return this.request(
      this.buildRequestBody(input, imageParts),
      output,
      signal,
    );
  }

  private buildRequestBody(
    input: NanoBananaGenerateInput | NanoBananaEditInput,
    imageParts: Record<string, unknown>[],
  ): Record<string, unknown> {
    const imageConfig: Record<string, string> = {};
    if (input.aspect_ratio && input.aspect_ratio !== "auto") {
      imageConfig.aspectRatio = input.aspect_ratio;
    }
    if (input.image_size) {
      imageConfig.imageSize = input.image_size;
    }

    const generationConfig: Record<string, unknown> = {
      // Image models require an image response modality; TEXT is included so
      // that gateways which return a caption alongside the image keep working.
      responseModalities: ["TEXT", "IMAGE"],
    };
    if (Object.keys(imageConfig).length > 0) {
      generationConfig.imageConfig = imageConfig;
    }

    return {
      contents: [
        {
          role: "user",
          parts: [...imageParts, { text: input.prompt }],
        },
      ],
      generationConfig,
    };
  }

  private async request(
    body: Record<string, unknown>,
    context: PreparedOutput,
    signal?: AbortSignal,
  ): Promise<ImageToolOutput> {
    if (!this.config.apiKey) {
      throw new ToolInputError(
        "NANO_BANANA_API_KEY is required for generate_image_nano_banana and edit_image_nano_banana. All local image tools work without it.",
      );
    }

    const url = buildGeminiRequestUrl(
      this.config.baseURL,
      this.model,
      this.config.apiKey,
    );
    const response = (await this.postJson(url, body, signal)) as GeminiResponse;

    if (response.error) {
      throw new Error(`Gemini API error: ${describeApiError(response, "")}`);
    }

    const extracted = extractGeminiImages(response);
    if (extracted.entries.length === 0) {
      throw new Error(this.describeEmptyResponse(extracted));
    }

    const images = await materializeImages(extracted.entries, {
      outputDir: context.outputDir,
      fileName: context.fileName,
      responseOutputFormat: extracted.mimeType,
      downloadTimeoutMs: this.runtime.downloadTimeoutMs,
    });

    const first = images[0];
    const size =
      first?.width && first?.height
        ? `${first.width}x${first.height}`
        : undefined;
    const outputFormat =
      first?.format ?? normalizeImageFormat(extracted.mimeType) ?? undefined;
    const usage = response.usageMetadata ?? response.usage_metadata;

    return {
      model: this.model,
      created: Math.floor(Date.now() / 1000),
      ...(size ? { size } : {}),
      ...(outputFormat ? { output_format: outputFormat } : {}),
      images,
      ...(isRecord(usage) ? { usage } : {}),
    };
  }

  private describeEmptyResponse(extracted: ExtractedGeminiImages): string {
    const details: string[] = [];
    if (extracted.blockReason) {
      details.push(`blockReason: ${extracted.blockReason}`);
    }
    if (extracted.finishReasons.length > 0) {
      details.push(
        `finishReason: ${[...new Set(extracted.finishReasons)].join(", ")}`,
      );
    }
    const text = extracted.text.join(" ").trim();
    if (text) {
      details.push(`model text: "${truncate(text, MAX_ERROR_DETAIL)}"`);
    }

    return `The Gemini API response did not contain image data (expected candidates[].content.parts[].inlineData)${details.length > 0 ? `. ${details.join("; ")}` : ""}.`;
  }

  private async postJson(
    url: string,
    body: Record<string, unknown>,
    callerSignal?: AbortSignal,
  ): Promise<unknown> {
    const attempts = this.runtime.maxRetries + 1;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (callerSignal?.aborted) {
        throw new Error("The request was cancelled.");
      }

      const timeoutSignal = AbortSignal.timeout(this.runtime.timeoutMs);
      const signal = callerSignal
        ? AbortSignal.any([callerSignal, timeoutSignal])
        : timeoutSignal;

      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            "user-agent": `${SERVER_NAME}/${SERVER_VERSION}`,
          },
          body: JSON.stringify(body),
          signal,
        });
      } catch (error) {
        if (callerSignal?.aborted) {
          throw new Error("The request was cancelled.");
        }
        if (attempt + 1 < attempts) {
          await sleep(retryDelayMs(attempt), callerSignal);
          continue;
        }
        const message = isAbortError(error)
          ? `The request timed out after ${this.runtime.timeoutMs} ms.`
          : error instanceof Error
            ? error.message
            : String(error);
        throw new Error(`Failed to reach the Gemini API: ${message}`);
      }

      const raw = await response.text().catch(() => "");
      const parsed = parseJson(raw);

      if (!response.ok) {
        const detail = describeApiError(parsed, raw);
        const message = `Gemini API error: HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""}: ${detail}`;
        if (RETRYABLE_STATUS.has(response.status) && attempt + 1 < attempts) {
          await sleep(retryDelayMs(attempt), callerSignal);
          continue;
        }
        throw new Error(message);
      }

      if (parsed === undefined) {
        throw new Error(
          "The Gemini API returned an empty or non-JSON response body.",
        );
      }
      return parsed;
    }

    throw new Error("The Gemini API request failed after all retry attempts.");
  }
}
