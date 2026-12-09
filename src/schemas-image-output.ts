import { z } from "zod";

export const imageFileOutputSchema = z.object({
  path: z.string().describe("Absolute path of the saved image file."),
  file_name: z.string().describe("File name of the saved image."),
  format: z.enum(["png", "jpeg", "webp", "gif", "svg", "avif", "tiff"]),
  mime_type: z.string(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  bytes: z.number().int().nonnegative(),
  revised_prompt: z.string().optional(),
  source: z
    .enum(["b64_json", "url", "data_uri"])
    .describe("How the image was delivered by the API before it was saved."),
  url: z.string().optional(),
});

export const imageToolOutputSchema = z.object({
  model: z.string(),
  created: z
    .number()
    .int()
    .describe("Unix timestamp (in seconds) when the image was created."),
  size: z.string().optional(),
  quality: z.string().optional(),
  background: z.string().optional(),
  output_format: z
    .enum(["png", "jpeg", "webp", "gif", "svg", "avif", "tiff"])
    .optional(),
  images: z.array(imageFileOutputSchema).min(1),
  usage: z.record(z.string(), z.unknown()).optional(),
  svg_usage: z.record(z.string(), z.unknown()).optional(),
});

export type ImageFileOutput = z.infer<typeof imageFileOutputSchema>;
export type ImageToolOutput = z.infer<typeof imageToolOutputSchema>;
