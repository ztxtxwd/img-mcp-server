import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ImageProvider } from "./providers/types.js";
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
  LOCAL_ANNOTATIONS,
  READONLY_ANNOTATIONS,
  NETWORK_ANNOTATIONS,
  runTool,
} from "./tool-runtime.js";

export interface ToolServices {
  providers: ImageProvider[];
  processing: ImageProcessingService;
  render: RenderService;
}

export function registerTools(
  server: McpServer,
  services: ToolServices,
): void {
  const { providers, processing, render } = services;

  // Image-generation tools are model-specific and registered by providers as
  // generate_image_<provider> / edit_image_<provider>.
  for (const provider of providers) {
    provider.register(server);
  }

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
