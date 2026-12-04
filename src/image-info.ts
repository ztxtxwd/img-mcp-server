export type ImageFormat =
  | "png"
  | "jpeg"
  | "webp"
  | "gif"
  | "svg"
  | "avif"
  | "tiff";

export interface DetectedImage {
  format?: ImageFormat;
  width?: number;
  height?: number;
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const EXTENSIONS: Record<ImageFormat, string> = {
  png: "png",
  jpeg: "jpg",
  webp: "webp",
  gif: "gif",
  svg: "svg",
  avif: "avif",
  tiff: "tiff",
};

const MIME_TYPES: Record<ImageFormat, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  svg: "image/svg+xml",
  avif: "image/avif",
  tiff: "image/tiff",
};

export function extensionFor(format: ImageFormat): string {
  return EXTENSIONS[format];
}

export function mimeTypeFor(format: ImageFormat): string {
  return MIME_TYPES[format];
}

export function normalizeImageFormat(
  value: string | null | undefined,
): ImageFormat | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase().replace(/^image\//, "");
  if (normalized === "jpg" || normalized === "jpeg") return "jpeg";
  if (normalized === "tif") return "tiff";
  if (
    normalized === "png" ||
    normalized === "webp" ||
    normalized === "gif" ||
    normalized === "svg" ||
    normalized === "svg+xml" ||
    normalized === "avif" ||
    normalized === "tiff"
  ) {
    return normalized === "svg+xml" ? "svg" : normalized;
  }
  return undefined;
}

/** Detect an image format from its magic bytes / textual signature. */
export function detectImageFormat(buffer: Buffer): ImageFormat | undefined {
  if (
    buffer.length >= PNG_SIGNATURE.length &&
    buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)
  ) {
    return "png";
  }

  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return "jpeg";
  }

  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }

  if (
    buffer.length >= 6 &&
    (buffer.toString("ascii", 0, 6) === "GIF87a" ||
      buffer.toString("ascii", 0, 6) === "GIF89a")
  ) {
    return "gif";
  }

  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") {
    const brand = buffer.toString("ascii", 8, 12);
    if (brand === "avif" || brand === "avis") return "avif";
  }

  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x2a &&
      buffer[3] === 0x00) ||
      (buffer[0] === 0x4d &&
        buffer[1] === 0x4d &&
        buffer[2] === 0x00 &&
        buffer[3] === 0x2a))
  ) {
    return "tiff";
  }

  const head = buffer
    .subarray(0, Math.min(buffer.length, 16_384))
    .toString("utf8")
    .replace(/^﻿/, "")
    .trimStart();
  if (
    head.startsWith("<svg") ||
    (head.startsWith("<?xml") && head.includes("<svg"))
  ) {
    return "svg";
  }

  return undefined;
}

function pngDimensions(buffer: Buffer): Pick<DetectedImage, "width" | "height"> {
  if (buffer.length < 24) return {};
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function gifDimensions(buffer: Buffer): Pick<DetectedImage, "width" | "height"> {
  if (buffer.length < 10) return {};
  return {
    width: buffer.readUInt16LE(6),
    height: buffer.readUInt16LE(8),
  };
}

function jpegDimensions(buffer: Buffer): Pick<DetectedImage, "width" | "height"> {
  let offset = 2;
  while (offset + 4 <= buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }

    const marker = buffer[offset + 1];
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }

    const segmentLength = buffer.readUInt16BE(offset + 2);
    if (segmentLength < 2 || offset + 2 + segmentLength > buffer.length) break;

    const isStartOfFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isStartOfFrame && segmentLength >= 7) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }

    offset += 2 + segmentLength;
  }
  return {};
}

function webpDimensions(buffer: Buffer): Pick<DetectedImage, "width" | "height"> {
  if (buffer.length < 30) return {};
  const chunk = buffer.toString("ascii", 12, 16);

  if (chunk === "VP8X" && buffer.length >= 30) {
    return {
      width: 1 + buffer.readUIntLE(24, 3),
      height: 1 + buffer.readUIntLE(27, 3),
    };
  }

  if (chunk === "VP8 " && buffer.length >= 30) {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }

  if (chunk === "VP8L" && buffer.length >= 25 && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    };
  }

  return {};
}

function svgDimensions(buffer: Buffer): Pick<DetectedImage, "width" | "height"> {
  const text = buffer
    .subarray(0, Math.min(buffer.length, 64 * 1024))
    .toString("utf8");

  const widthMatch = /\bwidth\s*=\s*["']\s*([\d.]+)\s*(?:px)?\s*["']/i.exec(
    text,
  );
  const heightMatch = /\bheight\s*=\s*["']\s*([\d.]+)\s*(?:px)?\s*["']/i.exec(
    text,
  );
  const viewBoxMatch =
    /\bviewBox\s*=\s*["']\s*[\d.+-]+[\s,]+[\d.+-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(
      text,
    );

  const toDimension = (
    match: RegExpExecArray | null,
    group = 1,
  ): number | undefined => {
    if (!match) return undefined;
    const value = Math.round(Number(match[group]));
    return Number.isFinite(value) && value > 0 ? value : undefined;
  };

  const width = toDimension(widthMatch) ?? toDimension(viewBoxMatch, 1);
  const height = toDimension(heightMatch) ?? toDimension(viewBoxMatch, 2);
  return { width, height };
}

function dimensionsFor(
  format: ImageFormat,
  buffer: Buffer,
): Pick<DetectedImage, "width" | "height"> {
  switch (format) {
    case "png":
      return pngDimensions(buffer);
    case "jpeg":
      return jpegDimensions(buffer);
    case "webp":
      return webpDimensions(buffer);
    case "gif":
      return gifDimensions(buffer);
    case "svg":
      return svgDimensions(buffer);
    case "avif":
    case "tiff":
      return {};
  }
}

/** Detect the format and, when possible, the pixel dimensions of an image. */
export function inspectImage(buffer: Buffer): DetectedImage {
  const format = detectImageFormat(buffer);
  if (!format) return {};
  const { width, height } = dimensionsFor(format, buffer);
  return {
    format,
    ...(width && width > 0 ? { width } : {}),
    ...(height && height > 0 ? { height } : {}),
  };
}
