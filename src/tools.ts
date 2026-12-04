import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from "@modelcontextprotocol/sdk/types.js";
import { formatError } from "./errors.js";
import type { ImageProcessingService } from "./process-service.js";
import type { RenderService } from "./render-service.js";
import {
  imageInfoResultSchema,
  paletteResultSchema,
  processResultSchema,
  renderResultSchema,
} from "./schemas-common.js";
import {
  compressInputSchema,
  convertInputSchema,
  cropInputSchema,
  imageInfoInputSchema,
  paletteInputSchema,
  removeBackgroundInputSchema,
  resizeInputSchema,
  rotateInputSchema,
} from "./schemas-process.js";
import {
  echartsToImageInputSchema,
  htmlToImageInputSchema,
} from "./schemas-render.js";
import {
  editInputSchema,
  generateInputSchema,
  imageToolOutputSchema,
} from "./schemas.js";
import type { ImageService } from "./service.js";

type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

export interface ToolServices {
  image: ImageService;
  processing: ImageProcessingService;
  render: RenderService;
}

const LOCAL_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

const READONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const NETWORK_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

function startToolProgress(extra: ToolExtra, label: string): () => void {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) {
    return () => {};
  }

  const startedAt = Date.now();
  let progress = 0;
  const timer = setInterval(() => {
    progress += 1;
    const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const notification: ServerNotification = {
      method: "notifications/progress",
      params: {
        progressToken,
        progress,
        message: `${label} (${seconds}s)`,
      },
    };
    try {
      void extra.sendNotification(notification).catch(() => {});
    } catch {
      // Progress notifications are best-effort only.
    }
  }, 5_000);
  timer.unref();

  return () => clearInterval(timer);
}

function successResult(output: object): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(output, null, 2),
      },
    ],
    structuredContent: output as Record<string, unknown>,
  };
}

function errorResult(error: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: `Error: ${formatError(error)}`,
      },
    ],
    isError: true,
  };
}

type ToolHandler = (
  extra: ToolExtra,
  label: string,
  run: () => Promise<object>,
) => Promise<CallToolResult>;

const runTool: ToolHandler = async (extra, label, run) => {
  const stopProgress = startToolProgress(extra, label);
  try {
    return successResult(await run());
  } catch (error) {
    return errorResult(error);
  } finally {
    stopProgress();
  }
};

export function registerTools(
  server: McpServer,
  services: ToolServices,
): void {
  const { image, processing, render } = services;

  server.registerTool(
    "generate_image",
    {
      title: "Generate image",
      description:
        "Generate one or more images with the OpenAI Images API (POST /v1/images/generations), save them to local disk, and return absolute file paths plus metadata. Image bytes are never returned. Requires OPENAI_API_KEY. The model defaults to IMG_MODEL (gpt-image-2.6-sunburst); set OPENAI_BASE_URL for OpenAI-compatible gateways.",
      inputSchema: generateInputSchema,
      outputSchema: imageToolOutputSchema,
      annotations: NETWORK_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Generating image", () =>
        image.generate(args, extra.signal),
      ),
  );

  server.registerTool(
    "edit_image",
    {
      title: "Edit image",
      description:
        "Edit or extend one or more local images with the OpenAI Images API (POST /v1/images/edits), optionally using a mask or markup, then save the results to local disk and return absolute file paths plus metadata. Source images must be local absolute paths (PNG, JPEG or WebP, under 50 MB each, up to 16). Requires OPENAI_API_KEY. Image bytes are never returned.",
      inputSchema: editInputSchema,
      outputSchema: imageToolOutputSchema,
      annotations: NETWORK_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Editing image", () =>
        image.edit(args, extra.signal),
      ),
  );

  server.registerTool(
    "crop_image",
    {
      title: "Crop image",
      description:
        "Crop a local image to a pixel region and save the result. Coordinates are zero-based and apply after EXIF auto-orientation. Returns the source and output paths plus metadata.",
      inputSchema: cropInputSchema,
      outputSchema: processResultSchema,
      annotations: LOCAL_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Cropping image", () => processing.crop(args)),
  );

  server.registerTool(
    "resize_image",
    {
      title: "Resize image",
      description:
        "Resize a local image with sharp's cover/contain/fill/inside/outside fitting modes and save the result. At least one of width or height is required.",
      inputSchema: resizeInputSchema,
      outputSchema: processResultSchema,
      annotations: LOCAL_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Resizing image", () => processing.resize(args)),
  );

  server.registerTool(
    "rotate_image",
    {
      title: "Rotate image",
      description:
        "Rotate a local image by an arbitrary angle (clockwise for positive values), optionally applying EXIF auto-orientation first, and save the result.",
      inputSchema: rotateInputSchema,
      outputSchema: processResultSchema,
      annotations: LOCAL_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Rotating image", () => processing.rotate(args)),
  );

  server.registerTool(
    "convert_image",
    {
      title: "Convert image format",
      description:
        "Convert a local image to PNG, JPEG, WebP, AVIF, TIFF or GIF. JPEG output is flattened onto the given background color (white by default).",
      inputSchema: convertInputSchema,
      outputSchema: processResultSchema,
      annotations: LOCAL_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Converting image", () => processing.convert(args)),
  );

  server.registerTool(
    "compress_image",
    {
      title: "Compress image",
      description:
        "Re-encode a local image with a chosen quality/compression level, or binary-search the highest quality that fits target_size_bytes (JPEG, WebP, AVIF). Returns before/after sizes.",
      inputSchema: compressInputSchema,
      outputSchema: processResultSchema,
      annotations: LOCAL_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Compressing image", () => processing.compress(args)),
  );

  server.registerTool(
    "get_image_info",
    {
      title: "Get image info",
      description:
        "Read local image metadata and optional pixel statistics: format, dimensions, color space, channels, alpha, density, animation info, dominant/average color, opacity, entropy and sharpness.",
      inputSchema: imageInfoInputSchema,
      outputSchema: imageInfoResultSchema,
      annotations: READONLY_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Reading image info", () => processing.info(args)),
  );

  server.registerTool(
    "extract_palette",
    {
      title: "Extract color palette",
      description:
        "Extract the dominant color palette from a local image using k-means clustering. Returns hex/RGB colors with coverage percentages; transparent pixels are ignored.",
      inputSchema: paletteInputSchema,
      outputSchema: paletteResultSchema,
      annotations: READONLY_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Extracting palette", () => processing.palette(args)),
  );

  server.registerTool(
    "remove_background",
    {
      title: "Remove background",
      description:
        "Remove a solid or near-solid background from a local image using color-distance keying, with optional auto border sampling, tolerance, feathering and despill. Outputs a transparent PNG or WebP. This is not ML/AI segmentation.",
      inputSchema: removeBackgroundInputSchema,
      outputSchema: processResultSchema,
      annotations: LOCAL_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Removing background", () =>
        processing.removeBackground(args),
      ),
  );

  server.registerTool(
    "html_to_image",
    {
      title: "Render HTML to image",
      description:
        "Render an HTML string or HTTP(S) URL with headless Chromium and save a screenshot. Supports viewport size, full-page capture, element selectors, device scale factor and multiple output formats. Requires a local Chrome/Chromium (auto-detected or IMG_CHROME_PATH).",
      inputSchema: htmlToImageInputSchema,
      outputSchema: renderResultSchema,
      annotations: NETWORK_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Rendering HTML", () => render.htmlToImage(args)),
  );

  server.registerTool(
    "echarts_to_image",
    {
      title: "Render ECharts to image",
      description:
        "Render an Apache ECharts option object server-side (SVG renderer, no browser) and save it as PNG, JPEG, WebP, AVIF or SVG. Supports themes, background color and raster scale.",
      inputSchema: echartsToImageInputSchema,
      outputSchema: renderResultSchema,
      annotations: LOCAL_ANNOTATIONS,
    },
    async (args, extra) =>
      runTool(extra, "Rendering ECharts", () => render.echartsToImage(args)),
  );
}
