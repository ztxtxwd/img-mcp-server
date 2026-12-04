import { z } from "zod";
import {
  compressionLevelOptionSchema,
  fileNameSchema,
  localOutputFormatSchema,
  losslessOptionSchema,
  outputDirSchema,
  qualityOptionSchema,
} from "./schemas-common.js";

export const htmlToImageInputSchema = z
  .object({
    html: z
      .string()
      .min(1)
      .optional()
      .describe(
        "HTML document or fragment to render. Mutually exclusive with url.",
      ),
    url: z
      .string()
      .min(1)
      .optional()
      .describe(
        "HTTP(S) page URL to screenshot. Mutually exclusive with html.",
      ),
    selector: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Optional CSS selector. When provided, only the first matching element is captured.",
      ),
    width: z
      .number()
      .int()
      .min(16)
      .max(10_000)
      .default(1280)
      .describe("Viewport width in CSS pixels. Defaults to 1280."),
    height: z
      .number()
      .int()
      .min(16)
      .max(10_000)
      .default(800)
      .describe("Viewport height in CSS pixels. Defaults to 800."),
    full_page: z
      .boolean()
      .default(false)
      .describe("Capture the full scrollable page instead of the viewport."),
    device_scale_factor: z
      .number()
      .min(1)
      .max(4)
      .default(1)
      .describe("Device pixel ratio; 2 renders at twice the pixel dimensions."),
    wait_until: z
      .enum(["load", "domcontentloaded", "networkidle"])
      .default("load")
      .describe("Navigation readiness state. Defaults to load."),
    wait_ms: z
      .number()
      .int()
      .min(0)
      .max(30_000)
      .default(0)
      .describe("Extra delay before capture, in milliseconds."),
    timeout_ms: z
      .number()
      .int()
      .min(1_000)
      .max(120_000)
      .default(30_000)
      .describe("Navigation and selector timeout in milliseconds."),
    base_url: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Base URL used to resolve relative resources in an HTML string.",
      ),
    background: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Page background color applied before capture, for example #ffffff. By default the page's own background is kept; JPEG output is flattened onto white unless specified.",
      ),
    output_format: localOutputFormatSchema
      .default("png")
      .describe("Output format. Defaults to PNG."),
    quality: qualityOptionSchema,
    lossless: losslessOptionSchema,
    compression_level: compressionLevelOptionSchema,
    output_dir: outputDirSchema.optional(),
    file_name: fileNameSchema.optional(),
  })
  .strict()
  .refine(
    (value) => (value.html !== undefined) !== (value.url !== undefined),
    {
      message: "provide exactly one of html or url",
      path: ["html"],
    },
  );

export const echartsToImageInputSchema = z
  .object({
    option: z
      .union([
        z.record(z.string(), z.unknown()),
        z.string().min(1),
      ])
      .describe(
        "ECharts option object (the setOption payload). A JSON string is also accepted.",
      ),
    width: z
      .number()
      .int()
      .min(100)
      .max(8_000)
      .default(1000)
      .describe("Chart width in CSS pixels. Defaults to 1000."),
    height: z
      .number()
      .int()
      .min(100)
      .max(8_000)
      .default(600)
      .describe("Chart height in CSS pixels. Defaults to 600."),
    theme: z
      .union([z.string().min(1), z.record(z.string(), z.unknown())])
      .optional()
      .describe(
        "Built-in theme name (for example dark) or an ECharts theme object.",
      ),
    background: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Chart background color. Defaults to option.backgroundColor, or white. Use transparent for an alpha background.",
      ),
    scale: z
      .number()
      .min(1)
      .max(4)
      .default(1)
      .describe(
        "Raster scale. 2 renders a 2x resolution image. Ignored for SVG output.",
      ),
    output_format: z
      .enum(["png", "jpeg", "webp", "avif", "svg"])
      .default("png")
      .describe("Output format. Defaults to PNG."),
    quality: qualityOptionSchema,
    lossless: losslessOptionSchema,
    compression_level: compressionLevelOptionSchema,
    output_dir: outputDirSchema.optional(),
    file_name: fileNameSchema.optional(),
  })
  .strict();

export type HtmlToImageInput = z.infer<typeof htmlToImageInputSchema>;
export type EchartsToImageInput = z.infer<typeof echartsToImageInputSchema>;
