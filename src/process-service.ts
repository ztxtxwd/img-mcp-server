import sharp from "sharp";
import type { OutputInfo, Sharp } from "sharp";
import type { ServerConfig } from "./config.js";
import { ToolInputError } from "./errors.js";
import {
  createPipeline,
  encodePipeline,
  extractPalette,
  getImageInfo,
  readLocalImage,
  removeBackgroundPixels,
  resolveOutputFormat,
  saveEncodedImage,
  saveImageBuffer,
  type EncodeOptions,
  type LocalOutputFormat,
} from "./image-ops.js";
import { prepareOutput } from "./output.js";
import type {
  ImageInfoResultOutput,
  PaletteResultOutput,
  ProcessResultOutput,
} from "./schemas-common.js";
import type {
  CompressInput,
  ConvertInput,
  CropInput,
  ImageInfoInput,
  PaletteInput,
  RemoveBackgroundInput,
  ResizeInput,
  RotateInput,
} from "./schemas-process.js";

interface EncodingInput {
  quality?: number;
  lossless?: boolean;
  compression_level?: number;
  background?: string;
}

function buildEncodeOptions(
  input: EncodingInput,
  format: LocalOutputFormat,
  defaultQuality?: number,
): EncodeOptions {
  return {
    format,
    quality: input.quality ?? defaultQuality,
    lossless: input.lossless,
    compressionLevel: input.compression_level,
    background: input.background,
  };
}

function compressionDefaultQuality(format: LocalOutputFormat): number | undefined {
  switch (format) {
    case "jpeg":
    case "webp":
      return 80;
    case "avif":
      return 50;
    default:
      return undefined;
  }
}

export class ImageProcessingService {
  constructor(private readonly config: ServerConfig) {}

  async crop(input: CropInput): Promise<ProcessResultOutput> {
    const source = await readLocalImage(input.image);
    if (source.width === undefined || source.height === undefined) {
      throw new ToolInputError(
        "Cannot determine this image's dimensions, so it cannot be cropped by pixel region.",
      );
    }
    if (
      input.left + input.width > source.width ||
      input.top + input.height > source.height
    ) {
      throw new ToolInputError(
        `Crop region ${input.width}x${input.height}+${input.left}+${input.top} exceeds image bounds ${source.width}x${source.height}.`,
      );
    }

    const output = await prepareOutput(input, this.config.outputDir);
    const format = resolveOutputFormat(
      input.output_format,
      source.artifact.format,
    );
    const saved = await saveEncodedImage(
      createPipeline(input.image).extract({
        left: input.left,
        top: input.top,
        width: input.width,
        height: input.height,
      }),
      buildEncodeOptions(input, format),
      output,
    );

    return {
      operation: "crop_image",
      source: source.artifact,
      image: saved.artifact,
      details: {
        left: input.left,
        top: input.top,
        width: input.width,
        height: input.height,
        source_width: source.width,
        source_height: source.height,
      },
    };
  }

  async resize(input: ResizeInput): Promise<ProcessResultOutput> {
    const source = await readLocalImage(input.image);
    const output = await prepareOutput(input, this.config.outputDir);
    const format = resolveOutputFormat(
      input.output_format,
      source.artifact.format,
    );

    const pipeline = createPipeline(input.image).resize({
      width: input.width,
      height: input.height,
      fit: input.fit,
      position: input.position,
      background: input.background,
      withoutEnlargement: input.without_enlargement,
      kernel: input.kernel,
    });
    const saved = await saveEncodedImage(
      pipeline,
      buildEncodeOptions(input, format),
      output,
    );

    return {
      operation: "resize_image",
      source: source.artifact,
      image: saved.artifact,
      details: {
        requested_width: input.width,
        requested_height: input.height,
        fit: input.fit ?? "cover",
        without_enlargement: input.without_enlargement ?? false,
      },
    };
  }

  async rotate(input: RotateInput): Promise<ProcessResultOutput> {
    const source = await readLocalImage(input.image);
    const output = await prepareOutput(input, this.config.outputDir);
    const format = resolveOutputFormat(
      input.output_format,
      source.artifact.format,
    );

    let pipeline = createPipeline(input.image, input.auto_orient);
    if (input.angle !== undefined) {
      pipeline = pipeline.rotate(
        input.angle,
        input.background ? { background: input.background } : undefined,
      );
    }

    const saved = await saveEncodedImage(
      pipeline,
      buildEncodeOptions(input, format),
      output,
    );

    return {
      operation: "rotate_image",
      source: source.artifact,
      image: saved.artifact,
      details: {
        angle: input.angle ?? 0,
        auto_orient: input.auto_orient,
      },
    };
  }

  async convert(input: ConvertInput): Promise<ProcessResultOutput> {
    const source = await readLocalImage(input.image);
    const output = await prepareOutput(input, this.config.outputDir);
    const format = input.output_format;

    const saved = await saveEncodedImage(
      createPipeline(input.image),
      buildEncodeOptions(input, format),
      output,
    );

    return {
      operation: "convert_image",
      source: source.artifact,
      image: saved.artifact,
      details: {
        source_format: source.artifact.format,
        output_format: saved.artifact.format,
      },
    };
  }

  async compress(input: CompressInput): Promise<ProcessResultOutput> {
    const source = await readLocalImage(input.image);
    const output = await prepareOutput(input, this.config.outputDir);
    const format = resolveOutputFormat(
      input.output_format,
      source.artifact.format,
    );

    if (input.target_size_bytes !== undefined) {
      return this.compressToTarget(input, source, output, format);
    }

    const saved = await saveEncodedImage(
      createPipeline(input.image),
      buildEncodeOptions(
        input,
        format,
        compressionDefaultQuality(format),
      ),
      output,
    );

    return {
      operation: "compress_image",
      source: source.artifact,
      image: saved.artifact,
      details: {
        output_format: saved.artifact.format,
        quality: input.quality ?? compressionDefaultQuality(format) ?? null,
        lossless: input.lossless ?? false,
        input_bytes: source.artifact.bytes,
        output_bytes: saved.artifact.bytes,
        saved_bytes: source.artifact.bytes - saved.artifact.bytes,
        ratio: Number(
          (saved.artifact.bytes / source.artifact.bytes).toFixed(4),
        ),
      },
    };
  }

  private async compressToTarget(
    input: CompressInput,
    source: Awaited<ReturnType<typeof readLocalImage>>,
    output: Awaited<ReturnType<typeof prepareOutput>>,
    format: LocalOutputFormat,
  ): Promise<ProcessResultOutput> {
    if (!["jpeg", "webp", "avif"].includes(format)) {
      throw new ToolInputError(
        "target_size_bytes is supported for JPEG, WebP and AVIF output only.",
      );
    }
    if (input.lossless) {
      throw new ToolInputError(
        "target_size_bytes cannot be combined with lossless encoding.",
      );
    }

    const target = input.target_size_bytes as number;
    const raw = await createPipeline(input.image)
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    const rawInput = (): Sharp =>
      sharp(raw.data, {
        raw: {
          width: raw.info.width,
          height: raw.info.height,
          channels: raw.info.channels,
        },
      });

    let best:
      | { data: Buffer; info: OutputInfo; quality: number }
      | undefined;
    let attempts = 0;
    let low = 1;
    let high = 100;

    while (low <= high) {
      const quality = Math.floor((low + high) / 2);
      attempts += 1;
      const encoded = await encodePipeline(rawInput(), {
        ...buildEncodeOptions(input, format),
        quality,
        lossless: false,
      }).toBuffer({ resolveWithObject: true });

      if (encoded.data.length <= target) {
        best = { ...encoded, quality };
        low = quality + 1;
      } else {
        high = quality - 1;
      }
    }

    let targetReached = true;
    if (!best) {
      targetReached = false;
      const encoded = await encodePipeline(rawInput(), {
        ...buildEncodeOptions(input, format),
        quality: 1,
        lossless: false,
      }).toBuffer({ resolveWithObject: true });
      best = { ...encoded, quality: 1 };
    }

    const saved = await saveImageBuffer(best.data, best.info, output, format);

    return {
      operation: "compress_image",
      source: source.artifact,
      image: saved.artifact,
      details: {
        output_format: saved.artifact.format,
        target_size_bytes: target,
        target_reached: targetReached,
        quality: best.quality,
        attempts,
        input_bytes: source.artifact.bytes,
        output_bytes: saved.artifact.bytes,
        saved_bytes: source.artifact.bytes - saved.artifact.bytes,
        ratio: Number(
          (saved.artifact.bytes / source.artifact.bytes).toFixed(4),
        ),
      },
    };
  }

  async info(input: ImageInfoInput): Promise<ImageInfoResultOutput> {
    const result = await getImageInfo(input.image, input.include_stats);
    return { operation: "image_info", ...result };
  }

  async palette(input: PaletteInput): Promise<PaletteResultOutput> {
    const result = await extractPalette(input.image, input.color_count);
    return { operation: "extract_palette", ...result };
  }

  async removeBackground(
    input: RemoveBackgroundInput,
  ): Promise<ProcessResultOutput> {
    const source = await readLocalImage(input.image);
    const output = await prepareOutput(input, this.config.outputDir);

    const removed = await removeBackgroundPixels(input.image, {
      backgroundColor: input.background_color,
      tolerance: input.tolerance,
      feather: input.feather,
      despill: input.despill,
    });

    const pipeline = sharp(removed.data, {
      raw: {
        width: removed.width,
        height: removed.height,
        channels: 4,
      },
    });

    const saved = await saveEncodedImage(
      pipeline,
      {
        format: input.output_format,
        quality: input.quality,
        lossless: input.lossless,
        compressionLevel: 9,
      },
      output,
    );

    return {
      operation: "remove_background",
      source: source.artifact,
      image: saved.artifact,
      details: {
        method: "color-key",
        background_color: removed.backgroundHex,
        tolerance: input.tolerance,
        feather: input.feather,
        despill: input.despill,
        removed_pixels: removed.removedPixels,
        partial_pixels: removed.partialPixels,
        total_pixels: removed.totalPixels,
        removed_percentage: Number(
          ((removed.removedPixels / removed.totalPixels) * 100).toFixed(2),
        ),
      },
    };
  }
}
