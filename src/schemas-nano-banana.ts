import { z } from "zod";
import { fileNameSchema, outputDirSchema } from "./schemas-common.js";

const promptSchema = z
  .string()
  .min(1)
  .max(32_000)
  .describe(
    "A text description of the desired image(s), up to 32000 characters.",
  );

const aspectRatioSchema = z
  .string()
  .regex(
    /^(?:auto|\d{1,2}:\d{1,2})$/,
    "aspect_ratio must be 'auto' or WIDTH:HEIGHT (for example 16:9)",
  )
  .refine(
    (value) =>
      value === "auto" || value.split(":").every((part) => Number(part) > 0),
    "aspect_ratio values must be positive",
  )
  .describe(
    "Aspect ratio hint sent to the model as generationConfig.imageConfig.aspectRatio. Common values for Nano Banana 3: 1:1, 2:3, 3:2, 3:4, 4:3, 4:5, 5:4, 9:16, 16:9, 21:9. Use 'auto' or omit it to let the model choose.",
  );

const imageSizeSchema = z
  .enum(["1K", "2K", "4K"])
  .describe(
    "Output resolution hint sent as generationConfig.imageConfig.imageSize. Support depends on the model and gateway; omit to use the model's default (usually 1K).",
  );

const imagePathSchema = z
  .string()
  .min(1)
  .describe(
    "Local absolute path to a reference image (PNG, JPEG or WebP, under 20 MB).",
  );

const nanoBananaCommonFields = {
  aspect_ratio: aspectRatioSchema.optional(),
  image_size: imageSizeSchema.optional(),
  output_dir: outputDirSchema.optional(),
  file_name: fileNameSchema.optional(),
};

export const nanoBananaGenerateInputSchema = z
  .object({
    prompt: promptSchema,
    ...nanoBananaCommonFields,
  })
  .strict();

export const nanoBananaEditInputSchema = z
  .object({
    image: z
      .union([imagePathSchema, z.array(imagePathSchema).min(1).max(14)])
      .describe(
        "The reference image(s) to edit, combine or extend: one absolute local path, or an array of up to 14 absolute local paths. Each image must be PNG, JPEG or WebP and under 20 MB. Put the instruction in prompt.",
      ),
    prompt: promptSchema,
    ...nanoBananaCommonFields,
  })
  .strict();

export type NanoBananaGenerateInput = z.infer<
  typeof nanoBananaGenerateInputSchema
>;
export type NanoBananaEditInput = z.infer<typeof nanoBananaEditInputSchema>;
