import AdmZip from "adm-zip";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const sourceRoot = resolve(process.cwd(), "dist/modules");
const outputRoot = resolve(process.cwd(), "../modules");

await mkdir(outputRoot, { recursive: true });

let modules;
try {
  modules = await readdir(sourceRoot, { withFileTypes: true });
} catch {
  modules = [];
}

for (const entry of modules) {
  if (!entry.isDirectory()) continue;
  const moduleDirectory = join(sourceRoot, entry.name);
  const manifestPath = join(moduleDirectory, "module.json");
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    continue;
  }
  if (
    typeof manifest?.id !== "string" ||
    typeof manifest?.version !== "string"
  ) {
    continue;
  }
  const zip = new AdmZip();
  for (const file of await listFiles(moduleDirectory)) {
    const relativePath = relative(moduleDirectory, file).replace(/\\/g, "/");
    zip.addFile(relativePath, await readFile(file));
  }
  const output = join(
    outputRoot,
    `${safeName(manifest.id)}-${safeName(manifest.version)}.zip`
  );
  await writeFile(output, zip.toBuffer());
  console.log(`Module archive: ${relative(process.cwd(), output)}`);
}

async function listFiles(directory) {
  const result = [];
  for (const entry of await readdir(directory)) {
    const fullPath = join(directory, entry);
    const info = await stat(fullPath);
    if (info.isDirectory()) result.push(...(await listFiles(fullPath)));
    else result.push(fullPath);
  }
  return result;
}

function safeName(value) {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}
