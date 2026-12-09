import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serverEntry = path.join(projectRoot, "dist", "index.js");

const apiKey = process.env.GPT_IMAGE_API_KEY;
if (!apiKey) {
  console.error("GPT_IMAGE_API_KEY is required to run the GPT Image smoke test.");
  process.exit(1);
}

const baseUrl =
  process.env.GPT_IMAGE_BASE_URL ?? "https://wukong.support/v1";
const outputDir = await mkdtemp(path.join(os.tmpdir(), "img-mcp-smoke-"));
const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => typeof value === "string"),
);
Object.assign(childEnv, {
  GPT_IMAGE_API_KEY: apiKey,
  GPT_IMAGE_BASE_URL: baseUrl,
  GPT_IMAGE_MODEL: "gpt-image-2.6-sunburst",
  IMG_OUTPUT_DIR: outputDir,
  IMG_TIMEOUT_MS: "600000",
});

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry],
  env: childEnv,
  stderr: "inherit",
});

const client = new Client({ name: "img-smoke", version: "1.0.0" });
await client.connect(transport);

const requestOptions = { timeout: 600_000 };

function textOf(result) {
  return result.content
    .filter((item) => item.type === "text")
    .map((item) => item.text)
    .join("\n");
}

function assertImageResult(result, label) {
  assert.equal(result.isError, undefined, `${label} failed: ${textOf(result)}`);
  assert.equal(
    result.content.some((item) => item.type === "image"),
    false,
    `${label} must not return image content`,
  );
  const output = result.structuredContent;
  assert.ok(output, `${label} did not return structuredContent`);
  assert.equal(output.images.length, 1, `${label} should return one image`);
  const image = output.images[0];
  assert.ok(path.isAbsolute(image.path), `${label} returned a relative path`);
  assert.equal(image.width, 1024, `${label} width`);
  assert.equal(image.height, 1024, `${label} height`);
  assert.equal(image.format, "png", `${label} format`);
  assert.ok(image.bytes > 0, `${label} bytes`);
  assert.equal("b64_json" in image, false, `${label} leaked base64 data`);
  return { output, image };
}

try {
  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name).sort();
  assert.deepEqual(names, [
    "compress_image",
    "convert_image",
    "crop_image",
    "echarts_to_image",
    "edit_image_gpt_image",
    "edit_image_nano_banana",
    "extract_palette",
    "generate_image_gpt_image",
    "generate_image_nano_banana",
    "get_image_info",
    "html_to_image",
    "remove_background",
    "resize_image",
    "rotate_image",
  ]);
  for (const tool of tools.tools) {
    assert.ok(tool.outputSchema, `${tool.name} is missing an outputSchema`);
    assert.equal(
      tool.inputSchema.type,
      "object",
      `${tool.name} inputSchema is not an object`,
    );
  }
  console.log("tools:", names.join(", "));

  const generated = await client.callTool(
    {
      name: "generate_image_gpt_image",
      arguments: {
        prompt:
          "A simple flat vector icon of a red apple on a clean white background, centered, no text",
        n: 1,
        size: "1024x1024",
        quality: "low",
        output_format: "png",
        file_name: "generate-smoke",
      },
    },
    undefined,
    requestOptions,
  );
  const { output: generateOutput, image: generatedImage } = assertImageResult(
    generated,
    "generate_image_gpt_image",
  );
  const generatedStat = await stat(generatedImage.path);
  assert.ok(generatedStat.isFile());
  const generatedBytes = await readFile(generatedImage.path);
  assert.deepEqual(
    [...generatedBytes.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    "saved file is not a PNG",
  );
  console.log(
    "generate_image_gpt_image:",
    JSON.stringify(generateOutput, null, 2),
  );

  const edited = await client.callTool(
    {
      name: "edit_image_gpt_image",
      arguments: {
        image: generatedImage.path,
        prompt: "Change the apple to green and add a subtle drop shadow",
        model: "gpt-image-2.6-flare",
        n: 1,
        size: "1024x1024",
        quality: "low",
        output_format: "png",
        file_name: "edit-smoke",
      },
    },
    undefined,
    requestOptions,
  );
  const { output: editOutput, image: editedImage } = assertImageResult(
    edited,
    "edit_image_gpt_image",
  );
  assert.notEqual(editedImage.path, generatedImage.path);
  assert.equal(editOutput.model, "gpt-image-2.6-flare");
  const editedStat = await stat(editedImage.path);
  assert.ok(editedStat.isFile());
  console.log(
    "edit_image_gpt_image:",
    JSON.stringify(editOutput, null, 2),
  );

  const rejected = await client.callTool(
    {
      name: "edit_image_gpt_image",
      arguments: {
        image: "relative-apple.png",
        prompt: "Make the apple blue",
      },
    },
    undefined,
    { timeout: 30_000 },
  );
  assert.equal(rejected.isError, true, "relative paths must be rejected");
  assert.match(textOf(rejected), /absolute path/i);

  if (process.env.SMOKE_MULTI === "1") {
    const multi = await client.callTool(
      {
        name: "generate_image_gpt_image",
        arguments: {
          prompt:
            "Two simple flat vector fruit icons side by side: a yellow banana and a purple grape cluster, white background, no text",
          n: 2,
          size: "1024x1024",
          quality: "low",
          output_format: "jpeg",
          file_name: "multi-smoke",
        },
      },
      undefined,
      requestOptions,
    );
    assert.equal(multi.isError, undefined, textOf(multi));
    const multiOutput = multi.structuredContent;
    assert.ok(multiOutput.images.length >= 1, "multi-image response was empty");
    for (const image of multiOutput.images) {
      assert.ok(path.isAbsolute(image.path));
      assert.ok((await stat(image.path)).isFile());
      const expectedExtension = image.format === "jpeg" ? ".jpg" : `.${image.format}`;
      assert.ok(
        image.path.endsWith(expectedExtension),
        `${image.path} does not match format ${image.format}`,
      );
      assert.equal("b64_json" in image, false);
    }
    console.log(
      "multi_image:",
      JSON.stringify(
        {
          requested: 2,
          returned: multiOutput.images.length,
          output_format: multiOutput.output_format,
          paths: multiOutput.images.map((image) => image.path),
        },
        null,
        2,
      ),
    );
  }

  console.log("smoke test passed");
  console.log("output directory:", outputDir);
} finally {
  await client.close();
}
