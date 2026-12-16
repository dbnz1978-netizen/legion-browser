import { app } from "electron";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

export function configurePortableUserData(): string {
  const baseDirectory = app.isPackaged
    ? dirname(app.getPath("exe"))
    : app.getAppPath();
  const dataDirectory = join(
    baseDirectory,
    app.isPackaged ? "data" : ".dev-data"
  );

  mkdirSync(dataDirectory, { recursive: true });
  app.setPath("userData", dataDirectory);
  app.setPath("sessionData", dataDirectory);
  return dataDirectory;
}
