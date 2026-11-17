/* Transport adapter: original Motion Showreel editor, static preview or local backend. */
(function () {
  const params = new URLSearchParams(location.search),
    style = ["technical", "paper", "editorial"].includes(params.get("style"))
      ? params.get("style")
      : "technical",
    topic = Math.min(2, Math.max(0, Number(params.get("topic")) || 0)),
    stage = [5, 6, 7].includes(Number(params.get("stage")))
      ? Number(params.get("stage"))
      : 7,
    revision = Math.max(1, Number(params.get("revision")) || 1);
  const format = window.XixiMotion.formatFor(params.get("aspect")),
    aspect = format.id;
  const task = /^[a-z0-9-]{1,64}$/.test(params.get("task") || "")
    ? params.get("task")
    : "demo";
  const key = `xixi-console-motion-${task}-${topic}-${style}-${aspect}-${revision}`,
    names = ["KV Cache", "Prefill / Decode", "连续批处理"];
  let base = null,
    project = null,
    session = null;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const ready = (async () => {
    if (["127.0.0.1", "localhost"].includes(location.hostname)) {
      try {
        const r = await fetch(
          `/__workbench/runtime?topic=${topic}&style=${style}&stage=${stage}&aspect=${aspect}&revision=${revision}&task=${task}`,
          { cache: "no-store" },
        );
        if (r.ok) {
          const d = await r.json();
          if (/^\/__motion-runtime\/[a-z0-9-]+$/.test(d.base)) base = d.base;
        }
      } catch {}
    }
    const label = document.getElementById("runtime-label");
    if (label) label.textContent = base ? "本机工作区" : "在线预览";
    document.getElementById("local-workspace").hidden = !!base;
    const exportButton = document.getElementById("export");
    exportButton.title = base ? "预览确认后导出 MP4" : "MP4 导出需启动本机服务";
  })();
  async function api(url, data) {
    await ready;
    if (base) {
      const r = await fetch(
        base + url,
        data === undefined
          ? { cache: "no-store" }
          : {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Showreel-Token": window.__xixiEditorToken || "",
              },
              body: JSON.stringify(data),
            },
      );
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "工作区请求失败");
      if (d.token) window.__xixiEditorToken = d.token;
      if (d.project) d.project.name = names[topic] + " · 无声示例";
      if (d.result?.url?.startsWith("/project/"))
        d.result.url = base + d.result.url;
      return d;
    }
    if (url === "/api/project") {
      project = {
        version: 1,
        name: names[topic] + " · 无声示例",
        size: `${format.width}x${format.height}`,
        fps: 30,
        duration: 72,
        page: "index.html",
        originalAudio: null,
        tracks: [],
        duckDb: 0,
        intervals: [],
        notes: [],
        shots: [
          "提出问题",
          "建立概念",
          "展示机制",
          "关系变化",
          "技术边界",
          "一句话回顾",
        ].map((id, i) => ({ id, t0: i * 12, t1: (i + 1) * 12 })),
        sourceSignature: key,
        canExport: false,
        readOnly: stage !== 7,
      };
      session = { version: 1, sourceSignature: key, tracks: [] };
      try {
        const saved = JSON.parse(localStorage.getItem(key));
        if (
          saved?.sourceSignature === key &&
          saved.version === 1 &&
          Array.isArray(saved.tracks) &&
          saved.tracks.length === 0
        )
          session = saved;
      } catch {}
      return {
        project: clone(project),
        session: clone(session),
        token: "browser-preview",
        restoreWarning: "",
        quality: {},
        activeJob: null,
      };
    }
    if (url === "/api/session") {
      if (
        data?.sourceSignature !== key ||
        data.version !== 1 ||
        !Array.isArray(data.tracks) ||
        data.tracks.length
      )
        throw new Error("编辑记录与当前工程不匹配");
      session = clone(data);
      localStorage.setItem(key, JSON.stringify(session));
      return { session: clone(session) };
    }
    if (url === "/api/jobs" && data?.type === "mix")
      return {
        id: "silent-preview",
        type: "mix",
        status: "complete",
        progress: 1,
        phase: "就绪",
        log: "无声音轨",
        result: { file: null, url: null, original: true, key },
      };
    if (url === "/api/jobs" && data?.type === "export")
      throw new Error("请在本机工作区导出 MP4");
    throw new Error("在线预览暂不支持此操作");
  }
  function sceneURL(p, w, h) {
    const query = new URLSearchParams({
      render: "1",
      w,
      h,
      style,
      topic,
      aspect,
    });
    return base
      ? `${base}/project/${p.page.split("/").map(encodeURIComponent).join("/")}?${query}`
      : `../scene/index.html?${query}`;
  }
  window.XixiTransport = {
    api,
    sceneURL,
    get local() {
      return !!base;
    },
  };
  window.addEventListener("message", (e) => {
    if (
      e.origin !== location.origin ||
      e.source !== parent ||
      e.data?.source !== "xixi-workbench"
    )
      return;
    const editor = window.__showreelEditor;
    if (e.data.type === "seek" && editor?.ready)
      editor
        .seek(Math.max(0, Math.min(72, Number(e.data.time) || 0)))
        .catch(console.error);
  });
  document.getElementById("local-workspace").onclick = () => {
    if (parent !== window)
      parent.postMessage(
        { source: "xixi-motion", type: "local-help" },
        location.origin,
      );
    else
      alert(
        "在原型目录执行 node scripts/serve-workbench.mjs，即可打开本机工作区。",
      );
  };
})();
