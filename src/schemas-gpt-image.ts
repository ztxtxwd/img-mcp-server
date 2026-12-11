import { z } from "zod";
import { ToolInputError } from "./errors.js";
import { fileNameSchema, outputDirSchema } from "./schemas-common.js";

const qualitySchema = z
  .enum(["low", "medium", "high", "xhigh", "max", "auto"])
  .describe(
    "The quality of the image. 'auto' (default) selects the best quality for the model. GPT Image models support low, medium and high; gpt-image-2.5 and later also support xhigh and max.",
  );

const backgroundSchema = z
  .enum(["transparent", "opaque", "auto"])
  .describe(
    "Allows to set transparency for the background of the generated image(s). Must be one of transparent, opaque, or auto (default). When using transparent, set the output format to png or webp.",
  );

const outputFormatSchema = z
  .enum(["png", "webp", "jpeg", "gif", "svg"])
  .describe(
    "The format in which the image(s) are saved. This parameter is only supported for GPT image models. Defaults to png.",
  );

const sizeSchema = z
  .string()
  .regex(/^(?:auto|\d{1,5}x\d{1,5})$/, "size must be 'auto' or WIDTHxHEIGHT")
  .refine((value) => {
    if (value === "auto") return true;
    const [width, height] = value.split("x").map(Number);
    return width > 0 && height > 0;
  }, "size dimensions must be positive")
  .refine((value) => {
    if (value === "auto") return true;
    const [width, height] = value.split("x").map(Number);
    return width * 3 >= height && height * 3 >= width;
  }, "size aspect ratio must be between 1:3 and 3:1")
  .refine((value) => {
    if (value === "auto") return true;
    const [width, height] = value.split("x").map(Number);
    return (
      Math.max(width, height) <= 3840 && width * height <= 3840 * 2160
    );
  }, "size must not exceed 3840x2160 (longest edge at most 3840px, at most 8294400 pixels)")
  .describe(
    "The size of the image(s). Standard sizes are 1024x1024, 1536x1024 and 1024x1536; 'auto' lets the model choose. GPT Image 2.x models also accept arbitrary WIDTHxHEIGHT values (aspect ratio between 1:3 and 3:1, maximum 3840x2160); width and height that are not divisible by 16 are automatically rounded to the nearest multiple of 16. Defaults to auto.",
  );

/**
 * Round a WIDTHxHEIGHT size to the nearest multiple of 16, which GPT Image
 * 2.x requires for both dimensions. Halfway values round up, and results
 * below 16 are clamped to 16. "auto" and undefined pass through unchanged.
 * Throws ToolInputError if the rounded size violates the aspect-ratio or
 * maximum-resolution limits.
 */
export function normalizeGptImageSize(
  size: string | undefined,
): string | undefined {
  if (size === undefined || size === "auto") return size;
  const [rawWidth, rawHeight] = size.split("x").map(Number);
  if (
    !Number.isFinite(rawWidth) ||
    !Number.isFinite(rawHeight) ||
    rawWidth <= 0 ||
    rawHeight <= 0
  ) {
    throw new ToolInputError(
      "size must be 'auto' or positive WIDTHxHEIGHT.",
    );
  }
  const width = Math.max(16, Math.round(rawWidth / 16) * 16);
  const height = Math.max(16, Math.round(rawHeight / 16) * 16);
  if (width * 3 < height || height * 3 < width) {
    throw new ToolInputError(
      `size aspect ratio must be between 1:3 and 3:1; ${size} rounds to ${width}x${height}.`,
    );
  }
  if (Math.max(width, height) > 3840 || width * height > 3840 * 2160) {
    throw new ToolInputError(
      `size must not exceed 3840x2160; ${size} rounds to ${width}x${height}.`,
    );
  }
  return `${width}x${height}`;
}

const promptSchema = z
  .string()
  .min(1)
  .max(32_000)
  .describe(
    "A text description of the desired image(s). The maximum length is 32000 characters.",
  );

const modelSchema = z
  .string()
  .min(1)
  .describe(
    "The GPT Image model to use, for example gpt-image-2.6-sunburst or gpt-image-2.6-flare. Defaults to GPT_IMAGE_MODEL, or gpt-image-2.6-sunburst.",
  );

const nSchema = z
  .number()
  .int()
  .min(1)
  .max(10)
  .describe("The number of images to generate. Must be between 1 and 10.");

const outputCompressionSchema = z
  .number()
  .int()
  .min(0)
  .max(100)
  .describe(
    "The compression level (0-100%) for the generated images. Only supported for webp or jpeg output, and defaults to 100.",
  );

const safetyIdentifierSchema = z
  .string()
  .min(1)
  .describe(
    "A stable identifier for an end user in your organization, used for safety monitoring and abuse detection. Hash a username or email address to avoid sending identifying information. Takes precedence over the deprecated user parameter.",
  );

const userSchema = z
  .string()
  .min(1)
  .describe(
    "Deprecated: use safety_identifier instead. Kept for backward compatibility and used when safety_identifier is omitted.",
  );

const svgReasoningSchema = z
  .object({
    effort: z
      .enum(["none", "minimal", "low", "medium", "high", "xhigh", "max"])
      .optional()
      .describe(
        "Reasoning effort for the SVG author. Uses the author model's default when omitted.",
      ),
  })
  .strict()
  .describe("Reasoning settings for the SVG author.");

const complexitySchema = z
  .enum(["low", "medium", "high"])
  .describe(
    "Computation spent planning the image, independently of rendering quality. Uses the model's configured default when omitted. For SVG output, controls the reference image rather than the SVG author's reasoning.",
  );

const frameCountSchema = z
  .number()
  .int()
  .min(2)
  .max(16)
  .describe(
    "Number of frames for GIF output (2-16). Defaults to 9. Only valid with output_format=gif.",
  );

const frameDurationSchema = z
  .number()
  .int()
  .min(0)
  .max(655_350)
  .describe(
    "Delay per GIF frame in milliseconds. Defaults to 200. Only valid with output_format=gif.",
  );

const generateSvgSchema = z
  .object({
    model: z
      .string()
      .min(1)
      .describe(
        "Model used to author the SVG. Required when SVG model selection is enabled.",
      ),
    reasoning: svgReasoningSchema.optional(),
  })
  .strict()
  .describe(
    "Selects the model and reasoning effort used to author SVG output. Requires output_format=svg. SVG generation requires n=1 and does not support streaming, partial images, prompt rewriting, or output compression.",
  );

const editSvgSchema = z
  .object({
    model: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Model used to author the SVG. Supply it when SVG model selection is enabled; otherwise omit the svg object.",
      ),
    reasoning: svgReasoningSchema.optional(),
  })
  .strict()
  .describe(
    "Selects the author model and reasoning effort for output_format=svg. SVG output requires n=1 and cannot use streaming, partial images, or output compression.",
  );

export const gptImageGenerateInputSchema = z
  .object({
    prompt: promptSchema,
    model: modelSchema.optional(),
    n: nSchema.optional(),
    size: sizeSchema.optional(),
    quality: qualitySchema.optional(),
    background: backgroundSchema.optional(),
    output_format: outputFormatSchema.optional(),
    output_compression: outputCompressionSchema.optional(),
    moderation: z
      .enum(["low", "auto"])
      .optional()
      .describe(
        "Content-moderation level for images generated by GPT Image models. 'low' applies less restrictive filtering; 'auto' is the default.",
      ),
    complexity: complexitySchema.optional(),
    frame_count: frameCountSchema.optional(),
    frame_duration_ms: frameDurationSchema.optional(),
    safety_identifier: safetyIdentifierSchema.optional(),
    user: userSchema.optional(),
    svg: generateSvgSchema.optional(),
    output_dir: outputDirSchema.optional(),
    file_name: fileNameSchema.optional(),
  })
  .strict();

const imagePathSchema = z
  .string()
  .min(1)
  .describe(
    "Local absolute path to an image file (PNG, JPEG or WebP, under 50 MB).",
  );

export const gptImageEditInputSchema = z
  .object({
    image: z
      .union([imagePathSchema, z.array(imagePathSchema).min(1).max(16)])
      .describe(
        "The image(s) to edit: one absolute local path, or an array of up to 16 absolute local paths. Each image must be PNG, JPEG or WebP and under 50 MB.",
      ),
    prompt: promptSchema,
    mask: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Local absolute path to a PNG mask under 4 MB. Fully transparent areas (alpha zero) indicate where the first image should be edited. Must have the same dimensions as the first image. Cannot be combined with markup.",
      ),
    markup: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Local absolute path to a transparent PNG overlaid on the first image to guide the edit. Must match the image's dimensions and contain transparent pixels. Cannot be combined with mask. Supported by GPT Image 2.5 and later.",
      ),
    model: modelSchema.optional(),
    n: nSchema.optional(),
    size: sizeSchema.optional(),
    quality: qualitySchema.optional(),
    background: backgroundSchema.optional(),
    input_fidelity: z
      .enum(["high", "low"])
      .optional()
      .describe(
        "How much effort the model spends matching the style and features, especially faces, of input images. Supported on gpt-image-1.5; omit for gpt-image-2. Defaults to low on supported models.",
      ),
    output_format: outputFormatSchema.optional(),
    output_compression: outputCompressionSchema.optional(),
    complexity: complexitySchema.optional(),
    frame_count: frameCountSchema.optional(),
    frame_duration_ms: frameDurationSchema.optional(),
    safety_identifier: safetyIdentifierSchema.optional(),
    user: userSchema.optional(),
    svg: editSvgSchema.optional(),
    output_dir: outputDirSchema.optional(),
    file_name: fileNameSchema.optional(),
  })
  .strict();

export type GptImageGenerateInput = z.infer<
  typeof gptImageGenerateInputSchema
>;
export type GptImageEditInput = z.infer<typeof gptImageEditInputSchema>;
