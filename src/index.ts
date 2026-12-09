#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  DEFAULT_GPT_IMAGE_MODEL,
  DEFAULT_NANO_BANANA_BASE_URL,
  DEFAULT_NANO_BANANA_MODEL,
  legacyEnvWarnings,
  loadConfig,
  type ServerConfig,
} from "./config.js";
import { createServer } from "./server.js";
import { PACKAGE_NAME, SERVER_NAME, SERVER_VERSION } from "./version.js";

function helpText(): string {
  return `${SERVER_NAME} ${SERVER_VERSION}

One-stop MCP image toolkit: generation, editing, sharp-based processing,
palette extraction, HTML/ECharts rendering and background removal.

Usage:
  npx -y ${PACKAGE_NAME}@${SERVER_VERSION}

Environment (image providers are symmetric):
  GPT_IMAGE_API_KEY              required only for the GPT Image tools
  GPT_IMAGE_BASE_URL             OpenAI Images API base URL (default: https://api.openai.com/v1)
  GPT_IMAGE_ORG_ID               optional OpenAI organization ID
  GPT_IMAGE_PROJECT_ID           optional OpenAI project ID
  GPT_IMAGE_MODEL                GPT Image model (default: ${DEFAULT_GPT_IMAGE_MODEL})
  NANO_BANANA_API_KEY            required only for the Nano Banana tools
  NANO_BANANA_BASE_URL           Gemini API base URL incl. version (default: ${DEFAULT_NANO_BANANA_BASE_URL})
  NANO_BANANA_MODEL              Nano Banana model (default: ${DEFAULT_NANO_BANANA_MODEL})
  IMG_OUTPUT_DIR                 output directory (default: ~/img-output)
  IMG_TIMEOUT_MS                 generation timeout in ms (default: 600000)
  IMG_MAX_RETRIES                generation retry count (default: 2)
  IMG_DOWNLOAD_TIMEOUT_MS        generated-image download timeout (default: 120000)
  IMG_CHROME_PATH                Chrome/Chromium executable for html_to_image

Tools:
  generate_image_gpt_image      GPT Image generation (OpenAI Images API)
  edit_image_gpt_image          GPT Image editing (local absolute paths)
  generate_image_nano_banana    Nano Banana generation (Gemini generateContent)
  edit_image_nano_banana        Nano Banana editing (local absolute paths)
  crop_image                    Crop a pixel region
  resize_image                  Resize with cover/contain/fill/inside/outside
  rotate_image                  Rotate by angle / EXIF orientation
  convert_image                 Convert PNG/JPEG/WebP/AVIF/TIFF/GIF
  compress_image                Re-encode or hit a target file size
  get_image_info                Metadata and pixel statistics
  extract_palette               K-means color palette
  remove_background             Color-key background removal (transparent PNG/WebP)
  html_to_image                 Headless Chromium HTML/URL screenshot
  echarts_to_image              Server-side ECharts rendering (no browser)

Options:
  -h, --help      show this help
  -v, --version   show the version
`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(helpText());
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${SERVER_NAME} ${SERVER_VERSION}\n`);
    return;
  }

  for (const warning of legacyEnvWarnings()) {
    console.error(`[${SERVER_NAME}] ${warning}`);
  }

  let config: ServerConfig;
  try {
    config = loadConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[${SERVER_NAME}] ${message}`);
    process.exit(1);
  }

  const server = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const gptImage = config.gptImage.apiKey
    ? `GPT Image model: ${config.gptImage.model}`
    : "GPT Image disabled (no GPT_IMAGE_API_KEY)";
  const nanoBanana = config.nanoBanana.apiKey
    ? `Nano Banana model: ${config.nanoBanana.model}`
    : "Nano Banana disabled (no NANO_BANANA_API_KEY)";
  console.error(
    `[${SERVER_NAME}] v${SERVER_VERSION} ready (output: ${config.outputDir}, ${gptImage}, ${nanoBanana})`,
  );
}

main().catch((error: unknown) => {
  const message =
    error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`[${SERVER_NAME}] Fatal error: ${message}`);
  process.exit(1);
});
