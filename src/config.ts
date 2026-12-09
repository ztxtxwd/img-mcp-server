import os from "node:os";
import path from "node:path";

/** The default model used by the GPT Image provider. */
export const DEFAULT_GPT_IMAGE_MODEL = "gpt-image-2.6-sunburst";

/** The default model used by the Nano Banana provider. */
export const DEFAULT_NANO_BANANA_MODEL = "gemini-nano-banana-3";

/** Gemini API base URL including the API version path. */
export const DEFAULT_NANO_BANANA_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta";

/** Configuration for the GPT Image provider (OpenAI Images API). */
export interface GptImageConfig {
  /** Optional: only the GPT Image tools require it. */
  apiKey?: string;
  baseURL?: string;
  organization?: string;
  project?: string;
  /** Model used when a GPT Image tool call omits `model`. */
  model: string;
}

/** Configuration for the Nano Banana provider (Gemini generateContent API). */
export interface NanoBananaConfig {
  /** Optional: only the Nano Banana tools require it. */
  apiKey?: string;
  /** Gemini API base URL including the version path. */
  baseURL: string;
  /** Model used by the Nano Banana tools. */
  model: string;
}

export interface ServerConfig {
  gptImage: GptImageConfig;
  nanoBanana: NanoBananaConfig;
  /** Absolute fallback directory for saved images. */
  outputDir: string;
  /** Timeout for an image generation/editing request. */
  timeoutMs: number;
  /** Retries performed by every image provider. */
  maxRetries: number;
  /** Timeout for downloading an image that the API returned as a URL. */
  downloadTimeoutMs: number;
  /** Optional Chromium/Chrome executable for html_to_image. */
  chromePath?: string;
}

function readInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `${name} must be an integer between ${min} and ${max} (received: ${raw}).`,
    );
  }
  return value;
}

function readOptional(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const outputDir = path.resolve(
    readOptional(env, "IMG_OUTPUT_DIR") ??
      path.join(os.homedir(), "img-output"),
  );

  return {
    gptImage: {
      apiKey: readOptional(env, "GPT_IMAGE_API_KEY"),
      baseURL: readOptional(env, "GPT_IMAGE_BASE_URL"),
      organization: readOptional(env, "GPT_IMAGE_ORG_ID"),
      project: readOptional(env, "GPT_IMAGE_PROJECT_ID"),
      model: readOptional(env, "GPT_IMAGE_MODEL") ?? DEFAULT_GPT_IMAGE_MODEL,
    },
    nanoBanana: {
      apiKey: readOptional(env, "NANO_BANANA_API_KEY"),
      baseURL:
        readOptional(env, "NANO_BANANA_BASE_URL") ??
        DEFAULT_NANO_BANANA_BASE_URL,
      model: readOptional(env, "NANO_BANANA_MODEL") ?? DEFAULT_NANO_BANANA_MODEL,
    },
    outputDir,
    timeoutMs: readInt(env, "IMG_TIMEOUT_MS", 600_000, 1_000, 3_600_000),
    maxRetries: readInt(env, "IMG_MAX_RETRIES", 2, 0, 10),
    downloadTimeoutMs: readInt(
      env,
      "IMG_DOWNLOAD_TIMEOUT_MS",
      120_000,
      1_000,
      3_600_000,
    ),
    chromePath: readOptional(env, "IMG_CHROME_PATH"),
  };
}

const LEGACY_ENV_RENAMES: ReadonlyArray<readonly [string, string]> = [
  ["OPENAI_API_KEY", "GPT_IMAGE_API_KEY"],
  ["OPENAI_BASE_URL", "GPT_IMAGE_BASE_URL"],
  ["OPENAI_ORG_ID", "GPT_IMAGE_ORG_ID"],
  ["OPENAI_PROJECT_ID", "GPT_IMAGE_PROJECT_ID"],
  ["IMG_MODEL", "GPT_IMAGE_MODEL"],
  ["GEMINI_API_KEY", "NANO_BANANA_API_KEY"],
  ["GEMINI_BASE_URL", "NANO_BANANA_BASE_URL"],
];

/** Return warnings for environment variables from the pre-provider layout. */
export function legacyEnvWarnings(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  return LEGACY_ENV_RENAMES.filter(([oldName]) => env[oldName] !== undefined).map(
    ([oldName, newName]) =>
      `${oldName} is no longer used; rename it to ${newName}.`,
  );
}
