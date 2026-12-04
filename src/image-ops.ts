import { stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { Metadata, OutputInfo, Sharp } from "sharp";
import { ToolInputError } from "./errors.js";
import {
  mimeTypeFor,
  normalizeImageFormat,
  type ImageFormat,
} from "./image-info.js";
import {
  createFileBaseName,
  writeImageFile,
  type PreparedOutput,
} from "./output.js";

const MAX_LOCAL_INPUT_BYTES = 500 * 1024 * 1024;

export const LOCAL_OUTPUT_FORMATS = [
  "png",
  "jpeg",
  "webp",
  "avif",
  "tiff",
  "gif",
] as const;

export type LocalOutputFormat = (typeof LOCAL_OUTPUT_FORMATS)[number];

const LOCAL_OUTPUT_FORMAT_SET = new Set<string>(LOCAL_OUTPUT_FORMATS);

export function isLocalOutputFormat(
  value: string | null | undefined,
): value is LocalOutputFormat {
  return value !== null && value !== undefined && LOCAL_OUTPUT_FORMAT_SET.has(value);
}

export interface ImageArtifact {
  path: string;
  file_name: string;
  format: ImageFormat;
  mime_type: string;
  width?: number;
  height?: number;
  bytes: number;
}

export interface LocalImage {
  artifact: ImageArtifact;
  metadata: Metadata;
  /** Dimensions after applying EXIF orientation. */
  width?: number;
  height?: number;
}

export interface EncodeOptions {
  format: LocalOutputFormat;
  quality?: number;
  lossless?: boolean;
  compressionLevel?: number;
  background?: string;
}

export interface SavedImage {
  artifact: ImageArtifact;
  data: Buffer;
  info: OutputInfo;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}

function round(value: number, decimals = 0): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function rgbToHex(color: { r: number; g: number; b: number }): string {
  const part = (value: number): string =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, "0");
  return `#${part(color.r)}${part(color.g)}${part(color.b)}`;
}

export function parseHexColor(value: string): { r: number; g: number; b: number } {
  const match = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
  if (!match) {
    throw new ToolInputError(
      `background_color must be a hex color such as #ffffff (received: ${value}).`,
    );
  }

  let hex = match[1];
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .slice(0, 3)
      .split("")
      .map((character) => character + character)
      .join("");
  } else {
    hex = hex.slice(0, 6);
  }

  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
  };
}

/**
 * Validate a local image and read its metadata. Only absolute paths are
 * accepted so the result does not depend on the MCP client's working directory.
 */
export async function readLocalImage(
  filePath: string,
  label = "image",
): Promise<LocalImage> {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new ToolInputError(`${label} must be a non-empty absolute path.`);
  }
  if (!path.isAbsolute(filePath)) {
    throw new ToolInputError(
      `${label} must be an absolute path (received: ${filePath}).`,
    );
  }

  const absolutePath = path.resolve(filePath);
  let fileStat;
  try {
    fileStat = await stat(absolutePath);
  } catch {
    throw new ToolInputError(`${label} does not exist: ${absolutePath}`);
  }
  if (!fileStat.isFile()) {
    throw new ToolInputError(`${label} is not a file: ${absolutePath}`);
  }
  if (fileStat.size === 0) {
    throw new ToolInputError(`${label} is empty: ${absolutePath}`);
  }
  if (fileStat.size > MAX_LOCAL_INPUT_BYTES) {
    throw new ToolInputError(
      `${label} is larger than the 500 MB local processing limit.`,
    );
  }

  let metadata: Metadata;
  try {
    metadata = await sharp(absolutePath, { failOn: "none" }).metadata();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolInputError(`${label} could not be decoded: ${message}`);
  }

  const format =
    normalizeImageFormat(metadata.format) ??
    (metadata.format === "heif" && metadata.compression === "av1"
      ? "avif"
      : undefined);
  if (!format) {
    throw new ToolInputError(
      `${label} has an unsupported format (${metadata.format}). Supported formats: PNG, JPEG, WebP, GIF, SVG, AVIF, TIFF.`,
    );
  }

  const width =
    positiveInteger(metadata.autoOrient?.width) ?? positiveInteger(metadata.width);
  const height =
    positiveInteger(metadata.autoOrient?.height) ??
    positiveInteger(metadata.height);

  return {
    artifact: {
      path: absolutePath,
      file_name: path.basename(absolutePath),
      format,
      mime_type: mimeTypeFor(format),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      bytes: fileStat.size,
    },
    metadata,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
  };
}

export function createPipeline(
  filePath: string,
  autoOrient = true,
): Sharp {
  const pipeline = sharp(filePath, {
    failOn: "none",
    limitInputPixels: 268_402_689,
  });
  return autoOrient ? pipeline.autoOrient() : pipeline;
}

export function resolveOutputFormat(
  requested: LocalOutputFormat | undefined,
  sourceFormat: ImageFormat,
): LocalOutputFormat {
  if (requested) return requested;
  return isLocalOutputFormat(sourceFormat) ? sourceFormat : "png";
}

export function encodePipeline(
  pipeline: Sharp,
  options: EncodeOptions,
): Sharp {
  switch (options.format) {
    case "jpeg": {
      const flattenBackground =
        !options.background ||
        options.background.trim().toLowerCase() === "transparent"
          ? "#ffffff"
          : options.background;
      return pipeline.flatten({ background: flattenBackground }).jpeg({
        quality: options.quality ?? 90,
        mozjpeg: true,
        progressive: true,
      });
    }
    case "png":
      return pipeline.png({
        compressionLevel: options.compressionLevel ?? 9,
        adaptiveFiltering: true,
        effort: 7,
      });
    case "webp":
      return pipeline.webp({
        quality: options.quality ?? 90,
        lossless: options.lossless ?? false,
        effort: 4,
        smartSubsample: true,
      });
    case "avif":
      return pipeline.avif({
        quality: options.quality ?? 60,
        lossless: options.lossless ?? false,
        effort: 4,
        chromaSubsampling: "4:2:0",
      });
    case "tiff":
      return pipeline.tiff({
        quality: options.quality ?? 90,
        compression: "lzw",
      });
    case "gif":
      return pipeline.gif({ effort: 7 });
  }
}

export async function saveImageBuffer(
  data: Buffer,
  info: OutputInfo,
  output: PreparedOutput,
  requestedFormat?: LocalOutputFormat,
): Promise<SavedImage> {
  const normalized = normalizeImageFormat(info.format);
  const actualFormat =
    normalized ??
    (info.format === "heif" && requestedFormat === "avif" ? "avif" : undefined);
  if (!actualFormat || !isLocalOutputFormat(actualFormat)) {
    throw new Error(`Unexpected encoder output format: ${info.format}`);
  }

  const baseName = output.fileName ?? createFileBaseName();
  const saved = await writeImageFile(
    output.outputDir,
    baseName,
    actualFormat,
    data,
  );

  return {
    artifact: {
      path: saved.path,
      file_name: saved.fileName,
      format: actualFormat,
      mime_type: mimeTypeFor(actualFormat),
      width: info.width,
      height: info.height,
      bytes: data.length,
    },
    data,
    info,
  };
}

export async function saveEncodedImage(
  pipeline: Sharp,
  options: EncodeOptions,
  output: PreparedOutput,
): Promise<SavedImage> {
  const { data, info } = await encodePipeline(pipeline, options).toBuffer({
    resolveWithObject: true,
  });
  return saveImageBuffer(data, info, output, options.format);
}

export async function saveSvgImage(
  svg: string,
  width: number,
  height: number,
  output: PreparedOutput,
): Promise<ImageArtifact> {
  const data = Buffer.from(svg, "utf8");
  const baseName = output.fileName ?? createFileBaseName();
  const saved = await writeImageFile(output.outputDir, baseName, "svg", data);
  return {
    path: saved.path,
    file_name: saved.fileName,
    format: "svg",
    mime_type: mimeTypeFor("svg"),
    width,
    height,
    bytes: data.length,
  };
}

export interface ImageInfoResult {
  source: ImageArtifact;
  metadata: Record<string, unknown>;
}

function setDefined(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (value !== undefined && value !== null) {
    target[key] = value;
  }
}

export async function getImageInfo(
  filePath: string,
  includeStats: boolean,
): Promise<ImageInfoResult> {
  const local = await readLocalImage(filePath);
  const metadata: Record<string, unknown> = {
    format: local.artifact.format,
  };

  setDefined(metadata, "width", local.width);
  setDefined(metadata, "height", local.height);
  setDefined(metadata, "space", local.metadata.space);
  setDefined(metadata, "channels", local.metadata.channels);
  setDefined(metadata, "depth", local.metadata.depth);
  setDefined(metadata, "density", local.metadata.density);
  setDefined(metadata, "has_alpha", local.metadata.hasAlpha);
  setDefined(metadata, "has_profile", local.metadata.hasProfile);
  setDefined(metadata, "orientation", local.metadata.orientation);
  setDefined(metadata, "is_progressive", local.metadata.isProgressive);
  setDefined(metadata, "is_palette", local.metadata.isPalette);
  setDefined(metadata, "bits_per_sample", local.metadata.bitsPerSample);
  setDefined(metadata, "chroma_subsampling", local.metadata.chromaSubsampling);
  setDefined(metadata, "pages", local.metadata.pages ?? 1);
  setDefined(metadata, "page_height", local.metadata.pageHeight);
  setDefined(
    metadata,
    "is_animated",
    local.metadata.pages !== undefined ? local.metadata.pages > 1 : false,
  );
  setDefined(metadata, "loop", local.metadata.loop);
  setDefined(metadata, "delay_ms", local.metadata.delay);

  if (includeStats) {
    try {
      const stats = await sharp(filePath, { failOn: "none" })
        .toColourspace("srgb")
        .stats();
      setDefined(metadata, "is_opaque", stats.isOpaque);
      setDefined(metadata, "entropy", round(stats.entropy, 3));
      setDefined(metadata, "sharpness", round(stats.sharpness, 3));
      setDefined(metadata, "dominant_color", rgbToHex(stats.dominant));
      if (stats.channels.length >= 3) {
        setDefined(
          metadata,
          "average_color",
          rgbToHex({
            r: stats.channels[0].mean,
            g: stats.channels[1].mean,
            b: stats.channels[2].mean,
          }),
        );
      }
    } catch {
      // Some vector inputs do not support statistics; metadata is still useful.
    }
  }

  return { source: local.artifact, metadata };
}

export interface PaletteColor {
  hex: string;
  rgb: { r: number; g: number; b: number };
  percentage: number;
}

export interface PaletteResult {
  source: ImageArtifact;
  colors: PaletteColor[];
  details: Record<string, unknown>;
}

function readRgbaPixel(
  data: Buffer,
  offset: number,
  channels: number,
): [number, number, number, number] {
  switch (channels) {
    case 1: {
      const gray = data[offset];
      return [gray, gray, gray, 255];
    }
    case 2: {
      const gray = data[offset];
      return [gray, gray, gray, data[offset + 1]];
    }
    case 3:
      return [data[offset], data[offset + 1], data[offset + 2], 255];
    default:
      return [
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
      ];
  }
}

function squaredDistance(
  a: [number, number, number] | number[],
  b: [number, number, number] | number[],
): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

/**
 * Extract a palette with k-means clustering. Transparent pixels are ignored.
 * Sampling is capped at 256x256 so the operation stays fast on large images.
 */
export async function extractPalette(
  filePath: string,
  colorCount: number,
): Promise<PaletteResult> {
  const local = await readLocalImage(filePath);

  const { data, info } = await sharp(filePath, { failOn: "none" })
    .autoOrient()
    .toColourspace("srgb")
    .resize({
      width: 256,
      height: 256,
      fit: "inside",
      withoutEnlargement: true,
      kernel: "nearest",
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixels: Array<[number, number, number]> = [];
  for (let offset = 0; offset + info.channels - 1 < data.length; offset += info.channels) {
    const [r, g, b, alpha] = readRgbaPixel(data, offset, info.channels);
    if (alpha < 8) continue;
    pixels.push([r, g, b]);
  }

  if (pixels.length === 0) {
    throw new ToolInputError(
      "The image contains no visible pixels to build a palette from.",
    );
  }

  const uniqueColors = new Set<number>();
  for (const [r, g, b] of pixels) {
    uniqueColors.add((r << 16) | (g << 8) | b);
  }

  const k = Math.min(colorCount, uniqueColors.size, pixels.length);
  const centers: Array<[number, number, number]> = [pixels[0].slice() as [number, number, number]];

  if (k > 1) {
    const minDistances = new Float64Array(pixels.length).fill(
      Number.POSITIVE_INFINITY,
    );

    for (let centerIndex = 1; centerIndex < k; centerIndex += 1) {
      const newest = centers[centerIndex - 1];
      let bestPixel = 0;
      let bestDistance = -1;

      for (let pixelIndex = 0; pixelIndex < pixels.length; pixelIndex += 1) {
        const distance = squaredDistance(pixels[pixelIndex], newest);
        if (distance < minDistances[pixelIndex]) {
          minDistances[pixelIndex] = distance;
        }
        if (minDistances[pixelIndex] > bestDistance) {
          bestDistance = minDistances[pixelIndex];
          bestPixel = pixelIndex;
        }
      }

      centers.push(pixels[bestPixel].slice() as [number, number, number]);
    }
  }

  const assignments = new Int32Array(pixels.length).fill(-1);
  let iterations = 0;

  for (let iteration = 0; iteration < 30; iteration += 1) {
    iterations = iteration + 1;
    const counts = new Uint32Array(centers.length);
    const sums = new Float64Array(centers.length * 3);
    let changed = 0;

    for (let pixelIndex = 0; pixelIndex < pixels.length; pixelIndex += 1) {
      const pixel = pixels[pixelIndex];
      let bestIndex = 0;
      let bestDistance = Number.POSITIVE_INFINITY;

      for (let centerIndex = 0; centerIndex < centers.length; centerIndex += 1) {
        const distance = squaredDistance(pixel, centers[centerIndex]);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = centerIndex;
        }
      }

      if (assignments[pixelIndex] !== bestIndex) {
        assignments[pixelIndex] = bestIndex;
        changed += 1;
      }

      counts[bestIndex] += 1;
      sums[bestIndex * 3] += pixel[0];
      sums[bestIndex * 3 + 1] += pixel[1];
      sums[bestIndex * 3 + 2] += pixel[2];
    }

    for (let centerIndex = 0; centerIndex < centers.length; centerIndex += 1) {
      const count = counts[centerIndex];
      if (count === 0) continue;
      centers[centerIndex] = [
        sums[centerIndex * 3] / count,
        sums[centerIndex * 3 + 1] / count,
        sums[centerIndex * 3 + 2] / count,
      ];
    }

    if (changed === 0 && iteration > 0) break;
  }

  // Assign once more against the final centers so percentages match the colors.
  const finalCounts = new Uint32Array(centers.length);
  for (const pixel of pixels) {
    let bestIndex = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let centerIndex = 0; centerIndex < centers.length; centerIndex += 1) {
      const distance = squaredDistance(pixel, centers[centerIndex]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = centerIndex;
      }
    }
    finalCounts[bestIndex] += 1;
  }

  const merged = new Map<
    string,
    { hex: string; rgb: { r: number; g: number; b: number }; count: number }
  >();

  for (let centerIndex = 0; centerIndex < centers.length; centerIndex += 1) {
    const count = finalCounts[centerIndex];
    if (count === 0) continue;
    const rgb = {
      r: Math.round(centers[centerIndex][0]),
      g: Math.round(centers[centerIndex][1]),
      b: Math.round(centers[centerIndex][2]),
    };
    const hex = rgbToHex(rgb);
    const existing = merged.get(hex);
    if (existing) {
      existing.count += count;
    } else {
      merged.set(hex, { hex, rgb, count });
    }
  }

  const colors = [...merged.values()]
    .sort((a, b) => b.count - a.count)
    .map((entry) => ({
      hex: entry.hex,
      rgb: entry.rgb,
      percentage: round((entry.count / pixels.length) * 100, 2),
    }));

  return {
    source: local.artifact,
    colors,
    details: {
      method: "k-means",
      requested_color_count: colorCount,
      color_count: colors.length,
      sampled_pixels: pixels.length,
      sample_width: info.width,
      sample_height: info.height,
      iterations,
    },
  };
}

export interface RemoveBackgroundOptions {
  backgroundColor?: string;
  tolerance: number;
  feather: number;
  despill: boolean;
}

export interface RemoveBackgroundResult {
  data: Buffer;
  width: number;
  height: number;
  background: { r: number; g: number; b: number };
  backgroundHex: string;
  removedPixels: number;
  partialPixels: number;
  totalPixels: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  return values[Math.floor(values.length / 2)];
}

function sampleBorderBackground(
  data: Buffer,
  width: number,
  height: number,
): { r: number; g: number; b: number } {
  const border = Math.max(2, Math.floor(Math.min(width, height) * 0.02));
  const maxSamples = 20_000;
  const borderPixels =
    width * height - Math.max(0, width - 2 * border) * Math.max(0, height - 2 * border);
  const step = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, borderPixels / maxSamples))));

  const rValues: number[] = [];
  const gValues: number[] = [];
  const bValues: number[] = [];

  for (let y = 0; y < height; y += step) {
    const inVerticalBand = y < border || y >= height - border;
    for (let x = 0; x < width; x += step) {
      if (!inVerticalBand && x >= border && x < width - border) continue;
      const offset = (y * width + x) * 4;
      if (data[offset + 3] < 8) continue;
      rValues.push(data[offset]);
      gValues.push(data[offset + 1]);
      bValues.push(data[offset + 2]);
    }
  }

  if (rValues.length === 0) {
    throw new ToolInputError(
      "Could not sample the image border to detect its background color; provide background_color explicitly.",
    );
  }

  return {
    r: median(rValues),
    g: median(gValues),
    b: median(bValues),
  };
}

/**
 * Remove a near-uniform background using color distance. This is a color-key
 * algorithm, not ML segmentation: it works best for product photos and other
 * images with a solid or almost-solid background.
 */
export async function removeBackgroundPixels(
  filePath: string,
  options: RemoveBackgroundOptions,
): Promise<RemoveBackgroundResult> {
  const raw = await sharp(filePath, { failOn: "none" })
    .autoOrient()
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { width, height, channels } = raw.info;
  const source = raw.data;

  // Normalize to RGBA so grayscale/CMYK inputs behave consistently.
  const rgba = Buffer.alloc(width * height * 4);
  for (
    let pixelIndex = 0, offset = 0;
    pixelIndex < width * height;
    pixelIndex += 1, offset += channels
  ) {
    const [r, g, b, alpha] = readRgbaPixel(source, offset, channels);
    const target = pixelIndex * 4;
    rgba[target] = r;
    rgba[target + 1] = g;
    rgba[target + 2] = b;
    rgba[target + 3] = alpha;
  }

  const background = options.backgroundColor
    ? parseHexColor(options.backgroundColor)
    : sampleBorderBackground(rgba, width, height);

  const maxDistance = Math.sqrt(3 * 255 * 255);
  const lowThreshold = (options.tolerance / 100) * maxDistance;
  const featherRange = (options.feather / 100) * maxDistance;

  let removedPixels = 0;
  let partialPixels = 0;

  for (let offset = 0; offset < rgba.length; offset += 4) {
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    const originalAlpha = rgba[offset + 3];

    const dr = r - background.r;
    const dg = g - background.g;
    const db = b - background.b;
    const distance = Math.sqrt(dr * dr + dg * dg + db * db);

    let alpha: number;
    if (featherRange > 0) {
      alpha = Math.max(0, Math.min(1, (distance - lowThreshold) / featherRange));
    } else {
      alpha = distance <= lowThreshold ? 0 : 1;
    }

    const combinedAlpha = alpha * (originalAlpha / 255);
    const outputAlpha = Math.round(combinedAlpha * 255);

    if (outputAlpha === 0) {
      removedPixels += 1;
    } else if (outputAlpha < 255) {
      partialPixels += 1;
    }

    if (options.despill && combinedAlpha > 0.02) {
      rgba[offset] = Math.max(
        0,
        Math.min(255, Math.round((r - (1 - combinedAlpha) * background.r) / combinedAlpha)),
      );
      rgba[offset + 1] = Math.max(
        0,
        Math.min(255, Math.round((g - (1 - combinedAlpha) * background.g) / combinedAlpha)),
      );
      rgba[offset + 2] = Math.max(
        0,
        Math.min(255, Math.round((b - (1 - combinedAlpha) * background.b) / combinedAlpha)),
      );
    }

    rgba[offset + 3] = outputAlpha;
  }

  return {
    data: rgba,
    width,
    height,
    background,
    backgroundHex: rgbToHex(background),
    removedPixels,
    partialPixels,
    totalPixels: width * height,
  };
}
