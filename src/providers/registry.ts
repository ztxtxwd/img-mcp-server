import type { ServerConfig } from "../config.js";
import { GptImageProvider } from "./gpt-image.js";
import { NanoBananaProvider } from "./nano-banana.js";
import type { ImageProvider, ProviderRuntimeConfig } from "./types.js";

/**
 * Build every configured image provider. Providers are peers: the order here
 * only controls tool registration order, not capability or priority.
 */
export function createImageProviders(config: ServerConfig): ImageProvider[] {
  const runtime: ProviderRuntimeConfig = {
    outputDir: config.outputDir,
    timeoutMs: config.timeoutMs,
    maxRetries: config.maxRetries,
    downloadTimeoutMs: config.downloadTimeoutMs,
  };

  return [
    new GptImageProvider(config.gptImage, runtime),
    new NanoBananaProvider(config.nanoBanana, runtime),
  ];
}
