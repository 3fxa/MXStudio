import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { validPathComponent } from "./runtime-paths.mjs";

const roots = new Set(["narration", "episodes", "resources", "docs"]);
const rootFiles = new Set(["README.md", "LICENSE"]);

// Keep existing local document links readable after the documentation moved.
const documentMoves = new Map([
  ["CONTRIBUTING.md", "docs/development.md"],
  ["docs/architecture.md", "docs/development.md"],
  ["docs/code-conventions.md", "docs/development.md"],
  ["docs/agent-collaboration.md", "docs/development.md"],
  ["docs/video-runtime.md", "docs/install.md"],
  ["docs/agent-workbench-api.md", "docs/workbench-api.md"],
  ["docs/console-interface.md", "docs/workbench-api.md"],
]);

export function readRepositoryFile(repositoryRoot, relative) {
  const document = documentMoves.get(relative) ?? relative;
  const parts = document.split("/");
  const allowed =
    rootFiles.has(document) ||
    (roots.has(parts[0]) && document.endsWith(".md"));
  if (
    !allowed ||
    parts.some((part) => !validPathComponent(part) || part.startsWith(".") || part.includes("\\"))
  ) {
    throw new Error("File is outside the repository reading scope");
  }
  let file = repositoryRoot;
  for (const part of parts) {
    file = path.join(file, part);
    if (fs.lstatSync(file).isSymbolicLink())
      throw new Error("Symbolic links are not served");
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 512 * 1024)
    throw new Error("File is not a supported document");
  const bytes = fs.readFileSync(file);
  return {
    schema_version: 1,
    path: relative,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    content: bytes.toString("utf8"),
  };
}

export function repositoryIndex(repositoryRoot) {
  const narration = [];
  const visit = (directory, prefix) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || entry.name.startsWith(".")) continue;
      const relative = prefix + "/" + entry.name;
      if (entry.isDirectory())
        visit(path.join(directory, entry.name), relative);
      if (
        entry.isFile() &&
        entry.name.endsWith(".md") &&
        entry.name !== "README.md"
      ) {
        const { content, ...metadata } = readRepositoryFile(
          repositoryRoot,
          relative,
        );
        narration.push(metadata);
      }
    }
  };
  const directory = path.join(repositoryRoot, "narration");
  if (fs.existsSync(directory) && !fs.lstatSync(directory).isSymbolicLink())
    visit(directory, "narration");
  narration.sort((a, b) => a.path.localeCompare(b.path));
  return { schema_version: 1, narration };
}
