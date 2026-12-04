import {
  createFileBaseName,
  writeImageFile,
} from "./output.js";
import {
  inspectImage,
  mimeTypeFor,
  normalizeImageFormat,
  type ImageFormat,
} from "./image-info.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024;

export interface ApiImage {
  b64_json?: string;
  url?: string;
  revised_prompt?: string;
  width?: number;
  height?: number;
}

interface ApiCandidatePart {
  url?: string;
  fileData?: {
    fileUri?: string;
  };
  inlineData?: {
    data?: string;
    oss_url?: string;
  };
}

interface ApiCandidate {
  content?: {
    parts?: ApiCandidatePart[];
  };
}

/**
 * The OpenAI Images response plus fields emitted by some OpenAI-compatible
 * gateways (for example a Gemini-style `candidates` array).
 */
export interface ApiImageResponse {
  created?: number;
  data?: ApiImage[];
  output_format?: string;
  quality?: string;
  background?: string;
  size?: string;
  usage?: Record<string, unknown>;
  svg_usage?: Record<string, unknown>;
  candidates?: ApiCandidate[];
}

export interface MaterializedImage {
  path: string;
  file_name: string;
  format: ImageFormat;
  mime_type: string;
  width?: number;
  height?: number;
  bytes: number;
  revised_prompt?: string;
  source: "b64_json" | "url" | "data_uri";
  url?: string;
}

export interface MaterializeOptions {
  outputDir: string;
  fileName?: string;
  responseOutputFormat?: string;
  requestedOutputFormat?: string;
  downloadTimeoutMs: number;
}

function decodeBase64Image(value: string): Buffer {
  const compact = value.replace(/\s+/g, "");
  if (!compact) {
    throw new Error("The API returned empty base64 image data.");
  }
  const buffer = Buffer.from(compact, "base64");
  if (buffer.length === 0) {
    throw new Error("The API returned invalid base64 image data.");
  }
  return buffer;
}

function decodeDataUri(uri: string): {
  buffer: Buffer;
  contentType?: string;
} {
  const commaIndex = uri.indexOf(",");
  if (commaIndex === -1) {
    throw new Error("The API returned an invalid data URI.");
  }

  const metadata = uri.slice(5, commaIndex);
  const payload = uri.slice(commaIndex + 1);
  const contentType = metadata.split(";")[0]?.trim() || undefined;
  const isBase64 = /;base64(?:;|$)/i.test(metadata);

  let buffer: Buffer;
  if (isBase64) {
    buffer = decodeBase64Image(payload);
  } else {
    try {
      buffer = Buffer.from(decodeURIComponent(payload), "utf8");
    } catch {
      throw new Error("The API returned an invalid percent-encoded data URI.");
    }
  }

  if (buffer.length === 0) {
    throw new Error("The API returned empty image data.");
  }
  return { buffer, contentType };
}

async function fetchImage(
  url: string,
  timeoutMs: number,
): Promise<{ buffer: Buffer; contentType?: string }> {
  if (url.startsWith("data:")) {
    return decodeDataUri(url);
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`The API returned an invalid image URL: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `The API returned an unsupported image URL protocol: ${parsed.protocol}`,
    );
  }

  const response = await fetch(parsed, {
    headers: {
      "user-agent": `${SERVER_NAME}/${SERVER_VERSION}`,
      accept: "image/*,*/*;q=0.8",
    },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const detail = (await response.text().catch(() => ""))
      .slice(0, 300)
      .trim();
    throw new Error(
      `Failed to download the generated image (HTTP ${response.status} ${response.statusText})${detail ? `: ${detail}` : ""}`,
    );
  }

  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (contentLength > MAX_DOWNLOAD_BYTES) {
    throw new Error(
      `The generated image is too large to download (${contentLength} bytes).`,
    );
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) {
    throw new Error("The downloaded image is empty.");
  }
  if (buffer.length > MAX_DOWNLOAD_BYTES) {
    throw new Error("The downloaded image exceeds the 100 MB limit.");
  }

  return {
    buffer,
    contentType: response.headers.get("content-type") ?? undefined,
  };
}

/**
 * Return the image entries from an Images response. Standard OpenAI responses
 * use `data`; the `candidates` fallback keeps compatibility with gateways that
 * wrap the payload in a Gemini-style envelope.
 */
export function extractImageEntries(response: ApiImageResponse): ApiImage[] {
  const data = Array.isArray(response.data) ? response.data : [];
  const entries = data.filter(
    (entry): entry is ApiImage =>
      entry !== null &&
      typeof entry === "object" &&
      (Boolean(entry.b64_json) || Boolean(entry.url)),
  );
  if (entries.length > 0) return entries;

  const fromCandidates: ApiImage[] = [];
  for (const candidate of response.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      const base64 = part.inlineData?.data;
      const url =
        part.url ?? part.fileData?.fileUri ?? part.inlineData?.oss_url;
      if (base64) {
        fromCandidates.push({ b64_json: base64 });
      } else if (url) {
        fromCandidates.push({ url });
      }
    }
  }
  return fromCandidates;
}

function positiveDimension(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : undefined;
}

export async function materializeImages(
  entries: ApiImage[],
  options: MaterializeOptions,
): Promise<MaterializedImage[]> {
  const images: MaterializedImage[] = [];

  for (const [index, entry] of entries.entries()) {
    let buffer: Buffer;
    let contentType: string | undefined;
    let source: MaterializedImage["source"];

    if (entry.b64_json) {
      if (entry.b64_json.trimStart().startsWith("data:")) {
        ({ buffer, contentType } = decodeDataUri(entry.b64_json.trim()));
        source = "data_uri";
      } else {
        buffer = decodeBase64Image(entry.b64_json);
        source = "b64_json";
      }
    } else if (entry.url) {
      const downloaded = await fetchImage(entry.url, options.downloadTimeoutMs);
      buffer = downloaded.buffer;
      contentType = downloaded.contentType;
      source = entry.url.startsWith("data:") ? "data_uri" : "url";
    } else {
      throw new Error(
        `Image ${index + 1} in the API response has neither b64_json nor url.`,
      );
    }

    const detected = inspectImage(buffer);
    const format =
      detected.format ??
      normalizeImageFormat(contentType) ??
      normalizeImageFormat(options.responseOutputFormat) ??
      normalizeImageFormat(options.requestedOutputFormat) ??
      "png";

    const baseName = options.fileName
      ? entries.length > 1
        ? `${options.fileName}-${index + 1}`
        : options.fileName
      : createFileBaseName();

    const saved = await writeImageFile(options.outputDir, baseName, format, buffer);
    const width = detected.width ?? positiveDimension(entry.width);
    const height = detected.height ?? positiveDimension(entry.height);
    const revisedPrompt =
      typeof entry.revised_prompt === "string" &&
      entry.revised_prompt.trim().length > 0
        ? entry.revised_prompt
        : undefined;

    images.push({
      path: saved.path,
      file_name: saved.fileName,
      format,
      mime_type: mimeTypeFor(format),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      bytes: buffer.length,
      ...(revisedPrompt ? { revised_prompt: revisedPrompt } : {}),
      source,
      ...(source === "url" && entry.url ? { url: entry.url } : {}),
    });
  }

  return images;
}
