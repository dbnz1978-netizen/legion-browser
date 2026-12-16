import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const sourceRoot = process.cwd();
const backupDirectory = join(sourceRoot, ".release-data-backup");
const dataDirectory = join(sourceRoot, "..", "release", "win-unpacked", "data");

if (!existsSync(backupDirectory)) process.exit(0);
rmSync(dataDirectory, { recursive: true, force: true });
cpSync(backupDirectory, dataDirectory, { recursive: true });
rmSync(backupDirectory, { recursive: true, force: true });
