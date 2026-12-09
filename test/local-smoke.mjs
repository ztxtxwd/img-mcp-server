import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serverEntry = path.join(projectRoot, "dist", "index.js");
const outputDir = await mkdtemp(path.join(os.tmpdir(), "img-local-output-"));
const fixtureDir = await mkdtemp(path.join(os.tmpdir(), "img-local-fixtures-"));

const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => typeof value === "string"),
);
delete childEnv.GPT_IMAGE_API_KEY;
delete childEnv.GPT_IMAGE_BASE_URL;
delete childEnv.NANO_BANANA_API_KEY;
delete childEnv.NANO_BANANA_BASE_URL;
childEnv.IMG_OUTPUT_DIR = outputDir;

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry],
  env: childEnv,
  stderr: "inherit",
});
const client = new Client({ name: "img-local-smoke", version: "1.0.0" });
await client.connect(transport);

const requestOptions = { timeout: 120_000 };

function textOf(result) {
  return result.content
    .filter((item) => item.type === "text")
    .map((item) => item.text)
    .join("\n");
}

async function callTool(name, args) {
  const result = await client.callTool(
    { name, arguments: args },
    undefined,
    requestOptions,
  );
  assert.equal(result.isError, undefined, `${name} failed: ${textOf(result)}`);
  assert.ok(result.structuredContent, `${name} returned no structuredContent`);
  assert.equal(
    result.content.some((item) => item.type === "image"),
    false,
    `${name} must not return image content`,
  );
  return result.structuredContent;
}

async function rawPng(filePath, width, height, fill) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = a;
    }
  }
  await sharp(data, { raw: { width, height, channels: 4 } })
    .png()
    .toFile(filePath);
}

const palettePath = path.join(fixtureDir, "palette.png");
await rawPng(palettePath, 200, 200, (x, y) => {
  if (x < 100 && y < 100) return [255, 0, 0, 255];
  if (x >= 100 && y < 100) return [0, 255, 0, 255];
  if (x < 100 && y >= 100) return [0, 0, 255, 255];
  return [255, 255, 255, 255];
});

const subjectPath = path.join(fixtureDir, "subject.png");
await rawPng(subjectPath, 240, 180, (x, y) => {
  if (x >= 70 && x < 170 && y >= 40 && y < 140) return [220, 30, 30, 255];
  return [255, 255, 255, 255];
});

const photoPath = path.join(fixtureDir, "photo.jpg");
{
  const width = 320;
  const height = 240;
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 3;
      data[offset] = Math.round((x / width) * 255);
      data[offset + 1] = Math.round((y / height) * 255);
      data[offset + 2] = Math.round(((x + y) / (width + height)) * 255);
    }
  }
  await sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 95 })
    .toFile(photoPath);
}

try {
  const tools = await client.listTools();
  assert.equal(tools.tools.length, 14);
  for (const name of [
    "generate_image_gpt_image",
    "edit_image_gpt_image",
    "generate_image_nano_banana",
    "edit_image_nano_banana",
  ]) {
    assert.ok(
      tools.tools.some((tool) => tool.name === name),
      `${name} is missing`,
    );
  }
  for (const legacyName of ["generate_image", "edit_image"]) {
    assert.ok(
      !tools.tools.some((tool) => tool.name === legacyName),
      `${legacyName} should no longer be registered`,
    );
  }
  console.log("tools:", tools.tools.map((tool) => tool.name).join(", "));

  const info = await callTool("get_image_info", {
    image: palettePath,
    include_stats: true,
  });
  assert.equal(info.source.width, 200);
  assert.equal(info.source.height, 200);
  assert.equal(info.metadata.format, "png");
  assert.equal(info.metadata.width, 200);
  assert.equal(info.metadata.is_opaque, true);
  console.log("get_image_info:", info.metadata.format, info.metadata.width, info.metadata.height);

  const crop = await callTool("crop_image", {
    image: palettePath,
    left: 0,
    top: 100,
    width: 100,
    height: 100,
    file_name: "crop-blue",
  });
  assert.equal(crop.image.width, 100);
  assert.equal(crop.image.height, 100);
  const cropDominant = await sharp(crop.image.path).stats();
  assert.ok(
    cropDominant.dominant.b > 200 &&
      cropDominant.dominant.r < 40 &&
      cropDominant.dominant.g < 40,
    `crop should be blue, got ${JSON.stringify(cropDominant.dominant)}`,
  );
  console.log("crop_image:", crop.image.path);

  const resized = await callTool("resize_image", {
    image: palettePath,
    width: 320,
    height: 200,
    fit: "fill",
    file_name: "resized",
  });
  assert.equal(resized.image.width, 320);
  assert.equal(resized.image.height, 200);
  console.log("resize_image:", resized.image.width, resized.image.height);

  const rotated = await callTool("rotate_image", {
    image: photoPath,
    angle: 90,
    file_name: "rotated",
  });
  assert.equal(rotated.image.width, 240);
  assert.equal(rotated.image.height, 320);
  console.log("rotate_image:", rotated.image.width, rotated.image.height);

  const converted = await callTool("convert_image", {
    image: palettePath,
    output_format: "webp",
    quality: 85,
    file_name: "converted",
  });
  assert.equal(converted.image.format, "webp");
  assert.ok(converted.image.path.endsWith(".webp"));
  console.log("convert_image:", converted.image.format, converted.image.bytes);

  const avif = await callTool("convert_image", {
    image: palettePath,
    output_format: "avif",
    quality: 60,
    file_name: "converted-avif",
  });
  assert.equal(avif.image.format, "avif");
  assert.ok(avif.image.path.endsWith(".avif"));
  const avifInfo = await callTool("get_image_info", {
    image: avif.image.path,
    include_stats: false,
  });
  assert.equal(avifInfo.source.format, "avif");
  assert.equal(avifInfo.metadata.format, "avif");
  console.log("convert_image avif:", avif.image.bytes);

  const tiff = await callTool("convert_image", {
    image: palettePath,
    output_format: "tiff",
    file_name: "converted-tiff",
  });
  assert.equal(tiff.image.format, "tiff");
  assert.ok(tiff.image.path.endsWith(".tiff"));
  const tiffInfo = await callTool("get_image_info", {
    image: tiff.image.path,
    include_stats: false,
  });
  assert.equal(tiffInfo.metadata.format, "tiff");
  console.log("convert_image tiff:", tiff.image.bytes);

  const gif = await callTool("convert_image", {
    image: palettePath,
    output_format: "gif",
    file_name: "converted-gif",
  });
  assert.equal(gif.image.format, "gif");
  assert.ok(gif.image.path.endsWith(".gif"));
  console.log("convert_image gif:", gif.image.bytes);

  const sourceBytes = (await stat(photoPath)).size;
  const compressed = await callTool("compress_image", {
    image: photoPath,
    output_format: "jpeg",
    target_size_bytes: Math.floor(sourceBytes * 0.9),
    file_name: "compressed",
  });
  assert.equal(compressed.details.target_reached, true);
  assert.ok(compressed.image.bytes <= compressed.details.target_size_bytes);
  assert.ok(compressed.image.bytes < sourceBytes);
  console.log(
    "compress_image:",
    sourceBytes,
    "->",
    compressed.image.bytes,
    "quality",
    compressed.details.quality,
  );

  const palette = await callTool("extract_palette", {
    image: palettePath,
    color_count: 4,
  });
  assert.equal(palette.colors.length, 4);
  const expected = new Set(["#ff0000", "#00ff00", "#0000ff", "#ffffff"]);
  for (const color of palette.colors) {
    assert.ok(
      expected.has(color.hex),
      `unexpected palette color ${color.hex}`,
    );
    assert.ok(color.percentage > 24 && color.percentage < 26);
  }
  console.log(
    "extract_palette:",
    palette.colors.map((color) => `${color.hex} ${color.percentage}%`).join(", "),
  );

  const removed = await callTool("remove_background", {
    image: subjectPath,
    tolerance: 12,
    feather: 1.5,
    file_name: "no-background",
  });
  assert.equal(removed.details.background_color, "#ffffff");
  assert.ok(removed.details.removed_percentage > 70);
  const removedRaw = await sharp(removed.image.path)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const cornerAlpha = removedRaw.data[3];
  const centerOffset =
    (Math.floor(removedRaw.info.height / 2) * removedRaw.info.width +
      Math.floor(removedRaw.info.width / 2)) *
    4;
  const centerAlpha = removedRaw.data[centerOffset + 3];
  assert.equal(cornerAlpha, 0);
  assert.equal(centerAlpha, 255);
  console.log(
    "remove_background:",
    removed.details.background_color,
    `${removed.details.removed_percentage}% removed`,
  );

  const chart = await callTool("echarts_to_image", {
    option: {
      xAxis: { type: "category", data: ["A", "B", "C"] },
      yAxis: { type: "value" },
      series: [{ type: "bar", data: [3, 5, 2] }],
    },
    width: 400,
    height: 300,
    scale: 2,
    file_name: "chart",
  });
  assert.equal(chart.image.width, 800);
  assert.equal(chart.image.height, 600);
  console.log("echarts_to_image:", chart.image.width, chart.image.height);

  const chartSvg = await callTool("echarts_to_image", {
    option: {
      xAxis: { type: "category", data: ["A", "B"] },
      yAxis: { type: "value" },
      series: [{ type: "line", data: [1, 4] }],
    },
    width: 320,
    height: 200,
    output_format: "svg",
    file_name: "chart-svg",
  });
  assert.equal(chartSvg.image.format, "svg");
  assert.match(await readFile(chartSvg.image.path, "utf8"), /<svg/);
  console.log("echarts_to_image svg:", chartSvg.image.path);

  const html =
    '<!doctype html><html><head><style>html,body{margin:0;height:100%}body{display:flex;align-items:center;justify-content:center;background:#f0f0f0;font-family:sans-serif}.card{width:400px;padding:32px;border-radius:16px;background:linear-gradient(135deg,#4f46e5,#06b6d4);color:#fff}h1{margin:0 0 8px;font-size:30px}p{margin:0}</style></head><body><div class="card"><h1>IMG</h1><p>One-stop image toolkit</p></div></body></html>';
  const htmlShot = await callTool("html_to_image", {
    html,
    width: 640,
    height: 360,
    background: "#f0f0f0",
    file_name: "html-card",
  });
  assert.equal(htmlShot.image.width, 640);
  assert.equal(htmlShot.image.height, 360);
  assert.equal(htmlShot.image.format, "png");
  console.log("html_to_image:", htmlShot.image.width, htmlShot.image.height);

  const transparent = await callTool("html_to_image", {
    html: '<html><body style="margin:0;background:transparent"><div style="width:60px;height:40px;background:#ff0000"></div></body></html>',
    width: 200,
    height: 100,
    background: "transparent",
    output_format: "png",
    file_name: "html-transparent",
  });
  const transparentRaw = await sharp(transparent.image.path)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const transparentOffset = (50 * 200 + 100) * 4;
  const redOffset = (10 * 200 + 10) * 4;
  assert.equal(transparentRaw.data[transparentOffset + 3], 0);
  assert.equal(transparentRaw.data[redOffset + 3], 255);
  console.log("html_to_image transparent: background alpha 0");

  const rejected = await client.callTool(
    {
      name: "get_image_info",
      arguments: { image: "relative.png" },
    },
    undefined,
    { timeout: 30_000 },
  );
  assert.equal(rejected.isError, true);
  assert.match(textOf(rejected), /absolute path/i);

  const noGptKey = await client.callTool(
    {
      name: "generate_image_gpt_image",
      arguments: { prompt: "a cat" },
    },
    undefined,
    { timeout: 30_000 },
  );
  assert.equal(noGptKey.isError, true);
  assert.match(textOf(noGptKey), /GPT_IMAGE_API_KEY/);

  const noNanoKey = await client.callTool(
    {
      name: "generate_image_nano_banana",
      arguments: { prompt: "a cat" },
    },
    undefined,
    { timeout: 30_000 },
  );
  assert.equal(noNanoKey.isError, true);
  assert.match(textOf(noNanoKey), /NANO_BANANA_API_KEY/);

  console.log("local smoke test passed");
  console.log("output directory:", outputDir);
  console.log("fixture directory:", fixtureDir);
} finally {
  await client.close();
}
