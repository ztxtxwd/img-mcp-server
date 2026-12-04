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

console.log("unit tests passed");
console.log("output directory:", outputDir);
