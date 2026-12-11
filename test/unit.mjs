import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {
  extractImageEntries,
  materializeImages,
} from "../dist/api-images.js";
import { inspectImage } from "../dist/image-info.js";
import { legacyEnvWarnings, loadConfig } from "../dist/config.js";
import {
  MAX_NANO_BANANA_SOURCE_IMAGES,
  buildGeminiRequestUrl,
  extractGeminiImages,
} from "../dist/providers/nano-banana.js";
import {
  nanoBananaEditInputSchema,
  nanoBananaGenerateInputSchema,
} from "../dist/schemas-nano-banana.js";
import {
  gptImageEditInputSchema,
  gptImageGenerateInputSchema,
  normalizeGptImageSize,
} from "../dist/schemas-gpt-image.js";

/** Build just enough of a PNG for format/dimension probing. */
function makePng(width, height) {
  const buffer = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write("IHDR", 12, "ascii");
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  buffer[24] = 8;
  buffer[25] = 6;
  return buffer;
}

/** Build just enough of a JPEG (APP0 + SOF0) for probing. */
function makeJpeg(width, height) {
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
    0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ]);
  const sof0 = Buffer.alloc(19);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(17, 2);
  sof0[4] = 8;
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    sof0,
    Buffer.from([0xff, 0xd9]),
  ]);
}

const pngBuffer = makePng(1, 1);
const jpegBuffer = makeJpeg(1, 1);
const pngBase64 = pngBuffer.toString("base64");

const info = inspectImage(pngBuffer);
assert.equal(info.format, "png");
assert.equal(info.width, 1);
assert.equal(info.height, 1);

const jpegInfo = inspectImage(jpegBuffer);
assert.equal(jpegInfo.format, "jpeg");
assert.equal(jpegInfo.width, 1);
assert.equal(jpegInfo.height, 1);

const svgInfo = inspectImage(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"></svg>',
  ),
);
assert.equal(svgInfo.format, "svg");
assert.equal(svgInfo.width, 320);
assert.equal(svgInfo.height, 180);

const viewBoxInfo = inspectImage(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 48"></svg>',
  ),
);
assert.equal(viewBoxInfo.width, 64);
assert.equal(viewBoxInfo.height, 48);

const validPng = await sharp({
  create: {
    width: 2,
    height: 2,
    channels: 4,
    background: { r: 255, g: 0, b: 0, alpha: 1 },
  },
})
  .png()
  .toBuffer();
const tiffInfoDetected = inspectImage(
  await sharp(validPng).tiff().toBuffer(),
);
assert.equal(tiffInfoDetected.format, "tiff");
const avifInfoDetected = inspectImage(
  await sharp(validPng).avif({ quality: 60 }).toBuffer(),
);
assert.equal(avifInfoDetected.format, "avif");

const candidateResponse = {
  candidates: [
    {
      content: {
        parts: [
          { fileData: { fileUri: "https://example.com/a.png" } },
          { inlineData: { data: pngBase64 } },
        ],
      },
    },
  ],
};
assert.equal(extractImageEntries(candidateResponse).length, 2);
assert.equal(
  extractImageEntries({ data: [{ url: "https://example.com/b.png" }] }).length,
  1,
);

const outputDir = await mkdtemp(path.join(os.tmpdir(), "img-mcp-unit-"));
const base64Images = await materializeImages(
  [
    { b64_json: pngBase64 },
    { b64_json: pngBase64, revised_prompt: "two" },
  ],
  {
    outputDir,
    fileName: "unit-test",
    responseOutputFormat: "png",
    downloadTimeoutMs: 5_000,
  },
);
assert.equal(base64Images.length, 2);
assert.equal(base64Images[0].file_name, "unit-test-1.png");
assert.equal(base64Images[1].file_name, "unit-test-2.png");
assert.equal(base64Images[0].source, "b64_json");
assert.equal(base64Images[0].width, 1);
assert.equal(base64Images[0].height, 1);
assert.equal(base64Images[1].revised_prompt, "two");
for (const image of base64Images) {
  assert.ok(path.isAbsolute(image.path));
  const saved = await readFile(image.path);
  assert.deepEqual(saved, pngBuffer);
  assert.ok((await stat(image.path)).isFile());
}

const dataUriImage = await materializeImages(
  [{ b64_json: `data:image/png;base64,${pngBase64}` }],
  {
    outputDir,
    fileName: "data-uri-test",
    responseOutputFormat: "png",
    downloadTimeoutMs: 5_000,
  },
);
assert.equal(dataUriImage[0].source, "data_uri");
assert.equal(dataUriImage[0].format, "png");

// Existing names must never be overwritten.
const duplicate = await materializeImages([{ b64_json: pngBase64 }], {
  outputDir,
  fileName: "data-uri-test",
  responseOutputFormat: "png",
  downloadTimeoutMs: 5_000,
});
assert.equal(duplicate[0].file_name, "data-uri-test-1.png");

const jpegImage = await materializeImages(
  [{ b64_json: jpegBuffer.toString("base64") }],
  {
    outputDir,
    fileName: "jpeg-test",
    responseOutputFormat: "jpeg",
    downloadTimeoutMs: 5_000,
  },
);
assert.equal(jpegImage[0].file_name, "jpeg-test.jpg");
assert.equal(jpegImage[0].format, "jpeg");
assert.equal(jpegImage[0].mime_type, "image/jpeg");
assert.equal(jpegImage[0].width, 1);
assert.equal(jpegImage[0].height, 1);

const automaticName = await materializeImages([{ b64_json: pngBase64 }], {
  outputDir,
  responseOutputFormat: "png",
  downloadTimeoutMs: 5_000,
});
assert.match(
  automaticName[0].file_name,
  /^img-\d{8}-\d{6}-[0-9a-f]{6}\.png$/,
);

// --- Provider configuration is symmetric ---

const providerConfig = loadConfig({
  GPT_IMAGE_API_KEY: "gpt-key",
  GPT_IMAGE_BASE_URL: "https://gpt.example/v1",
  GPT_IMAGE_MODEL: "gpt-image-test",
  NANO_BANANA_API_KEY: "nano-key",
  NANO_BANANA_BASE_URL: "https://nano.example/v1beta",
  NANO_BANANA_MODEL: "nano-test",
});
assert.equal(providerConfig.gptImage.apiKey, "gpt-key");
assert.equal(providerConfig.gptImage.baseURL, "https://gpt.example/v1");
assert.equal(providerConfig.gptImage.model, "gpt-image-test");
assert.equal(providerConfig.nanoBanana.apiKey, "nano-key");
assert.equal(providerConfig.nanoBanana.baseURL, "https://nano.example/v1beta");
assert.equal(providerConfig.nanoBanana.model, "nano-test");

const defaults = loadConfig({});
assert.equal(defaults.gptImage.model, "gpt-image-2.6-sunburst");
assert.equal(defaults.nanoBanana.model, "gemini-nano-banana-3");
assert.equal(
  defaults.nanoBanana.baseURL,
  "https://generativelanguage.googleapis.com/v1beta",
);

assert.deepEqual(legacyEnvWarnings({ OPENAI_API_KEY: "x" }), [
  "OPENAI_API_KEY is no longer used; rename it to GPT_IMAGE_API_KEY.",
]);
assert.deepEqual(legacyEnvWarnings({}), []);

// --- Nano Banana (Gemini generateContent) ---

assert.equal(
  buildGeminiRequestUrl(
    "https://wukong.support/v1beta/",
    "gemini-nano-banana-3",
    "test key",
  ),
  "https://wukong.support/v1beta/models/gemini-nano-banana-3:generateContent?key=test%20key",
);

const geminiCamel = {
  candidates: [
    {
      content: {
        parts: [
          { text: "Here is the image:" },
          { inlineData: { mimeType: "image/png", data: pngBase64 } },
          {
            thought: true,
            inlineData: { mimeType: "image/png", data: "ignored" },
          },
        ],
      },
      finishReason: "STOP",
    },
  ],
  usageMetadata: { totalTokenCount: 12 },
};
const geminiExtracted = extractGeminiImages(geminiCamel);
assert.equal(geminiExtracted.entries.length, 1);
assert.equal(geminiExtracted.entries[0].b64_json, pngBase64);
assert.equal(geminiExtracted.mimeType, "image/png");
assert.deepEqual(geminiExtracted.text, ["Here is the image:"]);
assert.deepEqual(geminiExtracted.finishReasons, ["STOP"]);

const geminiSnake = {
  candidates: [
    {
      content: {
        parts: [
          {
            inline_data: {
              mime_type: "image/jpeg",
              data: jpegBuffer.toString("base64"),
            },
          },
        ],
      },
      finish_reason: "STOP",
    },
  ],
  prompt_feedback: { block_reason: "SAFETY" },
};
const snakeExtracted = extractGeminiImages(geminiSnake);
assert.equal(snakeExtracted.entries.length, 1);
assert.equal(snakeExtracted.mimeType, "image/jpeg");
assert.equal(snakeExtracted.blockReason, "SAFETY");

const refused = extractGeminiImages({
  candidates: [
    {
      content: { parts: [{ text: "I cannot create that image." }] },
      finishReason: "IMAGE_SAFETY",
    },
  ],
});
assert.equal(refused.entries.length, 0);
assert.deepEqual(refused.text, ["I cannot create that image."]);
assert.deepEqual(refused.finishReasons, ["IMAGE_SAFETY"]);

// The Nano Banana schemas only accept Nano Banana parameters.
assert.equal(
  nanoBananaGenerateInputSchema.safeParse({ prompt: "x", quality: "high" })
    .success,
  false,
);
assert.equal(
  nanoBananaGenerateInputSchema.safeParse({
    prompt: "x",
    aspect_ratio: "16:9",
    image_size: "2K",
  }).success,
  true,
);
assert.equal(
  nanoBananaGenerateInputSchema.safeParse({ prompt: "x", aspect_ratio: "0:9" })
    .success,
  false,
);
assert.equal(
  nanoBananaEditInputSchema.safeParse({
    image: "/tmp/a.png",
    prompt: "x",
    mask: "/tmp/m.png",
  }).success,
  false,
);
assert.equal(
  nanoBananaEditInputSchema.safeParse({
    image: ["/tmp/a.png", "/tmp/b.png"],
    prompt: "x",
  }).success,
  true,
);
assert.equal(
  nanoBananaEditInputSchema.safeParse({
    image: Array.from(
      { length: MAX_NANO_BANANA_SOURCE_IMAGES + 1 },
      (_, index) => `/tmp/${index}.png`,
    ),
    prompt: "x",
  }).success,
  false,
);

// --- GPT Image size handling ---
// Non-multiples of 16 pass the schema and are rounded to the nearest
// multiple of 16 by normalizeGptImageSize before the API call; aspect
// ratio and maximum-resolution violations are rejected by the schema.

for (const size of ["auto", "1536x1024", "1000x1000", "3840x2160", "2160x3840"]) {
  assert.equal(
    gptImageGenerateInputSchema.safeParse({ prompt: "x", size }).success,
    true,
    `generate size ${size} should be accepted`,
  );
  assert.equal(
    gptImageEditInputSchema.safeParse({ image: "/tmp/a.png", prompt: "x", size })
      .success,
    true,
    `edit size ${size} should be accepted`,
  );
}
for (const size of ["0x1024", "3072x512", "4096x2048", "3840x3840"]) {
  // 0 width; aspect 6:1; longest edge 4096; 3840x3840 exceeds the pixel cap.
  assert.equal(
    gptImageGenerateInputSchema.safeParse({ prompt: "x", size }).success,
    false,
    `generate size ${size} should be rejected`,
  );
}

assert.equal(normalizeGptImageSize(undefined), undefined);
assert.equal(normalizeGptImageSize("auto"), "auto");
assert.equal(normalizeGptImageSize("1536x1024"), "1536x1024");
assert.equal(normalizeGptImageSize("3840x2160"), "3840x2160");
assert.equal(normalizeGptImageSize("2160x3840"), "2160x3840");
// 1000 / 16 = 62.5, halfway values round up.
assert.equal(normalizeGptImageSize("1000x1000"), "1008x1008");
// 1080 / 16 = 67.5, halfway values round up.
assert.equal(normalizeGptImageSize("1920x1080"), "1920x1088");
assert.equal(normalizeGptImageSize("1023x767"), "1024x768");
// Tiny dimensions clamp to the smallest multiple of 16.
assert.equal(normalizeGptImageSize("8x8"), "16x16");
assert.equal(normalizeGptImageSize("1x1"), "16x16");
// Rounding can push a borderline aspect ratio out of range: reject locally.
assert.throws(() => normalizeGptImageSize("1024x342"), /aspect ratio/);
assert.throws(() => normalizeGptImageSize("3841x3841"), /3840x2160/);
assert.throws(() => normalizeGptImageSize("bogus"), /WIDTHxHEIGHT/);

console.log("unit tests passed");
console.log("output directory:", outputDir);
