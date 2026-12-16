import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const sourceRoot = process.cwd();
const releaseDirectory = join(sourceRoot, "..", "release");
const dataDirectory = join(releaseDirectory, "win-unpacked", "data");
const backupDirectory = join(sourceRoot, ".release-data-backup");

if (existsSync(dataDirectory)) {
  rmSync(backupDirectory, { recursive: true, force: true });
  cpSync(dataDirectory, backupDirectory, { recursive: true });
}
rmSync(releaseDirectory, { recursive: true, force: true });
