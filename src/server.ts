import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "./config.js";
import { ImageProcessingService } from "./process-service.js";
import { RenderService } from "./render-service.js";
import { ImageService } from "./service.js";
import { registerTools } from "./tools.js";
import { SERVER_NAME, SERVER_VERSION } from "./version.js";

export function createServer(config: ServerConfig): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "IMG is a one-stop image toolkit. Generation tools (generate_image, edit_image) call the OpenAI Images API and require OPENAI_API_KEY. Local tools use sharp: crop_image, resize_image, rotate_image, convert_image, compress_image, get_image_info, extract_palette and remove_background. html_to_image renders with headless Chromium; echarts_to_image renders charts without a browser. All tools save to local disk and return absolute paths plus metadata; they never return image bytes. Local input paths must be absolute.",
    },
  );

  registerTools(server, {
    image: new ImageService(config),
    processing: new ImageProcessingService(config),
    render: new RenderService(config),
  });

  return server;
}
