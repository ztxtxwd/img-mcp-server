import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const serverEntry = path.join(projectRoot, "dist", "index.js");

const apiKey = process.env.NANO_BANANA_API_KEY;
if (!apiKey) {
  console.error(
    "NANO_BANANA_API_KEY is required to run the Nano Banana smoke test.",
  );
  process.exit(1);
}

const baseUrl =
  process.env.NANO_BANANA_BASE_URL ?? "https://wukong.support/v1beta";
const model = process.env.NANO_BANANA_MODEL ?? "gemini-nano-banana-3";
const outputDir = await mkdtemp(path.join(os.tmpdir(), "img-mcp-nano-banana-"));
const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => typeof value === "string"),
);
Object.assign(childEnv, {
  NANO_BANANA_API_KEY: apiKey,
  NANO_BANANA_BASE_URL: baseUrl,
  NANO_BANANA_MODEL: model,
  IMG_OUTPUT_DIR: outputDir,
  IMG_TIMEOUT_MS: "600000",
});

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry],
  env: childEnv,
  stderr: "inherit",
});

const client = new Client({ name: "img-nano-banana-smoke", version: "1.0.0" });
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
  assert.equal(output.model, model, `${label} reported the wrong model`);
  assert.ok(output.images.length >= 1, `${label} returned no images`);
  const image = output.images[0];
  assert.ok(path.isAbsolute(image.path), `${label} returned a relative path`);
  assert.ok(
    ["png", "jpeg", "webp"].includes(image.format),
    `${label} returned unexpected format ${image.format}`,
  );
  assert.ok(image.bytes > 0, `${label} returned an empty file`);
  assert.equal("b64_json" in image, false, `${label} leaked base64 data`);
  return { output, image };
}

try {
  const tools = await client.listTools();
  const names = tools.tools.map((tool) => tool.name);
  for (const required of [
    "generate_image_nano_banana",
    "edit_image_nano_banana",
  ]) {
    assert.ok(names.includes(required), `${required} is not registered`);
  }
  console.log("tools:", names.join(", "));

  const generated = await client.callTool(
    {
      name: "generate_image_nano_banana",
      arguments: {
        prompt:
          "A simple flat vector icon of a yellow banana on a clean white background, centered, no text",
        aspect_ratio: "1:1",
        file_name: "nano-banana-smoke",
      },
    },
    undefined,
    requestOptions,
  );
  const { output: generateOutput, image: generatedImage } = assertImageResult(
    generated,
    "generate_image_nano_banana",
  );
  const generatedStat = await stat(generatedImage.path);
  assert.ok(generatedStat.isFile());
  assert.ok((await readFile(generatedImage.path)).length > 0);
  console.log(
    "generate_image_nano_banana:",
    JSON.stringify(generateOutput, null, 2),
  );

  const edited = await client.callTool(
    {
      name: "edit_image_nano_banana",
      arguments: {
        image: generatedImage.path,
        prompt: "Change the banana from yellow to green",
        file_name: "nano-banana-edit-smoke",
      },
    },
    undefined,
    requestOptions,
  );
  const { output: editOutput, image: editedImage } = assertImageResult(
    edited,
    "edit_image_nano_banana",
  );
  assert.notEqual(editedImage.path, generatedImage.path);
  const editedStat = await stat(editedImage.path);
  assert.ok(editedStat.isFile());
  console.log(
    "edit_image_nano_banana:",
    JSON.stringify(editOutput, null, 2),
  );

  // GPT Image options are not part of the Nano Banana tool surface.
  const rejected = await client.callTool(
    {
      name: "generate_image_nano_banana",
      arguments: { prompt: "x", quality: "high" },
    },
    undefined,
    { timeout: 30_000 },
  );
  assert.equal(
    rejected.isError,
    true,
    "unknown GPT Image parameters must be rejected",
  );

  console.log("nano banana smoke test passed");
  console.log("output directory:", outputDir);
} finally {
  await client.close();
}
