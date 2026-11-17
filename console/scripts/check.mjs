import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function checkDirectory(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) checkDirectory(file);
    if (entry.isFile() && /\.m?js$/.test(file)) {
      const result = spawnSync(process.execPath, ["--check", file], {
        stdio: "inherit",
      });
      if (result.status !== 0) process.exit(result.status || 1);
    }
  }
}
for (const name of ["public", "scripts", "tests"])
  checkDirectory(path.join(root, name));

const repositoryRoot = path.resolve(root, "..");
const lock = JSON.parse(
  fs.readFileSync(path.join(repositoryRoot, "vendor/sources.lock.json")),
);
let count = 0;
for (const source of lock.sources) {
  for (const file of source.files) {
    const bytes = fs.readFileSync(
      path.join(repositoryRoot, source.local_directory, file.path),
    );
    const digest = createHash("sha1")
      .update(`blob ${bytes.length}\0`)
      .update(bytes)
      .digest("hex");
    if (bytes.length !== file.bytes || digest !== file.git_blob_sha)
      throw new Error(`Vendor changed: ${source.id}/${file.path}`);
    count++;
  }
}
console.log(
  `JavaScript syntax passed; ${count} pinned vendor files match sources.lock.json.`,
);
