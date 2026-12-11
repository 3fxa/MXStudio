import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  readRepositoryFile,
  repositoryIndex,
} from "../scripts/repository-files.mjs";

test("narration is indexed by relative path and actual file version", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xixi-repository-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "narration"));
  fs.writeFileSync(path.join(root, "narration/README.md"), "入口");
  fs.writeFileSync(
    path.join(root, "narration/ep-001.md"),
    "一个已确认的知识点。\n",
  );
  const first = repositoryIndex(root);
  assert.equal(first.schema_version, 1);
  assert.equal(first.narration.length, 1);
  assert.equal(first.narration[0].path, "narration/ep-001.md");
  assert.equal(
    first.narration[0].sha256,
    createHash("sha256").update("一个已确认的知识点。\n").digest("hex"),
  );
  assert.equal(
    readRepositoryFile(root, "narration/ep-001.md").content,
    "一个已确认的知识点。\n",
  );
  fs.writeFileSync(path.join(root, "narration/ep-001.md"), "修订后的原稿");
  assert.notEqual(
    repositoryIndex(root).narration[0].sha256,
    first.narration[0].sha256,
  );
});

test("moved documentation can be read from old local links", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xixi-docs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "docs"));
  fs.writeFileSync(path.join(root, "docs/development.md"), "# 开发与协作");
  const current = readRepositoryFile(root, "docs/development.md");
  const previous = readRepositoryFile(root, "CONTRIBUTING.md");
  assert.deepEqual(previous, { ...current, path: "CONTRIBUTING.md" });
  assert.equal(readRepositoryFile(root, "docs/code-conventions.md").sha256, current.sha256);
});

test("repository reader rejects traversal, secrets, oversized files and symlinks", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "xixi-reader-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "narration"));
  fs.writeFileSync(path.join(root, ".env"), "private");
  const outside = path.join(root, "private");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "linked.md"), "private");
  fs.symlinkSync(outside, path.join(root, "narration/linked"), "junction");
  fs.writeFileSync(
    path.join(root, "narration/large.md"),
    "x".repeat(512 * 1024 + 1),
  );
  for (const file of [
    ".env",
    "../README.md",
    "narration/../.env",
    "narration/linked/linked.md",
    "narration/large.md",
    "narration/secret.json",
    "/README.md",
  ]) {
    assert.throws(() => readRepositoryFile(root, file));
  }
});
