// Builds the extension into dist/:
//   extension.js         extension host (Node, CommonJS)
//   webview/results.js   Results panel script (browser)
//   webview/accountForm.js  Add / Edit Account form script (browser)
// Usage: node scripts/build.mjs [--production] [--watch]
import { rmSync } from "node:fs";
import * as esbuild from "esbuild";

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

rmSync("dist", { recursive: true, force: true });

const common = { bundle: true, minify: production, sourcemap: !production, logLevel: "info" };
const builds = [
  {
    ...common,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["vscode"],
  },
  {
    ...common,
    entryPoints: ["src/webview/results.ts"],
    outfile: "dist/webview/results.js",
    platform: "browser",
    format: "iife",
    target: "es2022",
  },
  {
    ...common,
    entryPoints: ["src/webview/accountForm.ts"],
    outfile: "dist/webview/accountForm.js",
    platform: "browser",
    format: "iife",
    target: "es2022",
  },
];

if (watch) {
  for (const options of builds) await (await esbuild.context(options)).watch();
  console.log("Watching src/.");
} else {
  await Promise.all(builds.map((options) => esbuild.build(options)));
}
