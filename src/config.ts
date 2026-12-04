import os from "node:os";
import path from "node:path";

/** The default GPT Image model used by generate_image/edit_image. */
export const DEFAULT_MODEL = "gpt-image-2.6-sunburst";

export interface ServerConfig {
  /** Optional: only generate_image/edit_image require it. */
  apiKey?: string;
  baseURL?: string;
  organization?: string;
  project?: string;
  /** Model used when a generation tool call omits `model`. */
  defaultModel: string;
  /** Absolute fallback directory for saved images. */
  outputDir: string;
  /** Timeout for an image generation/editing request. */
  timeoutMs: number;
  /** Retries performed by the OpenAI SDK. */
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
    apiKey: readOptional(env, "OPENAI_API_KEY"),
    baseURL: readOptional(env, "OPENAI_BASE_URL"),
    organization: readOptional(env, "OPENAI_ORG_ID"),
    project: readOptional(env, "OPENAI_PROJECT_ID"),
    defaultModel: readOptional(env, "IMG_MODEL") ?? DEFAULT_MODEL,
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
