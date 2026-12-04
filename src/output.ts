import { randomBytes } from "node:crypto";
import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ToolInputError } from "./errors.js";
import { extensionFor, type ImageFormat } from "./image-info.js";

const IMAGE_EXTENSION = /\.(?:png|jpe?g|webp|gif|svg|avif|tiff?)$/i;

export function resolveOutputDir(
  requested: string | undefined,
  fallback: string,
): string {
  if (requested === undefined) {
    return fallback;
  }

  const value = requested.trim();
  if (!value) {
    throw new ToolInputError("output_dir must not be empty.");
  }
  if (!path.isAbsolute(value)) {
    throw new ToolInputError(
      `output_dir must be an absolute path (received: ${requested}).`,
    );
  }
  return path.resolve(value);
}

export function sanitizeFileBaseName(
  requested: string | undefined,
): string | undefined {
  if (requested === undefined) return undefined;

  const value = requested.trim();
  if (!value) {
    throw new ToolInputError("file_name must not be empty.");
  }
  if (value.includes("/") || value.includes("\\") || value.includes("\0")) {
    throw new ToolInputError(
      "file_name must be a plain file name without directory separators.",
    );
  }

  const base = value
    .replace(IMAGE_EXTENSION, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();

  if (!base || base === "." || base === "..") {
    throw new ToolInputError("file_name must contain at least one valid character.");
  }
  if (Buffer.byteLength(base, "utf8") > 180) {
    throw new ToolInputError("file_name is too long (maximum 180 bytes).");
  }

  return base;
}

export function createFileBaseName(): string {
  const timestamp = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, "")
    .replace("T", "-");
  const suffix = randomBytes(3).toString("hex");
  return `img-${timestamp}-${suffix}`;
}

export interface PreparedOutput {
  outputDir: string;
  fileName?: string;
}

/** Validate output settings and create the destination directory up front. */
export async function prepareOutput(
  input: { output_dir?: string; file_name?: string },
  fallbackDir: string,
): Promise<PreparedOutput> {
  const outputDir = resolveOutputDir(input.output_dir, fallbackDir);
  const fileName = sanitizeFileBaseName(input.file_name);
  await ensureOutputDirectory(outputDir);
  return { outputDir, fileName };
}

export async function ensureOutputDirectory(outputDir: string): Promise<void> {
  try {
    await mkdir(outputDir, { recursive: true });
    const info = await stat(outputDir);
    if (!info.isDirectory()) {
      throw new ToolInputError(`output_dir is not a directory: ${outputDir}`);
    }
  } catch (error) {
    if (error instanceof ToolInputError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolInputError(
      `Unable to create output_dir "${outputDir}": ${message}`,
    );
  }
}

export interface SavedImageFile {
  path: string;
  fileName: string;
}

/**
 * Write an image without overwriting an existing file. If the desired name is
 * taken, a numeric suffix is appended.
 */
export async function writeImageFile(
  outputDir: string,
  baseName: string,
  format: ImageFormat,
  data: Buffer,
): Promise<SavedImageFile> {
  await ensureOutputDirectory(outputDir);
  const extension = extensionFor(format);
  const fullPath = path.join(outputDir, `${baseName}.${extension}`);

  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    const fileName =
      attempt === 0
        ? `${baseName}.${extension}`
        : `${baseName}-${attempt}.${extension}`;
    const candidate = path.join(outputDir, fileName);

    try {
      await writeFile(candidate, data, { flag: "wx" });
      return { path: candidate, fileName };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
      const message = error instanceof Error ? error.message : String(error);
      throw new ToolInputError(
        `Unable to write image file "${candidate}": ${message}`,
      );
    }
  }

  throw new ToolInputError(
    `Unable to choose a unique file name for "${fullPath}" after 1000 attempts.`,
  );
}
