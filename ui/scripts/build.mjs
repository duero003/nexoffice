import tailwind from "bun-plugin-tailwind";
import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "..", "public");
await mkdir(publicDir, { recursive: true });
await rm(path.join(publicDir, "app.js"), { force: true });
await rm(path.join(publicDir, "styles.css"), { force: true });

const result = await Bun.build({
  entrypoints: [path.join(root, "src/main.tsx")],
  outdir: publicDir,
  root,
  target: "browser",
  format: "esm",
  minify: true,
  sourcemap: "none",
  plugins: [tailwind],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  naming: {
    entry: "[name].[ext]",
    asset: "[name].[ext]",
  },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

// Bun names the bundle and extracted CSS after the source entry. The
// published page keeps stable file names, whatever the source is called.
const generated = result.outputs.map((output) => path.basename(output.path));
const jsFiles = generated.filter((file) => file.endsWith(".js"));
const cssFiles = generated.filter((file) => file.endsWith(".css"));
if (jsFiles.length !== 1 || cssFiles.length !== 1) {
  console.error(`Expected one JS and one CSS file, found: ${generated.join(", ") || "none"}`);
  process.exit(1);
}
await rename(path.join(publicDir, jsFiles[0]), path.join(publicDir, "app.js"));
await rename(path.join(publicDir, cssFiles[0]), path.join(publicDir, "styles.css"));

console.log("Built public/app.js and public/styles.css");
