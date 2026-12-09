import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "./config.js";
import { ImageProcessingService } from "./process-service.js";
import { createImageProviders } from "./providers/registry.js";
import { RenderService } from "./render-service.js";
import { registerTools } from "./tools.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

export function createServer(config: ServerConfig): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "IMG is a one-stop image toolkit. Image generation is provider-based and symmetric: generate_image_gpt_image and edit_image_gpt_image use GPT Image through the OpenAI Images API and require GPT_IMAGE_API_KEY; generate_image_nano_banana and edit_image_nano_banana use Google's Nano Banana model through the Gemini generateContent API and require NANO_BANANA_API_KEY. Local tools use sharp: crop_image, resize_image, rotate_image, convert_image, compress_image, get_image_info, extract_palette and remove_background. html_to_image renders with headless Chromium; echarts_to_image renders charts without a browser. All tools save to local disk and return absolute paths plus metadata; they never return image bytes. Local input paths must be absolute.",
    },
  );

  registerTools(server, {
    providers: createImageProviders(config),
    processing: new ImageProcessingService(config),
    render: new RenderService(config),
  });

  return server;
}
