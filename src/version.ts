import { readFileSync } from "node:fs";

interface PackageManifest {
  name: string;
  version: string;
}

const manifest = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as PackageManifest;

/** npm package name (used in npx instructions). */
export const PACKAGE_NAME = manifest.name;
/** Product/command name exposed to MCP clients. */
export const SERVER_NAME = "img-mcp-server";
export const SERVER_VERSION = manifest.version;
