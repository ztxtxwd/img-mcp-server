import { z } from "zod";

export const outputDirSchema = z
  .string()
  .min(1)
  .describe(
    "Absolute directory where the output file is saved. Defaults to IMG_OUTPUT_DIR, or ~/img-output. The directory is created automatically.",
  );

export const fileNameSchema = z
  .string()
  .min(1)
  .describe(
    "Optional base file name; path separators are not allowed. The actual image format determines the extension. When multiple outputs are produced, -1, -2, ... suffixes are appended. Existing files are never overwritten.",
  );

export const localImagePathSchema = z
  .string()
  .min(1)
  .describe(
    "Absolute path to a local image on the machine running this MCP server.",
  );

export const localOutputFormatSchema = z
  .enum(["png", "jpeg", "webp", "avif", "tiff", "gif"])
  .describe(
    "Output image format. PNG, JPEG, WebP, AVIF, TIFF and GIF are supported.",
  );

export const qualityOptionSchema = z
  .number()
  .int()
  .min(1)
  .max(100)
  .describe(
    "Encoder quality (1-100). Applies to JPEG, WebP, AVIF and TIFF output.",
  )
  .optional();

export const losslessOptionSchema = z
  .boolean()
  .describe("Use lossless encoding where supported (WebP and AVIF).")
  .optional();

export const compressionLevelOptionSchema = z
  .number()
  .int()
  .min(0)
  .max(9)
  .describe("PNG compression level (0-9); higher is smaller and slower.")
  .optional();

export const cssColorSchema = z
  .string()
  .min(1)
  .describe(
    "CSS color used as the background, for example #ffffff or transparent.",
  )
  .optional();

export const hexColorSchema = z
  .string()
  .regex(
    /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
    "must be a hex color such as #ffffff",
  )
  .describe("Hex color, for example #ffffff.");

export const imageArtifactSchema = z.object({
  path: z.string().describe("Absolute path of the image file."),
  file_name: z.string(),
  format: z.enum(["png", "jpeg", "webp", "gif", "svg", "avif", "tiff"]),
  mime_type: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  bytes: z.number().int().nonnegative(),
});

export const processResultSchema = z.object({
  operation: z.string(),
  source: imageArtifactSchema,
  image: imageArtifactSchema,
  details: z.record(z.string(), z.unknown()).optional(),
});

export const imageInfoResultSchema = z.object({
  operation: z.literal("image_info"),
  source: imageArtifactSchema,
  metadata: z.record(z.string(), z.unknown()),
});

export const paletteColorSchema = z.object({
  hex: z.string(),
  rgb: z.object({
    r: z.number().int().min(0).max(255),
    g: z.number().int().min(0).max(255),
    b: z.number().int().min(0).max(255),
  }),
  percentage: z.number().min(0).max(100),
});

export const paletteResultSchema = z.object({
  operation: z.literal("extract_palette"),
  source: imageArtifactSchema,
  colors: z.array(paletteColorSchema).min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const renderResultSchema = z.object({
  operation: z.string(),
  image: imageArtifactSchema,
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ImageArtifactOutput = z.infer<typeof imageArtifactSchema>;
export type ProcessResultOutput = z.infer<typeof processResultSchema>;
export type ImageInfoResultOutput = z.infer<typeof imageInfoResultSchema>;
export type PaletteResultOutput = z.infer<typeof paletteResultSchema>;
export type RenderResultOutput = z.infer<typeof renderResultSchema>;
