#!/usr/bin/env node
// Same-origin bridge to the unmodified Motion Showreel Node editor backend.
import http from "node:http";
import { useHermesMediaTools } from './hermes-launch.mjs';
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readRepositoryFile, repositoryIndex } from "./repository-files.mjs";
import { createAgentApi } from "./agent-api.mjs";
import { validPathComponent, workbenchPaths } from "./runtime-paths.mjs";
import { connectionUrl, publishConnection, runningConnection } from "./workbench-connection.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  dist = path.join(root, "public");
const repositoryRoot = path.resolve(root, "..");
const skill = path.join(repositoryRoot, "vendor/skills/motion-showreel");
const paths = workbenchPaths();
useHermesMediaTools();
let agents;
try {
  agents = createAgentApi({ root: paths.data, repositoryRoot });
} catch (error) {
  if (error.code !== 'WORKBENCH_IN_USE') throw error;
  const connection = await runningConnection(paths);
  await new Promise(resolve => process.stdout.write(
    `复用正在运行的工作台和任务目录。\nMXStudio 工作台：${connectionUrl(connection)}\n`,
    resolve,
  ));
  process.exit(0);
}
await import(pathToFileURL(path.join(dist, "motion/scene/core.js")).href);
const { formats } = globalThis.XixiMotion;
const runtimes = new Map(),
  pending = new Map();
const mime = {
  ".html": "text/html;charset=utf-8",
  ".js": "text/javascript;charset=utf-8",
  ".mjs": "text/javascript;charset=utf-8",
  ".css": "text/css;charset=utf-8",
  ".json": "application/json;charset=utf-8",
  ".png": "image/png",
  ".woff": "font/woff",
  ".svg": "image/svg+xml",
};
const json = (res, status, data) => {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(data));
};
async function runtime(
  topic,
  style,
  stage,
  aspect = "portrait",
  revision = 1,
  task = "demo",
) {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    revision > 1000000000 ||
    !/^[a-z0-9-]{1,64}$/.test(task)
  )
    throw Error("Invalid input version");
  if (!Object.hasOwn(formats, aspect)) throw Error("Invalid output format");
  if (
    !["technical", "paper", "editorial"].includes(style) ||
    ![0, 1, 2].includes(topic) ||
    ![5, 6, 7].includes(stage)
  )
    throw Error("Invalid project selection");
  const id = `${topic}-${style}-${aspect}-${stage}-${revision}-${task}`;
  if (runtimes.has(id)) return { id, ...runtimes.get(id) };
  if (!pending.has(id))
    pending.set(
      id,
      (async () => {
        const { createEditorServer } = await import(
          pathToFileURL(path.join(skill, "scripts/editor.mjs")).href
        );
        const dir = path.join(
          paths.previews,
          `${task}-${revision}-${topic}-${style}-${aspect}`,
        );
        fs.mkdirSync(dir, { recursive: true });
        for (const name of [
          "index.html",
          "scene.js",
          "core.js",
          "timeline.js",
          "xixi-sans.woff",
        ])
          fs.copyFileSync(
            path.join(dist, "motion/scene", name),
            path.join(dir, name),
          );
        fs.writeFileSync(
          path.join(dir, "runtime-settings.js"),
          `window.XixiRuntime = ${JSON.stringify({ topic, style, aspect })};\n`,
        );
        fs.writeFileSync(
          path.join(dir, "timeline.js"),
          fs
            .readFileSync(path.join(dir, "timeline.js"), "utf8")
            .replace(
              /SIZE\s*=\s*['"][0-9]+x[0-9]+['"]/,
              `SIZE='${formats[aspect].width}x${formats[aspect].height}'`,
            ),
        );
        fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
        const result = await createEditorServer(dir, {
          size: `${formats[aspect].width}x${formats[aspect].height}`,
          fps: 30,
          allowExport: stage === 7,
          readOnly: stage !== 7,
        });
        runtimes.set(id, result);
        return result;
      })(),
    );
  try {
    return { id, ...(await pending.get(id)) };
  } catch (e) {
    pending.delete(id);
    throw e;
  }
}
const server = http.createServer(async (req, res) => {
  try {
    const port = server.address().port,
      allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!allowed.includes(req.headers.host))
      return json(res, 403, { error: "Invalid host" });
    if (
      req.headers.origin &&
      !allowed.some((h) => req.headers.origin === `http://${h}`)
    )
      return json(res, 403, { error: "Invalid origin" });
    const url = new URL(req.url, "http://localhost");
    if (await agents.handle(req, res, url)) return;
    if (req.method === "GET" && url.pathname === "/api/repository")
      return json(res, 200, repositoryIndex(repositoryRoot));
    if (
      req.method === "GET" &&
      (url.pathname === "/api/repository/file" ||
        url.pathname.startsWith("/repository/"))
    ) {
      try {
        const relative =
          url.pathname === "/api/repository/file"
            ? url.searchParams.get("path") || ""
            : decodeURIComponent(url.pathname.slice("/repository/".length));
        const file = readRepositoryFile(repositoryRoot, relative);
        if (url.pathname === "/api/repository/file")
          return json(res, 200, file);
        res.writeHead(200, {
          "Content-Type": "text/plain;charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(file.content);
        return;
      } catch {
        return json(res, 404, {
          schema_version: 1,
          error_message: "Document not available",
        });
      }
    }
    if (url.pathname === "/__workbench/runtime" && req.method === "GET") {
      try {
        const r = await runtime(
          Number(url.searchParams.get("topic")),
          url.searchParams.get("style"),
          Number(url.searchParams.get("stage")),
          url.searchParams.get("aspect") || "portrait",
          Number(url.searchParams.get("revision") || 1),
          url.searchParams.get("task") || "demo",
        );
        return json(res, 200, {
          schema_version: 1,
          base: `/__motion-runtime/${r.id}`,
        });
      } catch (error) {
        return json(res, 400, {
          schema_version: 1,
          error_message: error.message,
        });
      }
    }
    const match =
      /^\/__motion-runtime\/([0-2]-(?:technical|paper|editorial)-(?:portrait|landscape|square)-[567]-[0-9]+-[a-z0-9-]+)(\/.*)$/.exec(
        url.pathname,
      );
    if (match) {
      const editor = runtimes.get(match[1]);
      if (!editor) return json(res, 404, { error: "Editor not ready" });
      const target = new URL(editor.url),
        headers = { ...req.headers, host: target.host };
      delete headers.origin;
      const upstream = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: match[2] + url.search,
          method: req.method,
          headers,
        },
        (r) => {
          res.writeHead(r.statusCode, r.headers);
          r.pipe(res);
        },
      );
      upstream.on("error", (e) => {
        if (!res.headersSent) json(res, 502, { error: e.message });
        else res.destroy();
      });
      req.pipe(upstream);
      return;
    }
    if (!["GET", "HEAD"].includes(req.method))
      return json(res, 405, { error: "Unsupported method" });
    const rel = decodeURIComponent(
        ["/", "/index.html", "/demo.html"].includes(url.pathname) ? "/live.html" : url.pathname,
      ),
      file = path.resolve(dist, "." + rel),
      base = fs.realpathSync(dist);
    if (
      rel.includes("\\") ||
      !rel.slice(1).split("/").every(validPathComponent) ||
      !file.startsWith(dist + path.sep) ||
      !fs.existsSync(file) ||
      !fs.statSync(file).isFile() ||
      !fs.realpathSync(file).startsWith(base + path.sep)
    )
      return json(res, 404, { error: "Not found" });
    res.writeHead(200, {
      "Content-Type": mime[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    if (req.method === "HEAD") res.end();
    else fs.createReadStream(file).pipe(res);
  } catch (e) {
    if (!res.headersSent) json(res, 500, { error: e.message });
    else res.destroy();
  }
});
const port = Number(process.env.XIXI_PORT || 4173);
let removeConnection;
server.once('error', async error => {
  console.error(`工作台启动失败：${error.message}`);
  removeConnection?.();
  await agents.close();
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => {
  const port = server.address().port;
  try { removeConnection = publishConnection(paths, port, agents.uiToken); }
  catch (error) { server.emit('error', error); server.close(); return; }
  agents.runner.baseUrl = `http://127.0.0.1:${port}`;
  console.log(`执行环境：${agents.runner.settings.system} · ${agents.runner.settings.label}\n${agents.runner.settings.hint}`);
  console.log(
    `MXStudio 工作台：${connectionUrl({ port, token:agents.uiToken })}\n任务目录：${agents.store.root}\nMotion Showreel：${skill}\n本机任务由 ${agents.runner.id === 'acp' ? agents.runner.config.name+'（ACP）' : 'Hermes'} 执行；每步等待工作台确认。`,
  );
});
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  removeConnection?.();
  await agents.close();
  await Promise.all([...runtimes.values()].map((e) => e.close()));
  server.closeAllConnections();
  server.close(() => process.exit(0));
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, close);
if (typeof process.send === 'function') process.once('disconnect', close);
