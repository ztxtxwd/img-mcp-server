import { existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { EChartsOption } from "echarts";
import type { ServerConfig } from "./config.js";
import { ToolInputError } from "./errors.js";
import {
  saveEncodedImage,
  saveSvgImage,
  type EncodeOptions,
} from "./image-ops.js";
import { prepareOutput } from "./output.js";
import type { RenderResultOutput } from "./schemas-common.js";
import type {
  EchartsToImageInput,
  HtmlToImageInput,
} from "./schemas-render.js";

let customThemeCounter = 0;

function systemBrowserCandidates(): string[] {
  const candidates = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];

  const programFiles = process.env["PROGRAMFILES"];
  if (programFiles) {
    candidates.push(
      path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
    );
  }

  const programFilesX86 = process.env["PROGRAMFILES(X86)"];
  if (programFilesX86) {
    candidates.push(
      path.join(
        programFilesX86,
        "Google",
        "Chrome",
        "Application",
        "chrome.exe",
      ),
    );
  }

  const localAppData = process.env["LOCALAPPDATA"];
  if (localAppData) {
    candidates.push(
      path.join(
        localAppData,
        "Google",
        "Chrome",
        "Application",
        "chrome.exe",
      ),
    );
  }

  return candidates;
}

async function findBrowserExecutable(
  configuredPath: string | undefined,
): Promise<string> {
  if (configuredPath) {
    if (!existsSync(configuredPath)) {
      throw new ToolInputError(
        `IMG_CHROME_PATH does not exist: ${configuredPath}`,
      );
    }
    return configuredPath;
  }

  const { chromium } = await import("playwright-core");
  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) return bundled;
  } catch {
    // No browser installed for playwright-core; fall through to system Chrome.
  }

  for (const candidate of systemBrowserCandidates()) {
    if (existsSync(candidate)) return candidate;
  }

  throw new ToolInputError(
    "No Chrome/Chromium executable found for html_to_image. Install Google Chrome/Chromium, set IMG_CHROME_PATH to the executable, or run `npx playwright install chromium`.",
  );
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function injectBaseUrl(html: string, baseUrl: string): string {
  const tag = `<base href="${escapeHtmlAttribute(baseUrl)}">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (match) => `${match}\n${tag}`);
  }
  return `<head>${tag}</head>${html}`;
}

function validateHttpUrl(value: string, label: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ToolInputError(`${label} must be a valid URL.`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ToolInputError(`${label} must use http or https.`);
  }
  return url;
}

function parseEchartsOption(
  option: Record<string, unknown> | string,
): Record<string, unknown> {
  if (typeof option !== "string") return option;

  let parsed: unknown;
  try {
    parsed = JSON.parse(option);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ToolInputError(`option is not valid JSON: ${message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ToolInputError("option must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

export class RenderService {
  constructor(private readonly config: ServerConfig) {}

  async htmlToImage(input: HtmlToImageInput): Promise<RenderResultOutput> {
    if (input.url) {
      validateHttpUrl(input.url, "url");
    }
    if (input.base_url) {
      validateHttpUrl(input.base_url, "base_url");
    }

    const output = await prepareOutput(input, this.config.outputDir);
    const executablePath = await findBrowserExecutable(this.config.chromePath);
    const { chromium } = await import("playwright-core");

    const browser = await chromium
      .launch({
        executablePath,
        headless: true,
        chromiumSandbox: false,
        args: [
          ...(typeof process.getuid === "function" && process.getuid() === 0
            ? ["--no-sandbox"]
            : []),
          "--disable-dev-shm-usage",
          "--hide-scrollbars",
          "--force-color-profile=srgb",
        ],
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Failed to launch Chromium for html_to_image (${executablePath}): ${message}`,
        );
      });

    try {
      const page = await browser.newPage({
        viewport: { width: input.width, height: input.height },
        deviceScaleFactor: input.device_scale_factor,
      });
      page.setDefaultTimeout(input.timeout_ms);

      const navigationOptions = {
        waitUntil: input.wait_until,
        timeout: input.timeout_ms,
      };

      if (input.url) {
        await page.goto(input.url, navigationOptions);
      } else {
        const html = input.base_url
          ? injectBaseUrl(input.html as string, input.base_url)
          : (input.html as string);
        await page.setContent(html, navigationOptions);
      }

      if (input.background) {
        const color = JSON.stringify(input.background);
        await page.evaluate(
          `(() => { const color = ${color}; document.documentElement.style.backgroundColor = color; if (document.body) document.body.style.backgroundColor = color; })()`,
        );
      }

      let fontTimer: NodeJS.Timeout | undefined;
      await Promise.race([
        page
          .evaluate("document.fonts ? document.fonts.ready.then(() => true) : true")
          .catch(() => undefined),
        new Promise<void>((resolve) => {
          fontTimer = setTimeout(resolve, 5_000);
          fontTimer.unref();
        }),
      ]);
      if (fontTimer) clearTimeout(fontTimer);

      if (input.wait_ms > 0) {
        await page.waitForTimeout(input.wait_ms);
      }

      const omitBackground =
        input.background?.trim().toLowerCase() === "transparent";
      let screenshot: Buffer;
      if (input.selector) {
        const locator = page.locator(input.selector).first();
        await locator.waitFor({ state: "visible", timeout: input.timeout_ms });
        screenshot = await locator.screenshot({
          type: "png",
          animations: "disabled",
          omitBackground,
        });
      } else {
        screenshot = await page.screenshot({
          type: "png",
          fullPage: input.full_page,
          animations: "disabled",
          omitBackground,
        });
      }

      const options: EncodeOptions = {
        format: input.output_format,
        quality: input.quality,
        lossless: input.lossless,
        compressionLevel: input.compression_level,
        background: input.background,
      };
      const saved = await saveEncodedImage(
        sharp(screenshot, { failOn: "none" }),
        options,
        output,
      );

      return {
        operation: "html_to_image",
        image: saved.artifact,
        details: {
          engine: "chromium",
          browser_path: executablePath,
          mode: input.url ? "url" : "html",
          viewport_width: input.width,
          viewport_height: input.height,
          device_scale_factor: input.device_scale_factor,
          full_page: input.full_page,
          selector: input.selector ?? null,
          wait_until: input.wait_until,
          wait_ms: input.wait_ms,
        },
      };
    } finally {
      await browser.close().catch(() => {});
    }
  }

  async echartsToImage(input: EchartsToImageInput): Promise<RenderResultOutput> {
    const option = parseEchartsOption(input.option);
    const output = await prepareOutput(input, this.config.outputDir);
    const echarts = await import("echarts");

    let theme: string | undefined;
    if (typeof input.theme === "string") {
      theme = input.theme;
    } else if (input.theme) {
      customThemeCounter += 1;
      theme = `img-custom-${customThemeCounter}`;
      echarts.registerTheme(theme, input.theme);
    }

    const chartBackground = input.background ?? option.backgroundColor ?? "#ffffff";
    const flattenBackground =
      typeof chartBackground === "string" ? chartBackground : "#ffffff";

    const chart = echarts.init(null, theme, {
      renderer: "svg",
      ssr: true,
      width: input.width,
      height: input.height,
    });

    try {
      chart.setOption(
        {
          ...option,
          animation: false,
          backgroundColor: chartBackground,
        } as EChartsOption,
        { notMerge: true },
      );

      const svg = chart.renderToSVGString();

      if (input.output_format === "svg") {
        const image = await saveSvgImage(
          svg,
          input.width,
          input.height,
          output,
        );
        return {
          operation: "echarts_to_image",
          image,
          details: {
            engine: "echarts-ssr",
            width: input.width,
            height: input.height,
            scale: 1,
            background: chartBackground,
            theme: theme ?? "default",
            output_format: "svg",
          },
        };
      }

      const saved = await saveEncodedImage(
        sharp(Buffer.from(svg, "utf8"), {
          density: 72 * input.scale,
          failOn: "none",
        }),
        {
          format: input.output_format,
          quality: input.quality,
          lossless: input.lossless,
          compressionLevel: input.compression_level,
          background: flattenBackground,
        },
        output,
      );

      return {
        operation: "echarts_to_image",
        image: saved.artifact,
        details: {
          engine: "echarts-ssr",
          width: input.width,
          height: input.height,
          scale: input.scale,
          background: chartBackground,
          theme: theme ?? "default",
        },
      };
    } finally {
      chart.dispose();
    }
  }
}
