import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

test("copy-static works when the project path contains a dot", async () => {
  const previousDirectory = process.cwd();
  const projectDirectory = await mkdtemp(join(tmpdir(), "legion.copy."));

  try {
    const html = "<!doctype html><title>COPY</title>";
    const sourceDirectory = join(projectDirectory, "src", "renderer", "chrome");
    const moduleDirectory = join(
      projectDirectory,
      "src",
      "modules",
      "test-module"
    );
    await mkdir(sourceDirectory, { recursive: true });
    await mkdir(moduleDirectory, { recursive: true });
    await mkdir(join(projectDirectory, "skills", "app"), { recursive: true });
    await mkdir(join(projectDirectory, "site-templates", "chatgpt"), {
      recursive: true
    });
    await writeFile(join(sourceDirectory, "index.html"), html, "utf8");
    await writeFile(join(sourceDirectory, "main.ts"), "export {};\n", "utf8");
    await writeFile(join(moduleDirectory, "module.json"), "{}\n", "utf8");
    await writeFile(
      join(projectDirectory, "skills", "app", "test.json"),
      "{}\n",
      "utf8"
    );
    await writeFile(
      join(projectDirectory, "site-templates", "chatgpt", "profile.json"),
      "{}\n",
      "utf8"
    );
    await writeFile(
      join(projectDirectory, "site-templates", "chatgpt", "skill.md"),
      "skill\n",
      "utf8"
    );

    process.chdir(projectDirectory);
    const scriptUrl = pathToFileURL(
      join(previousDirectory, "scripts", "copy-static.mjs")
    ).href;
    await import(`${scriptUrl}?test=${Date.now()}`);

    assert.equal(
      await readFile(
        join(projectDirectory, "dist", "renderer", "chrome", "index.html"),
        "utf8"
      ),
      html
    );
    assert.equal(
      await readFile(
        join(projectDirectory, "dist", "modules", "test-module", "module.json"),
        "utf8"
      ),
      "{}\n"
    );
    assert.equal(
      await readFile(
        join(projectDirectory, "dist", "skills", "app", "test.json"),
        "utf8"
      ),
      "{}\n"
    );
    assert.equal(
      await readFile(
        join(projectDirectory, "dist", "site-templates", "chatgpt", "profile.json"),
        "utf8"
      ),
      "{}\n"
    );
    assert.equal(
      await readFile(
        join(projectDirectory, "dist", "site-templates", "chatgpt", "skill.md"),
        "utf8"
      ),
      "skill\n"
    );
  } finally {
    process.chdir(previousDirectory);
    await rm(projectDirectory, { recursive: true, force: true });
  }
});
