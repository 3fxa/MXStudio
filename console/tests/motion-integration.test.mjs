import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("scene output is independent of call order, and style/topic changes affect the scene", () => {
  const context = vm.createContext({});
  vm.runInContext(
    fs.readFileSync(path.join(root, "public/motion/scene/core.js"), "utf8"),
    context,
  );
  const draw = context.XixiMotion.sceneSvg;
  const a = draw({ time: 36.5, topic: 0, style: "technical" });
  assert.doesNotMatch(a, /<image|mascot|xixi-maker/);
  draw({ time: 1, topic: 2, style: "paper" });
  assert.equal(draw({ time: 36.5, topic: 0, style: "technical" }), a);
  assert.notEqual(draw({ time: 36.9, topic: 0, style: "technical" }), a);
  assert.notEqual(draw({ time: 36.5, topic: 0, style: "paper" }), a);
  assert.notEqual(draw({ time: 36.5, topic: 1, style: "technical" }), a);
  for (const t of [0, 12, 24, 36, 48, 60, 72])
    assert.doesNotMatch(draw({ time: t }), /NaN|undefined/);
  const portrait = draw({ aspect: "portrait", time: 36.5 });
  const landscape = draw({ aspect: "landscape", time: 36.5 });
  const square = draw({ aspect: "square", time: 36.5 });
  assert.match(portrait, /width="1080" height="1920" viewBox="0 0 540 960"/);
  assert.match(landscape, /width="1920" height="1080" viewBox="0 0 960 540"/);
  assert.match(square, /width="1080" height="1080" viewBox="0 0 720 720"/);
  assert.match(portrait, /M270 326V377/); // Portrait reflows Query above the cache.
  assert.doesNotMatch(landscape, /M270 326V377/);
  assert.equal(draw({ aspect: "invalid" }), draw({ aspect: "portrait" }));
});

test("local workbench proxies the original editor and keeps export disabled until review", async (t) => {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "xixi-motion-test-"));
  const child = spawn(process.execPath, ["scripts/serve-workbench.mjs"], {
    cwd: root,
    env: { ...process.env, XIXI_PORT: "0", XIXI_DATA_DIR: dataRoot },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
    assert.equal(path.dirname(path.resolve(dataRoot)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dataRoot).startsWith("xixi-motion-test-"));
    fs.rmSync(dataRoot, { recursive: true, force: true });
  });
  const origin = await new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(
      () => reject(Error("Server did not start")),
      10000,
    );
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const m = /http:\/\/127\.0\.0\.1:\d+/.exec(out);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", code => { clearTimeout(timer); reject(Error(`Test server exited: ${code}`)); });
  });
  const load = async (s) => {
    const r = await fetch(origin + s);
    assert.equal(r.status, 200);
    return r.json();
  };
  assert.equal((await fetch(origin)).status, 200);
  assert.match(await (await fetch(origin + "/index.html")).text(), /id="create-form"/);
  assert.match(await (await fetch(origin + "/demo.html?example=complete")).text(), /src="live.js"/);
  assert.match(await (await fetch(origin + "/index.html?example=complete")).text(), /src="live.js"/);
  const repository = await load("/api/repository");
  assert.equal(repository.schema_version, 1);
  assert.ok(Array.isArray(repository.narration));
  const guide = await load("/api/repository/file?path=docs/workflow.md");
  assert.equal(guide.content, fs.readFileSync(path.join(root, "../docs/workflow.md"), "utf8"));
  assert.match(guide.sha256, /^[a-f0-9]{64}$/);
  assert.equal(
    (await fetch(origin + "/api/repository/file?path=../AGENTS.md")).status,
    404,
  );
  const early = await load(
    "/__workbench/runtime?topic=0&style=technical&stage=5",
  );
  const project = await load(early.base + "/api/project");
  assert.equal(project.project.canExport, false);
  assert.equal(project.project.readOnly, true);
  const blocked = await fetch(origin + early.base + "/api/jobs", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Showreel-Token": project.token,
    },
    body: JSON.stringify({ type: "export", session: project.session }),
  });
  assert.equal(blocked.status, 403);
  const review = await load(
    "/__workbench/runtime?topic=0&style=technical&stage=7",
  );
  const final = await load(review.base + "/api/project");
  assert.equal(final.project.canExport, true);
  assert.equal(final.project.readOnly, false);
  assert.equal(final.project.size, "1080x1920");
  const saved = await fetch(origin + review.base + "/api/session", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Showreel-Token": final.token,
    },
    body: JSON.stringify(final.session),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(
    (await load(review.base + "/api/project")).session,
    final.session,
  );
  assert.equal(
    (await fetch(origin + review.base + "/project/core.js")).status,
    200,
  );
  assert.equal(
    (await fetch(origin + review.base + "/project/xixi-sans.woff")).status,
    200,
  );
  const forbidden = await fetch(origin + review.base + "/api/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(final.session),
  });
  assert.equal(forbidden.status, 403);
  const nextInput = await load(
    "/__workbench/runtime?topic=0&style=technical&stage=7&revision=2&task=demo",
  );
  assert.notEqual(nextInput.base, review.base);
  const otherTask = await load(
    "/__workbench/runtime?topic=0&style=technical&stage=7&revision=2&task=next-episode",
  );
  assert.notEqual(otherTask.base, nextInput.base);
  for (const [aspect, size] of [
    ["landscape", "1920x1080"],
    ["square", "1080x1080"],
  ]) {
    const variant = await load(
      `/__workbench/runtime?topic=0&style=technical&stage=7&aspect=${aspect}`,
    );
    assert.notEqual(variant.base, review.base);
    const data = await load(variant.base + "/api/project");
    assert.equal(data.project.size, size);
    assert.notEqual(
      data.project.sourceSignature,
      final.project.sourceSignature,
    );
    const timeline = await (
      await fetch(origin + variant.base + "/project/timeline.js")
    ).text();
    assert.match(timeline, new RegExp(`SIZE='${size}'`));
    const settings = await (
      await fetch(origin + variant.base + "/project/runtime-settings.js")
    ).text();
    assert.ok(settings.includes(`\"aspect\":\"${aspect}\"`));
  }
  const invalid = await fetch(
    origin +
      "/__workbench/runtime?topic=0&style=technical&stage=7&aspect=invalid",
  );
  assert.equal(invalid.status, 400);
});
