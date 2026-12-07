#!/usr/bin/env node
// Same-origin bridge to the unmodified Motion Showreel Node editor backend.
import http from "node:http";
import { createSceneEditor } from "./motion-project.mjs";
import { randomBytes } from "node:crypto";
import { useHermesMediaTools } from './hermes-launch.mjs';
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readRepositoryFile, repositoryIndex } from "./repository-files.mjs";
import { createAgentApi } from "./agent-api.mjs";
import { acpConfig } from "./acp-runner.mjs";
import { validPathComponent, workbenchProfiles } from "./runtime-paths.mjs";
import { connectionUrl, loadConnectionPreferences, publishConnection, runningConnection, saveConnectionPreferences } from "./workbench-connection.mjs";
import { playTaskAttention } from "./task-attention-sound.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  dist = path.join(root, "public");
const repositoryRoot = path.resolve(root, "..");
const skill = path.join(repositoryRoot, "vendor/skills/motion-showreel");
const { primary, profiles } = workbenchProfiles();
const primaryPaths = profiles.find(profile => profile.executor === primary);
// Combined workbenches share one connection even if the primary executor changes.
const connectionData = profiles[0].data;
const savedConnection = loadConnectionPreferences(connectionData);
const requestedPort = process.env.XIXI_PORT ? Number(process.env.XIXI_PORT) : null;
if (requestedPort !== null && (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535))
  throw Error('端口应为0–65535');
const autoPort = requestedPort === null || requestedPort === 0;
let preferredPort = autoPort ? savedConnection.port ?? requestedPort ?? 4173 : requestedPort;
useHermesMediaTools();
const uiToken = savedConnection.token ?? randomBytes(32).toString('hex');
const configured = profiles.map(profile => ({
  ...profile, acpConfig:profile.provider === 'acp' ? acpConfig(profile.config) : undefined,
}));
const executors = configured.map(({ executor, provider, acpConfig }) => ({
  id:executor, name:acpConfig?.name || 'Hermes', provider,
}));
const agents = new Map();
for (const profile of configured) {
  const { data, executor, provider, acpConfig } = profile;
  try {
    const agent = createAgentApi({
      root:data, repositoryRoot, uiToken, provider, acpConfig, executor, executors,
    });
    agent.store.on('attention', () => { void playTaskAttention().catch(() => {}); });
    agents.set(executor, agent);
  } catch (error) {
    await Promise.all([...agents.values()].map(agent => agent.close()));
    if (error.code !== 'WORKBENCH_IN_USE') throw error;
    if (agents.size) throw Error('另一个执行器仍在独立运行。请关闭旧工作台后再启动合并工作台。');
    const connection = await runningConnection(profile);
    await new Promise(resolve => process.stdout.write(
      `复用正在运行的工作台和任务目录。\nMXStudio 工作台：${connectionUrl(connection)}\n`,
      resolve,
    ));
    process.exit(0);
  }
}
const primaryAgent = agents.get(primary);

function requestAgent(req, url) {
  const requested = req.headers['x-workbench-executor'];
  let selected = requested ? agents.get(requested) : primaryAgent;
  if (!selected && url.pathname !== '/api/agent/session') return;
  selected ||= primaryAgent;
  const match = /^\/api\/tasks\/([a-f0-9-]{36})(?:\/runs\/([a-f0-9-]{36}))?(?:\/|$)/.exec(url.pathname);
  const taskId = match?.[1] || (url.pathname === '/api/agent/session' && url.searchParams.get('task'));
  if (match?.[2] && !requested) {
    const owner = [...agents.values()].find(agent => agent.runner.jobs?.get(taskId)?.runId === match[2]);
    if (owner) return owner;
  }
  if ((!requested || url.pathname === '/api/agent/session') &&
      taskId && /^[a-f0-9-]{36}$/.test(taskId) && !selected.store.has(taskId)) {
    return [...agents.values()].find(agent => agent.store.has(taskId)) || selected;
  }
  return selected;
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
          primaryPaths.previews,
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
        const result = await createSceneEditor(createEditorServer, dir, {
          size: `${formats[aspect].width}x${formats[aspect].height}`,
          fps: 30,
          allowExport: false,
          readOnly: true,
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
    if (url.pathname.startsWith('/api/agent/') || url.pathname.startsWith('/api/tasks') || url.pathname === '/api/bilibili/logout') {
      const agent = requestAgent(req, url);
      if (!agent) return json(res, 400, { error:"执行器不在当前工作台中" });
      if (await agent.handle(req, res, url)) return;
    }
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
const removeConnections = [];
let oldEntry;
function redirectOldEntry(port, destination) {
  const server = http.createServer((req,res) => {
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host) || !['GET','HEAD'].includes(req.method)) {
      return json(res, 403, { error:"Invalid request" });
    }
    const url = new URL('/' + req.url.replace(/^\/+/, ''), 'http://127.0.0.1');
    if (!['/', '/index.html', '/demo.html'].includes(url.pathname)) return json(res, 404, { error:"Not found" });
    res.writeHead(302, { Location:`http://127.0.0.1:${destination}${url.pathname}${url.search}#`, 'Cache-Control':'no-store' });
    res.end();
  });
  server.on('error', error => console.error(`旧入口 ${port} 未能转发：${error.message}`));
  server.listen(port,'127.0.0.1');
  return server;
}
server.on('error', async error => {
  if (!server.listening && autoPort && preferredPort && error.code === 'EADDRINUSE') {
    console.log(`端口 ${preferredPort} 已被占用，正在选择空闲端口。`);
    preferredPort = 0;
    server.listen(0, '127.0.0.1');
    return;
  }
  console.error(`工作台启动失败：${error.message}`);
  await close(1);
});
server.once('listening', () => {
  const port = server.address().port;
  try {
    saveConnectionPreferences(connectionData, {port, token:uiToken});
    for (const profile of profiles) removeConnections.push(publishConnection(profile, port, uiToken));
  }
  catch (error) { server.emit('error', error); return; }
  for (const agent of agents.values()) agent.runner.baseUrl = `http://127.0.0.1:${port}`;
  const legacyPort = Number(process.env.XIXI_LEGACY_PORT || 0);
  if (Number.isInteger(legacyPort) && legacyPort > 0 && legacyPort <= 65535 && legacyPort !== port)
    oldEntry = redirectOldEntry(legacyPort, port);
  console.log(`执行环境：${primaryAgent.runner.settings.system} · ${primaryAgent.runner.settings.label}\n${primaryAgent.runner.settings.hint}`);
  console.log(
    `MXStudio 工作台：${connectionUrl({ port, token:uiToken })}\n任务目录：${primaryAgent.store.root}\nMotion Showreel：${skill}\n可用执行器：${executors.map(item => item.name).join('、')}`,
  );
});
let closing = false;
async function close(exitCode) {
  if (closing) return;
  closing = true;
  removeConnections.forEach(remove => remove());
  await Promise.all([...agents.values()].map(agent => agent.close()));
  await Promise.all([...runtimes.values()].map((e) => e.close()));
  oldEntry?.closeAllConnections();
  oldEntry?.close();
  server.closeAllConnections();
  server.close(() => process.exit(exitCode));
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => close(0));
if (typeof process.send === 'function') process.once('disconnect', () => close(0));
server.listen(preferredPort, '127.0.0.1');
