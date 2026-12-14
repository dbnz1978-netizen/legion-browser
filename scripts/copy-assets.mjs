import { cp, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const rendererSource = resolve(root, "src/renderer");
const rendererOutput = resolve(root, "dist/renderer");

await mkdir(resolve(rendererOutput, "assets"), { recursive: true });
await cp(resolve(rendererSource, "index.html"), resolve(rendererOutput, "index.html"));
await cp(resolve(rendererSource, "styles.css"), resolve(rendererOutput, "styles.css"));
await cp(
  resolve(rendererSource, "assets/icons"),
  resolve(rendererOutput, "assets/icons"),
  { recursive: true }
);

process.stdout.write("Renderer HTML, CSS and SVG assets copied.\n");
