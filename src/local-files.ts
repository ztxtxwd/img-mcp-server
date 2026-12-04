import { open, stat } from "node:fs/promises";
import path from "node:path";
import { ToolInputError } from "./errors.js";
import { detectImageFormat, type ImageFormat } from "./image-info.js";

/** OpenAI accepts source images up to 50 MB each. */
export const MAX_SOURCE_IMAGE_BYTES = 50 * 1024 * 1024;
/** OpenAI accepts masks up to 4 MB. */
export const MAX_MASK_BYTES = 4 * 1024 * 1024;
export const MAX_SOURCE_IMAGES = 16;

const SOURCE_FORMATS: ImageFormat[] = ["png", "jpeg", "webp"];
const FORMAT_LABELS: Partial<Record<ImageFormat, string>> = {
  png: "PNG",
  jpeg: "JPEG",
  webp: "WebP",
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${bytes} bytes`;
}

function formatLabel(allowed: ImageFormat[]): string {
  return allowed.map((format) => FORMAT_LABELS[format] ?? format).join(", ");
}

export interface ValidateImageOptions {
  label: string;
  maxBytes: number;
  allowed: ImageFormat[];
}

/**
 * Validate a caller-supplied local image path and return its normalized
 * absolute form. Paths are required to be absolute; relative paths are
 * rejected so that a server started by an MCP client never guesses a cwd.
 */
export async function validateImageFile(
  filePath: string,
  options: ValidateImageOptions,
): Promise<string> {
  const { label, maxBytes, allowed } = options;

  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new ToolInputError(`${label} must be a non-empty absolute path.`);
  }
  if (!path.isAbsolute(filePath)) {
    throw new ToolInputError(
      `${label} must be an absolute path (received: ${filePath}).`,
    );
  }

  const absolutePath = path.resolve(filePath);
  let info;
  try {
    info = await stat(absolutePath);
  } catch {
    throw new ToolInputError(`${label} does not exist: ${absolutePath}`);
  }

  if (!info.isFile()) {
    throw new ToolInputError(`${label} is not a file: ${absolutePath}`);
  }
  if (info.size === 0) {
    throw new ToolInputError(`${label} is empty: ${absolutePath}`);
  }
  if (info.size > maxBytes) {
    throw new ToolInputError(
      `${label} is too large (${formatBytes(info.size)}); the maximum is ${formatBytes(maxBytes)}.`,
    );
  }

  const header = Buffer.alloc(4_096);
  let bytesRead = 0;
  try {
    const handle = await open(absolutePath, "r");
    try {
      ({ bytesRead } = await handle.read(header, 0, header.length, 0));
    } finally {
      await handle.close();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolInputError(`${label} cannot be read: ${message}`);
  }

  const detected = detectImageFormat(header.subarray(0, bytesRead));
  if (!detected || !allowed.includes(detected)) {
    throw new ToolInputError(
      `${label} must be a ${formatLabel(allowed)} file: ${absolutePath}`,
    );
  }

  return absolutePath;
}
