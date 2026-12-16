import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const sourceRoot = resolve(process.cwd(), "../modules");
const targetRoot = resolve(process.cwd(), "../release/modules");

let entries;
try {
  entries = await readdir(sourceRoot, { withFileTypes: true });
} catch {
  entries = [];
}
const archives = entries.filter(
  (entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".zip")
);
if (!archives.length) process.exit(0);

await mkdir(targetRoot, { recursive: true });
for (const archive of archives) {
  await copyFile(join(sourceRoot, archive.name), join(targetRoot, archive.name));
}
