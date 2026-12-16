import { statSync } from "node:fs";
import { cp } from "node:fs/promises";
import { extname, resolve } from "node:path";

const root = process.cwd();
const staticExtensions = new Set([".html", ".css", ".svg"]);
const moduleExtensions = new Set([
  ".html",
  ".css",
  ".svg",
  ".json",
  ".md"
]);

async function copyStatic(source, destination, extensions) {
  await cp(resolve(root, source), resolve(root, destination), {
    recursive: true,
    filter: (sourcePath) => {
      if (/[\\/](node_modules|dist)([\\/]|$)/.test(sourcePath)) return false;
      return (
        statSync(sourcePath).isDirectory() ||
        extensions.has(extname(sourcePath))
      );
    }
  });
}

await copyStatic("src/renderer", "dist/renderer", staticExtensions);
await copyStatic("src/modules", "dist/modules", moduleExtensions);
await copyStatic("skills", "dist/skills", new Set([".json", ".md"]));
await copyStatic("site-templates", "dist/site-templates", new Set([".json", ".md"]));
