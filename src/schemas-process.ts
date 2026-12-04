import { z } from "zod";
import {
  compressionLevelOptionSchema,
  cssColorSchema,
  fileNameSchema,
  hexColorSchema,
  localImagePathSchema,
  localOutputFormatSchema,
  losslessOptionSchema,
  outputDirSchema,
  qualityOptionSchema,
} from "./schemas-common.js";

const encodingShape = {
  quality: qualityOptionSchema,
  lossless: losslessOptionSchema,
  compression_level: compressionLevelOptionSchema,
  background: cssColorSchema,
  output_dir: outputDirSchema.optional(),
  file_name: fileNameSchema.optional(),
};

const outputShape = {
  output_format: localOutputFormatSchema.optional(),
  ...encodingShape,
};

export const cropInputSchema = z
  .object({
    image: localImagePathSchema,
    left: z
      .number()
      .int()
      .min(0)
      .describe("Zero-based x offset of the crop region."),
    top: z
      .number()
      .int()
      .min(0)
      .describe("Zero-based y offset of the crop region."),
    width: z.number().int().min(1).describe("Crop width in pixels."),
    height: z.number().int().min(1).describe("Crop height in pixels."),
    ...outputShape,
  })
  .strict();

export const resizeInputSchema = z
  .object({
    image: localImagePathSchema,
    width: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("Target width in pixels. At least one of width/height is required."),
    height: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("Target height in pixels. At least one of width/height is required."),
    fit: z
      .enum(["cover", "contain", "fill", "inside", "outside"])
      .optional()
      .describe(
        "How the image fits the target box. Defaults to cover. Use contain to letterbox, inside to preserve aspect ratio without cropping, or fill to stretch.",
      ),
    position: z
      .enum([
        "centre",
        "top",
        "right",
        "bottom",
        "left",
        "top-left",
        "top-right",
        "bottom-left",
        "bottom-right",
        "entropy",
        "attention",
      ])
      .optional()
      .describe("Crop position/gravity when fit is cover or contain."),
    without_enlargement: z
      .boolean()
      .optional()
      .describe("Do not enlarge images that are already smaller than the target."),
    kernel: z
      .enum([
        "nearest",
        "linear",
        "cubic",
        "mitchell",
        "lanczos2",
        "lanczos3",
        "mks2013",
        "mks2021",
      ])
      .optional()
      .describe("Resampling kernel. Defaults to lanczos3."),
    ...outputShape,
  })
  .strict()
  .refine((value) => value.width !== undefined || value.height !== undefined, {
    message: "at least one of width or height is required",
    path: ["width"],
  });

export const rotateInputSchema = z
  .object({
    image: localImagePathSchema,
    angle: z
      .number()
      .min(-360_000)
      .max(360_000)
      .optional()
      .describe(
        "Rotation angle in degrees, clockwise for positive values. If omitted, only EXIF auto-orientation is applied.",
      ),
    auto_orient: z
      .boolean()
      .default(true)
      .describe(
        "Apply EXIF orientation before rotating. Defaults to true.",
      ),
    ...outputShape,
  })
  .strict()
  .refine((value) => value.angle !== undefined || value.auto_orient, {
    message: "angle is required when auto_orient is false",
    path: ["angle"],
  });

export const convertInputSchema = z
  .object({
    image: localImagePathSchema,
    output_format: localOutputFormatSchema,
    ...encodingShape,
  })
  .strict();

export const compressInputSchema = z
  .object({
    image: localImagePathSchema,
    output_format: localOutputFormatSchema
      .optional()
      .describe(
        "Output format. Defaults to the input format (SVG input becomes PNG).",
      ),
    quality: qualityOptionSchema,
    lossless: losslessOptionSchema,
    compression_level: compressionLevelOptionSchema,
    target_size_bytes: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        "Target maximum file size in bytes. Supported for JPEG, WebP and AVIF; quality is then chosen automatically. Returns the smallest attempt if the target cannot be reached.",
      ),
    background: cssColorSchema,
    output_dir: outputDirSchema.optional(),
    file_name: fileNameSchema.optional(),
  })
  .strict();

export const imageInfoInputSchema = z
  .object({
    image: localImagePathSchema,
    include_stats: z
      .boolean()
      .default(true)
      .describe(
        "Include pixel statistics (dominant/average color, opacity, entropy, sharpness).",
      ),
  })
  .strict();

export const paletteInputSchema = z
  .object({
    image: localImagePathSchema,
    color_count: z
      .number()
      .int()
      .min(2)
      .max(32)
      .default(8)
      .describe("Number of palette colors to extract (2-32). Defaults to 8."),
  })
  .strict();

export const removeBackgroundInputSchema = z
  .object({
    image: localImagePathSchema,
    background_color: hexColorSchema
      .optional()
      .describe(
        "Background color to remove. If omitted, it is estimated from the image border.",
      ),
    tolerance: z
      .number()
      .min(0)
      .max(100)
      .default(12)
      .describe(
        "Color-distance tolerance (0-100). Higher removes more shades close to the background.",
      ),
    feather: z
      .number()
      .min(0)
      .max(50)
      .default(1.5)
      .describe(
        "Soft-edge width in the same 0-100 color-distance scale. 0 gives a hard edge.",
      ),
    despill: z
      .boolean()
      .default(false)
      .describe(
        "Remove background-color spill from semi-transparent edge pixels.",
      ),
    output_format: z
      .enum(["png", "webp"])
      .default("png")
      .describe("Output format; PNG or WebP keep the transparency."),
    quality: qualityOptionSchema,
    lossless: losslessOptionSchema,
    output_dir: outputDirSchema.optional(),
    file_name: fileNameSchema.optional(),
  })
  .strict();

export type CropInput = z.infer<typeof cropInputSchema>;
export type ResizeInput = z.infer<typeof resizeInputSchema>;
export type RotateInput = z.infer<typeof rotateInputSchema>;
export type ConvertInput = z.infer<typeof convertInputSchema>;
export type CompressInput = z.infer<typeof compressInputSchema>;
export type ImageInfoInput = z.infer<typeof imageInfoInputSchema>;
export type PaletteInput = z.infer<typeof paletteInputSchema>;
export type RemoveBackgroundInput = z.infer<typeof removeBackgroundInputSchema>;
