import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const releaseDir = join(process.cwd(), "release");
const tag = process.argv[2];

if (!tag || !/^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(tag)) {
  throw new Error("Pass a release tag such as v0.1.0.");
}

const packageJson = JSON.parse(
  await readFile(join(process.cwd(), "package.json"), "utf8")
);
const versionFromTag = tag.slice(1).split(/[+-]/, 1)[0];
if (packageJson.version !== versionFromTag) {
  throw new Error("Release tag " + tag + " does not match package.json version " + packageJson.version + ".");
}

const repository = process.env.GITHUB_REPOSITORY;
if (!repository) {
  throw new Error("GITHUB_REPOSITORY must be set.");
}

const names = (await readdir(releaseDir))
  .filter((name) => /\.(exe|zip)$/i.test(name))
  .sort();

if (!names.some((name) => /\.exe$/i.test(name))) {
  throw new Error("Windows installer EXE was not found in release/.");
}
if (!names.some((name) => /\.zip$/i.test(name))) {
  throw new Error("Windows ZIP package was not found in release/.");
}

const files = [];
for (const name of names) {
  const path = join(releaseDir, name);
  const [contents, fileStat] = await Promise.all([
    readFile(path),
    stat(path)
  ]);
  files.push({
    name: basename(name),
    size: fileStat.size,
    sha256: createHash("sha256").update(contents).digest("hex"),
    url: "https://github.com/" + repository + "/releases/download/" + tag + "/" + encodeURIComponent(name)
  });
}

const manifest = {
  schemaVersion: 1,
  product: "LEGION",
  version: packageJson.version,
  tag,
  platform: "win32",
  architecture: "x64",
  publishedAt: new Date().toISOString(),
  files
};

await writeFile(
  join(releaseDir, "update-manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
  "utf8"
);
console.log("Created release/update-manifest.json");
