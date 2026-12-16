import { rmSync } from "node:fs";
import { join } from "node:path";

const releaseDirectory = join(process.cwd(), "..", "release");

for (const name of ["builder-debug.yml", "builder-effective-config.yaml"]) {
  rmSync(join(releaseDirectory, name), { force: true });
}
