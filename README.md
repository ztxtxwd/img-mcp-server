<img src="assets/icon.svg" width="64" height="64" alt="">

# img-mcp-server

[![npm version](https://img.shields.io/npm/v/img-mcp-server.svg)](https://www.npmjs.com/package/img-mcp-server)
[![CI](https://github.com/ztxtxwd/img-mcp-server/actions/workflows/ci.yml/badge.svg)](https://github.com/ztxtxwd/img-mcp-server/actions/workflows/ci.yml)

一站式 MCP 图片工具箱。把 **AI 生成/修改** 和常用的 **本地图片处理** 放进同一套工具里，方便 Agent 连续完成"生成 → 编辑 → 裁剪 → 压缩 → 转格式 → 提取色板"等工作流。

生成/修改能力按模型厂商**对等**组织：每个厂商实现同一套 Provider 接口，注册一对遵循相同命名规则的工具：`generate_image_<模型标识>` / `edit_image_<模型标识>`。各厂商拥有独立的凭据、端点、默认模型和参数 schema，互不影响。

- `generate_image_gpt_image` / `edit_image_gpt_image` → **GPT Image**（OpenAI Images API）
- `generate_image_nano_banana` / `edit_image_nano_banana` → **Nano Banana**（Google Gemini `generateContent` API）

所有工具都把图片保存到本地，只返回**绝对路径和元数据**，不返回图片二进制。

当前版本 **0.1.0**（破坏性重构：生成工具与环境变量改为厂商对等的命名）。

> 发布包名为 **`img-mcp-server`**，安装后的命令行名称也是 **`img-mcp-server`**。

## 工具总览

| 工具 | 能力 | 依赖 |
| --- | --- | --- |
| `generate_image_gpt_image` | GPT Image 生成图片（OpenAI Images API） | `GPT_IMAGE_API_KEY` |
| `edit_image_gpt_image` | GPT Image 修改本地图片（OpenAI Images API） | `GPT_IMAGE_API_KEY` |
| `generate_image_nano_banana` | Nano Banana 生成图片（Gemini `generateContent`） | `NANO_BANANA_API_KEY` |
| `edit_image_nano_banana` | Nano Banana 修改/合成/扩图（Gemini `generateContent`） | `NANO_BANANA_API_KEY` |
| `crop_image` | 按像素区域裁剪 | sharp |
| `resize_image` | 调整尺寸，支持 cover/contain/fill/inside/outside | sharp |
| `rotate_image` | 任意角度旋转、EXIF 自动校正 | sharp |
| `convert_image` | PNG/JPEG/WebP/AVIF/TIFF/GIF 互转 | sharp |
| `compress_image` | 按质量压缩，或压缩到指定文件大小 | sharp |
| `get_image_info` | 获取格式、尺寸、色彩空间、动画信息、主色/平均色等 | sharp |
| `extract_palette` | k-means 提取色板（hex/RGB/占比） | sharp |
| `remove_background` | 纯色/近纯色背景去除，输出透明 PNG/WebP | sharp |
| `html_to_image` | 用无头 Chromium 渲染 HTML/URL 截图 | Chrome/Chromium |
| `echarts_to_image` | 服务端渲染 Apache ECharts（无需浏览器） | echarts + sharp |

## 要求

- Node.js **>= 22**（OpenAI SDK 7.x 的要求）。
- `html_to_image` 需要本机有 Chrome/Chromium。Server 会自动查找：
  1. `IMG_CHROME_PATH`
  2. playwright-core 已安装的浏览器缓存
  3. 系统常见路径中的 Google Chrome / Chromium / Edge

## 快速开始

### MCP 客户端配置

Claude Desktop、Cursor 等使用 `command` / `args` / `env` 的客户端：

```json
{
  "mcpServers": {
    "img": {
      "command": "npx",
      "args": ["-y", "img-mcp-server@0.1.0"],
      "env": {
        "GPT_IMAGE_API_KEY": "sk-...",
        "GPT_IMAGE_BASE_URL": "https://api.openai.com/v1",
        "GPT_IMAGE_MODEL": "gpt-image-2.6-sunburst",
        "NANO_BANANA_API_KEY": "your-gemini-key",
        "NANO_BANANA_BASE_URL": "https://generativelanguage.googleapis.com/v1beta",
        "NANO_BANANA_MODEL": "gemini-nano-banana-3",
        "IMG_OUTPUT_DIR": "/absolute/path/to/img-output"
      }
    }
  }
}
```

只使用本地图片工具时可以完全省略所有模型凭据，例如：

```json
{
  "mcpServers": {
    "img": {
      "command": "npx",
      "args": ["-y", "img-mcp-server@0.1.0"],
      "env": {
        "IMG_OUTPUT_DIR": "/absolute/path/to/img-output"
      }
    }
  }
}
```

使用兼容网关（示例）：

```json
{
  "mcpServers": {
    "img": {
      "command": "npx",
      "args": ["-y", "img-mcp-server@0.1.0"],
      "env": {
        "GPT_IMAGE_API_KEY": "your-api-key",
        "GPT_IMAGE_BASE_URL": "https://wukong.support/v1",
        "GPT_IMAGE_MODEL": "gpt-image-2.6-sunburst",
        "IMG_OUTPUT_DIR": "/absolute/path/to/img-output"
      }
    }
  }
}
```

`GPT_IMAGE_BASE_URL` 需要包含版本路径（通常是 `/v1`）。使用官方 OpenAI 时可以省略，默认 `https://api.openai.com/v1`。

Nano Banana 走 Gemini 原生 `generateContent` 接口（示例）：

```json
{
  "mcpServers": {
    "img": {
      "command": "npx",
      "args": ["-y", "img-mcp-server@0.1.0"],
      "env": {
        "NANO_BANANA_API_KEY": "your-api-key",
        "NANO_BANANA_BASE_URL": "https://wukong.support/v1beta",
        "NANO_BANANA_MODEL": "gemini-nano-banana-3",
        "IMG_OUTPUT_DIR": "/absolute/path/to/img-output"
      }
    }
  }
}
```

`NANO_BANANA_BASE_URL` 需要包含版本路径（通常是 `/v1beta`）。使用 Google 官方 API 时可以省略，默认 `https://generativelanguage.googleapis.com/v1beta`。同时使用两个厂商时，把两组环境变量都配上即可；同一个兼容网关的两套接口通常使用同一个 Key，但仍建议分别配置，便于独立切换端点。

### 环境变量

不同厂商使用完全对称的变量名：`<模型标识>_API_KEY`、`<模型标识>_BASE_URL`、`<模型标识>_MODEL`。模型标识与工具名后缀一致。

**通用设置**

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `IMG_OUTPUT_DIR` | 否 | `~/img-output` | 默认输出目录 |
| `IMG_TIMEOUT_MS` | 否 | `600000` | 生成/修改请求超时（毫秒，所有厂商共用） |
| `IMG_MAX_RETRIES` | 否 | `2` | 生成/修改失败重试次数（所有厂商共用） |
| `IMG_DOWNLOAD_TIMEOUT_MS` | 否 | `120000` | 下载 API 返回图片 URL 的超时（毫秒） |
| `IMG_CHROME_PATH` | 否 | 自动检测 | `html_to_image` 使用的 Chrome/Chromium 可执行文件 |

**GPT Image（`gpt_image`）**

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `GPT_IMAGE_API_KEY` | 仅 GPT Image 工具需要 | — | OpenAI 或兼容网关 API Key |
| `GPT_IMAGE_BASE_URL` | 否 | `https://api.openai.com/v1` | OpenAI Images API 基础地址 |
| `GPT_IMAGE_ORG_ID` | 否 | — | OpenAI Organization ID |
| `GPT_IMAGE_PROJECT_ID` | 否 | — | OpenAI Project ID |
| `GPT_IMAGE_MODEL` | 否 | `gpt-image-2.6-sunburst` | GPT Image 工具未指定 `model` 时使用 |

**Nano Banana（`nano_banana`）**

| 变量 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `NANO_BANANA_API_KEY` | 仅 Nano Banana 工具需要 | — | Gemini API Key（或兼容网关 Key） |
| `NANO_BANANA_BASE_URL` | 否 | `https://generativelanguage.googleapis.com/v1beta` | Gemini API 基础地址，需包含版本路径 |
| `NANO_BANANA_MODEL` | 否 | `gemini-nano-banana-3` | Nano Banana 工具使用的模型 |

### 从旧版本迁移（破坏性变更）

本版本不再读取旧的厂商级变量，也不再注册没有模型标识的工具名。启动时如果检测到旧变量，会在 stderr 给出提示。

| 旧名称 | 新名称 |
| --- | --- |
| `generate_image` | `generate_image_gpt_image` |
| `edit_image` | `edit_image_gpt_image` |
| `OPENAI_API_KEY` | `GPT_IMAGE_API_KEY` |
| `OPENAI_BASE_URL` | `GPT_IMAGE_BASE_URL` |
| `OPENAI_ORG_ID` | `GPT_IMAGE_ORG_ID` |
| `OPENAI_PROJECT_ID` | `GPT_IMAGE_PROJECT_ID` |
| `IMG_MODEL` | `GPT_IMAGE_MODEL` |
| `GEMINI_API_KEY` | `NANO_BANANA_API_KEY` |
| `GEMINI_BASE_URL` | `NANO_BANANA_BASE_URL` |
| `generate_image_nano_banana` | 不变 |
| `edit_image_nano_banana` | 不变 |
| `NANO_BANANA_MODEL` | 不变 |

## 通用输入输出约定

- 所有本地图片输入都是**运行 MCP Server 的机器上的绝对路径**；相对路径直接报错。
- 所有生成/处理结果都写入本地文件，返回 `path` 等元数据。
- 同名文件自动追加 `-1`、`-2`，**绝不覆盖**已有文件。
- 默认文件名格式：`img-<时间戳>-<随机串>.<扩展名>`。
- 扩展名以实际编码结果为准；例如请求 JPEG 但 API 返回 PNG 时，会保存为 `.png` 并在 `format` 中如实标明。
- 图片处理工具默认应用 EXIF 自动校正（`rotate_image` 可关闭）。
- 动图（GIF/WebP）按首帧处理；`convert_image` 输出 GIF 时也是单帧。

## 生成与修改（按模型厂商对等）

每个厂商通过同一个 Provider 接口注册一对工具：`generate_image_<模型标识>` / `edit_image_<模型标识>`。各工具的输入参数就是该厂商模型实际支持的参数；凭据、端点、默认模型也彼此独立。增加新厂商时，只需实现同一个 Provider 接口，工具命名和注册方式自动保持一致。

### GPT Image 厂商（`gpt_image`）

`generate_image_gpt_image` 与 `edit_image_gpt_image` 调用 OpenAI Images API，默认模型取 `GPT_IMAGE_MODEL`（`gpt-image-2.6-sunburst`）。

#### `generate_image_gpt_image`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `prompt` | string | 是 | 图片描述，最长 32000 字符 |
| `model` | string | 否 | 默认取 `GPT_IMAGE_MODEL` |
| `n` | integer (1–10) | 否 | 生成数量，默认 1 |
| `size` | string | 否 | `auto`、`1024x1024`、`1536x1024`、`1024x1536`；GPT Image 2.x 支持任意 `宽x高`（宽高不是 16 倍数时自动就近取整到 16 倍数，半数向上取；宽高比 1:3–3:1、最大 3840x2160，超出范围本地报错） |
| `quality` | string | 否 | `low` / `medium` / `high` / `xhigh` / `max` / `auto` |
| `background` | string | 否 | `transparent` / `opaque` / `auto` |
| `output_format` | string | 否 | `png` / `webp` / `jpeg` / `gif` / `svg` |
| `output_compression` | integer (0–100) | 否 | `webp` / `jpeg` 压缩级别 |
| `moderation` | string | 否 | `low` / `auto` |
| `complexity` | string | 否 | `low` / `medium` / `high` |
| `frame_count` | integer (2–16) | 否 | GIF 帧数，仅 `output_format=gif` |
| `frame_duration_ms` | integer | 否 | GIF 帧延迟（毫秒） |
| `safety_identifier` | string | 否 | 终端用户稳定标识 |
| `user` | string | 否 | 已废弃，建议用 `safety_identifier` |
| `svg` | object | 否 | `{ "model": string, "reasoning"?: { "effort": ... } }`，需 SVG 输出 |
| `output_dir` | string | 否 | 绝对输出目录 |
| `file_name` | string | 否 | 文件名（不含目录分隔符）；`n > 1` 时追加序号 |

#### `edit_image_gpt_image`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `image` | string \| string[] | 是 | 1–16 张图片的绝对路径；PNG/JPEG/WebP，每张 < 50 MB |
| `prompt` | string | 是 | 修改要求，最长 32000 字符 |
| `mask` | string | 否 | PNG 遮罩绝对路径，< 4 MB；不能与 `markup` 同用 |
| `markup` | string | 否 | 透明 PNG 叠加层绝对路径；不能与 `mask` 同用 |
| `model` | string | 否 | 默认取 `GPT_IMAGE_MODEL` |
| `n` | integer (1–10) | 否 | 生成数量 |
| `size` | string | 否 | 同 `generate_image_gpt_image` |
| `quality` | string | 否 | 同 `generate_image_gpt_image` |
| `background` | string | 否 | 同 `generate_image_gpt_image` |
| `input_fidelity` | string | 否 | `high` / `low`；gpt-image-1.5 使用，gpt-image-2 系列应省略 |
| `output_format` | string | 否 | 同 `generate_image_gpt_image` |
| `output_compression` | integer (0–100) | 否 | 同 `generate_image_gpt_image` |
| `complexity` | string | 否 | `low` / `medium` / `high` |
| `frame_count` | integer (2–16) | 否 | 仅 GIF 输出 |
| `frame_duration_ms` | integer | 否 | 仅 GIF 输出 |
| `safety_identifier` | string | 否 | 终端用户稳定标识 |
| `user` | string | 否 | 已废弃，建议用 `safety_identifier` |
| `svg` | object | 否 | 自定义 SVG 作者模型/推理强度 |
| `output_dir` | string | 否 | 绝对输出目录 |
| `file_name` | string | 否 | 文件名 |

未暴露的 OpenAI 参数：`stream`、`partial_images`（工具只返回最终文件），以及 GPT Image 模型不支持的旧版 DALL·E 参数 `response_format`、`style`。

### Nano Banana 厂商（`nano_banana`）

`generate_image_nano_banana` 与 `edit_image_nano_banana` 调用 Gemini 原生 `generateContent` 接口：

```
POST {NANO_BANANA_BASE_URL}/models/{NANO_BANANA_MODEL}:generateContent?key={NANO_BANANA_API_KEY}
```

模型默认取 `NANO_BANANA_MODEL`（`gemini-nano-banana-3`）。请求会带上 `generationConfig.responseModalities: ["TEXT", "IMAGE"]`，并按需附加 `generationConfig.imageConfig`。Nano Banana 的特点是**提示词遵循度高、写实细节和画面内文字更准确、角色/风格一致性好**，适合需要多轮修改、多图参考合成、角色保持一致的场景。

#### `generate_image_nano_banana`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `prompt` | string | 是 | 图片描述，最长 32000 字符 |
| `aspect_ratio` | string | 否 | 通过 `generationConfig.imageConfig.aspectRatio` 传给模型。常用：`1:1`、`2:3`、`3:2`、`3:4`、`4:3`、`4:5`、`5:4`、`9:16`、`16:9`、`21:9`；`auto` 或不传表示由模型决定 |
| `image_size` | string | 否 | `1K` / `2K` / `4K`，通过 `generationConfig.imageConfig.imageSize` 传给模型；支持情况取决于模型和网关 |
| `output_dir` | string | 否 | 绝对输出目录 |
| `file_name` | string | 否 | 文件名（不含目录分隔符） |

#### `edit_image_nano_banana`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `image` | string \| string[] | 是 | 1–14 张参考图的绝对路径；PNG/JPEG/WebP，每张 < 20 MB，合计 < 20 MB |
| `prompt` | string | 是 | 修改/合成要求，最长 32000 字符 |
| `aspect_ratio` | string | 否 | 同 `generate_image_nano_banana` |
| `image_size` | string | 否 | 同 `generate_image_nano_banana` |
| `output_dir` | string | 否 | 绝对输出目录 |
| `file_name` | string | 否 | 文件名；多图输出时追加 `-1`、`-2` |

与 `edit_image_gpt_image` 不同，Nano Banana 的编辑完全由提示词驱动，**没有** `mask`、`markup`、`n`、`quality`、`background`、`output_format` 等参数；输出格式由模型返回的内容决定（通常是 PNG 或 JPEG），保存时以实际格式为准。多张参考图会作为同一个请求的多个 `inlineData` part 发送，适合"保留人物 + 换背景"、"把 A 图的风格套到 B 图"这类合并编辑。

## 本地处理工具

除特别说明外，以下通用输出参数均可用于各处理工具：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `output_format` | string | `png` / `jpeg` / `webp` / `avif` / `tiff` / `gif`；省略时保持输入格式（SVG 输入输出 PNG） |
| `quality` | integer (1–100) | JPEG/WebP/AVIF/TIFF 质量 |
| `lossless` | boolean | WebP/AVIF 无损编码 |
| `compression_level` | integer (0–9) | PNG 压缩级别 |
| `background` | string | CSS 颜色；用于 letterbox、旋转留白或 JPEG 压平背景 |
| `output_dir` | string | 绝对输出目录 |
| `file_name` | string | 输出文件名 |

### `crop_image`

`image`, `left`, `top`, `width`, `height`（均必填，像素，零基坐标）。

### `resize_image`

`image` 必填；`width` / `height` 至少一个。可选 `fit`（`cover`/`contain`/`fill`/`inside`/`outside`）、`position`、`without_enlargement`、`kernel`。

### `rotate_image`

`image` 必填；`angle`（正数顺时针，可省略表示只做 EXIF 校正）、`auto_orient`（默认 `true`）。

### `convert_image`

`image` + `output_format`（必填）。JPEG 输出会用 `background`（默认白色）压平透明通道。

### `compress_image`

`image`；可选 `output_format`、`quality`、`lossless`、`compression_level`、`target_size_bytes`。

- `target_size_bytes` 仅支持 JPEG/WebP/AVIF，会二分搜索能塞进目标大小的最高质量。
- 如果即使质量 1 也达不到目标，会输出最小结果，并在 `details.target_reached=false` 中说明。
- 返回 `input_bytes`、`output_bytes`、`saved_bytes`、`ratio`。

### `get_image_info`

`image`；可选 `include_stats`（默认 `true`）。返回：

- 格式、宽高、色彩空间、通道数、位深、DPI、alpha、ICC profile 存在性、EXIF orientation
- 多帧信息（`pages`、`page_height`、`is_animated`、`loop`、`delay_ms`）
- 统计信息：`is_opaque`、`entropy`、`sharpness`、`dominant_color`、`average_color`

不会返回原始 EXIF（避免泄露 GPS 等隐私）。

### `extract_palette`

`image`；`color_count`（2–32，默认 8）。返回示例：

```json
{
  "operation": "extract_palette",
  "source": { "path": "/abs/palette.png", "..." : "..." },
  "colors": [
    { "hex": "#ff0000", "rgb": { "r": 255, "g": 0, "b": 0 }, "percentage": 25 },
    { "hex": "#00ff00", "rgb": { "r": 0, "g": 255, "b": 0 }, "percentage": 25 }
  ],
  "details": { "method": "k-means", "sampled_pixels": 40000, "iterations": 3 }
}
```

透明像素会被忽略；采样上限 256×256，保证大图也很快。

### `remove_background`

| 参数 | 说明 |
| --- | --- |
| `image` | 必填，本地绝对路径 |
| `background_color` | 可选，十六进制背景色；省略时从图片边缘采样 |
| `tolerance` | 0–100 颜色距离容差，默认 12 |
| `feather` | 0–50 羽化范围，默认 1.5；0 为硬边 |
| `despill` | 是否去除半透明边缘的背景色溢出，默认 `false` |
| `output_format` | `png` / `webp`，默认 `png` |
| `quality` / `lossless` | WebP 编码选项 |

> 这是**颜色键控**算法，适合纯色/近纯色背景的商品图、图标、截图；不是 AI 语义分割。复杂照片背景建议使用专门的抠图服务。

## 渲染工具

### `html_to_image`

`html` 或 `url` 二选一；可选：

- `selector`：只截取第一个匹配元素
- `width`（默认 1280）/ `height`（默认 800）
- `full_page`（默认 `false`）
- `device_scale_factor`（1–4）
- `wait_until`（`load`/`domcontentloaded`/`networkidle`）
- `wait_ms`、`timeout_ms`
- `base_url`：为 HTML 字符串中的相对资源提供 base URL
- `background`：页面背景色
- `output_format` / `quality` / `lossless` / `compression_level`

示例：

```json
{
  "name": "html_to_image",
  "arguments": {
    "html": "<div style=\"width:400px;padding:24px;background:#4f46e5;color:white\">Hello IMG</div>",
    "width": 640,
    "height": 360,
    "device_scale_factor": 2,
    "output_format": "png"
  }
}
```

没有浏览器时，Server 会返回明确错误。安装 Chrome/Chromium，或设置 `IMG_CHROME_PATH`。也可以安装与内置 `playwright-core` 匹配的 Chromium：

```bash
npx playwright@1.65.2 install chromium
```

### `echarts_to_image`

`option` 必填，ECharts `setOption` 的配置对象（也接受 JSON 字符串）。服务端用 SVG renderer 渲染，无需浏览器。

其他参数：

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `width` | 1000 | 图表宽度（CSS 像素） |
| `height` | 600 | 图表高度 |
| `theme` | 默认主题 | 内置主题名（如 `dark`）或主题对象 |
| `background` | `option.backgroundColor` 或白色 | 背景色，可传 `transparent` |
| `scale` | 1 | 光栅倍率；2 输出 2 倍分辨率（SVG 输出忽略此参数） |
| `output_format` | `png` | `png` / `jpeg` / `webp` / `avif` / `svg` |

示例：

```json
{
  "name": "echarts_to_image",
  "arguments": {
    "option": {
      "xAxis": { "type": "category", "data": ["A", "B", "C"] },
      "yAxis": { "type": "value" },
      "series": [{ "type": "bar", "data": [3, 5, 2] }]
    },
    "width": 800,
    "height": 500,
    "scale": 2,
    "output_format": "png"
  }
}
```

## 返回格式

### 生成/修改

```json
{
  "model": "gpt-image-2.6-sunburst",
  "created": 1796364512,
  "size": "1024x1024",
  "quality": "low",
  "output_format": "png",
  "images": [
    {
      "path": "/home/user/img-output/generate-smoke.png",
      "file_name": "generate-smoke.png",
      "format": "png",
      "mime_type": "image/png",
      "width": 1024,
      "height": 1024,
      "bytes": 760034,
      "revised_prompt": "A simple flat vector icon ...",
      "source": "url",
      "url": "https://example.com/generated.png"
    }
  ],
  "usage": { "input_tokens": 19, "output_tokens": 272, "total_tokens": 291 }
}
```

两个厂商的返回结构一致（同一个 `imageToolOutputSchema`），差异只在可选字段：GPT Image 会返回 `quality` / `background`，Nano Banana 的 `usage` 来自 Gemini 的 `usageMetadata`；`size` 由实际保存图片的像素尺寸推导，`model` 分别是 `GPT_IMAGE_MODEL` / `NANO_BANANA_MODEL` 的实际值。Nano Banana 的 `source` 通常为 `b64_json`（Gemini 用 `inlineData` 返回图片）。

### 本地处理

```json
{
  "operation": "crop_image",
  "source": {
    "path": "/abs/input.png",
    "file_name": "input.png",
    "format": "png",
    "mime_type": "image/png",
    "width": 200,
    "height": 200,
    "bytes": 1874
  },
  "image": {
    "path": "/abs/img-output/crop-blue.png",
    "file_name": "crop-blue.png",
    "format": "png",
    "mime_type": "image/png",
    "width": 100,
    "height": 100,
    "bytes": 423
  },
  "details": {
    "left": 0,
    "top": 100,
    "width": 100,
    "height": 100,
    "source_width": 200,
    "source_height": 200
  }
}
```

渲染工具返回 `{ "operation", "image", "details" }`；`get_image_info` 返回 `{ "operation", "source", "metadata" }`；`extract_palette` 返回 `{ "operation", "source", "colors", "details" }`。

## 本地开发

```bash
npm install
npm run build

# 单元测试（无需 API Key、无需浏览器）
npm test

# 本地工具全量测试（sharp + ECharts + Chromium）
npm run test:local

# GPT Image 真实 API 测试（会消耗额度）
GPT_IMAGE_API_KEY=... GPT_IMAGE_BASE_URL=https://wukong.support/v1 npm run smoke:gpt-image

# Nano Banana 真实 API 测试（会消耗额度）
NANO_BANANA_API_KEY=... NANO_BANANA_BASE_URL=https://wukong.support/v1beta npm run smoke:nano-banana

# 启动 server（stdio）
GPT_IMAGE_API_KEY=... NANO_BANANA_API_KEY=... node dist/index.js
```

作为本地 MCP Server 调试时，把客户端配置中的 `command` 改为 `node`，`args` 改为 `["/绝对路径/dist/index.js"]`。

## License

MIT
