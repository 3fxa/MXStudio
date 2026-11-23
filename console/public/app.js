"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.3"/><rect x="14" y="3" width="7" height="7" rx="1.3"/><rect x="3" y="14" width="7" height="7" rx="1.3"/><rect x="14" y="14" width="7" height="7" rx="1.3"/>',
  chart: '<path d="M4 4v16h17M8 15l4-5 4 3 5-8"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  refresh:
    '<path d="M20 7v5h-5M4 17v-5h5M6 7a7 7 0 0 1 12-2l2 3M4 16l2 3a7 7 0 0 0 12-2"/>',
  link: '<path d="m10 13 4-4m-6 6-2 2a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m4 2 2-2a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 0)"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  file: '<path d="M14 3H5v18h14V8Zm0 0v5h5M8 12h8M8 16h6"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18"/>',
  play: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3Z"/>',
  check: '<path d="m5 12 4 4L20 5"/>',
  spark:
    '<path d="m12 2 2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8Z"/>',
  folder: '<path d="M3 7V4h6l3 3h9v14H3Z"/>',
  external: '<path d="M14 3h7v7m0-7L10 14M10 4H3v17h17v-7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
};
const icon = (n) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[n] || icons.file}</svg>`;
const pill = (s, t = "") => `<span class="pill ${t}">${s}</span>`;
const button = (s, a, primary = false, extra = "") => {
  const cls = extra.match(/class="([^"]*)"/);
  return `<button class="button${primary ? " primary" : ""} ${cls ? cls[1] : ""}" data-action="${a}" ${extra.replace(/class="[^"]*"/, "")}>${s}</button>`;
};
const steps = [
  ["课程输入", "解析课程字幕"],
  ["选题", "选择本期方向"],
  ["研究与计划", "审核资料与大纲"],
  ["口播稿", "确认讲解内容"],
  ["视觉风格", "选择关键帧风格"],
  ["视频制作", "生成分镜与动画"],
  ["预览与修改", "审核后导出"],
  ["发布包", "确认封面与文案"],
  ["发布与沉淀", "发布并归档"],
];
const topics = [
  {
    title: "KV Cache：为什么大模型不用每次都重新读一遍？",
    short: "KV Cache 的一次记忆",
    desc: "用缓存的读取与追加，解释计算复用。",
    tag: "推理优化",
    duration: "约 2 分钟",
    angle: "用“已经算过，就留下来”建立直觉，再看一次缓存命中。",
  },
  {
    title: "Prefill 和 Decode：为什么等第一个字最久？",
    short: "大模型的两段旅程",
    desc: "用一条时间线，对比首字等待与逐字生成。",
    tag: "推理流程",
    duration: "约 2 分钟",
    angle: "对比首字等待和后续输出，把两个阶段拆开讲。",
  },
  {
    title: "连续批处理：GPU 为什么不该等所有请求一起结束？",
    short: "GPU 的动态候车厅",
    desc: "对比固定批次与动态调度，看请求如何填补空位。",
    tag: "服务调度",
    duration: "约 3 分钟",
    angle: "让长短请求在同一条时间线上进出，直观看到空位如何被利用。",
  },
];
const seedScript = `你有没有想过，大模型每次接着说一个字，都要把前面的对话从头再算一遍吗？

如果这样做，聊天越长，重复的工作就越多。KV Cache，就是把一部分已经算过的结果留下来。

在 Transformer 的注意力层里，每个 token 都会产生 Query、Key 和 Value。你可以把 Query 理解成这一次要找的问题，Key 是可以被匹配的线索，Value 是对应的信息。

在自回归生成时，新 token 要关注前面的内容。过去 token 的 Key 和 Value 可以保存在显存里，下一步直接读取，再把新 token 的 Key 和 Value 追加进去。于是，不必在每一步都重新计算过去 token 的这些表示。

但这不意味着注意力计算消失了。新 Query 仍然要和已有的 Key 做匹配，再汇总 Value。上下文越来越长，缓存占用也会随之增加，还会带来更多显存读取。

所以，KV Cache 的取舍是：用显存空间，换取一部分重复计算的减少。

下一次看到大模型流畅地接着输出，你可以想象，在它背后，有一排不断增长的缓存格子，正把已经走过的计算留在原地。`;
let frameNames = [
  "一个重复的问题",
  "Query、Key 与 Value",
  "把历史留下来",
  "新 token 读取缓存",
  "时间与空间的取舍",
  "一句话回顾",
];
let captions = [
  "每生成一个新 token，都要重算过去吗？",
  "Query 用来匹配，Key 与 Value 保存信息。",
  "历史 token 的 Key 和 Value 可以保留下来。",
  "新 Query 读取已有缓存，再追加新的 Key 和 Value。",
  "减少重复计算，也会占用更多显存。",
  "用显存空间，换一部分重复计算的减少。",
];
function toRecord(value) {
  if (Array.isArray(value)) return value.map(toRecord);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "schema")
        .map(([key, item]) => [
          key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()),
          toRecord(item),
        ]),
    );
  return value;
}
function fromRecord(value) {
  if (Array.isArray(value)) return value.map(fromRecord);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
        fromRecord(item),
      ]),
    );
  return value;
}
async function repositoryDialog(narrationOnly) {
  modal(narrationOnly ? "载入口播稿" : "项目资料", "<p>正在读取仓库…</p>");
  try {
    const response = await fetch("/api/repository", { cache: "no-store" });
    if (!response.ok) throw Error("请使用 npm start 打开的本机工作台。");
    const data = await response.json();
    const links = narrationOnly
      ? ""
      : `<div class="repository-links"><a href="/repository/README.md" target="_blank" rel="noopener">项目说明</a><a href="/repository/docs/workflow.md" target="_blank" rel="noopener">九步流程</a><a href="/repository/episodes/README.md" target="_blank" rel="noopener">视频索引</a><a href="/repository/resources/README.md" target="_blank" rel="noopener">复用材料</a></div>`;
    if (!$("#dialog").open) return;
    modal(
      narrationOnly ? "载入口播稿" : "项目资料",
      links +
        `<p class="small muted">${narrationOnly ? "读取 narration/ 原稿，在页面编辑和确认仅作演示。" : "任务与正式确认以 GitLink Issue 为准。"}</p>` +
        (data.narration.length
          ? `<div class="stack">${data.narration.map((file) => `<div class="row between"><span class="small">${esc(file.path)}<br><span class="muted">${esc(file.sha256.slice(0, 12))}</span></span><button class="button" data-narration="${esc(file.path)}">载入</button></div>`).join("")}</div>`
          : "<p>仓库中还没有口播稿，可先体验示例。</p>"),
    );
  } catch (error) {
    modal("资料暂不可用", `<p>${esc(error.message)}</p>`);
  }
}
async function loadNarration(file) {
  const task = state.taskId,
    inputVersion = state.inputVersion;
  try {
    const response = await fetch(
      "/api/repository/file?path=" + encodeURIComponent(file),
      { cache: "no-store" },
    );
    if (!response.ok) throw Error("无法读取原稿，请检查文件是否仍然存在。");
    const data = await response.json();
    if (task !== state.taskId || inputVersion !== state.inputVersion) {
      toast("任务已变化，请重新选择原稿。");
      return;
    }
    invalidate(4);
    state.script = data.content;
    state.narrationSource = {
      path: data.path,
      sha256: data.sha256,
      modified: false,
    };
    state.view = 4;
    persist();
    $("#dialog").close();
    render();
    toast("原稿已载入；修改保存在当前浏览器。");
  } catch (error) {
    toast(error.message);
  }
}
const platformDefs = [
  { id: "xhs", name: "小红书" },
  { id: "bili", name: "B 站" },
  { id: "douyin", name: "抖音" },
  { id: "channels", name: "视频号" },
];
const formatDefs = Object.values(window.XixiMotion.formats);
const initial = () => ({
  schema: 1,
  taskId: crypto.randomUUID(),
  inputVersion: 1,
  publishPlatforms: ["xhs"],
  outputFormats: ["portrait"],
  previewFormat: "portrait",
  view: 2,
  active: 2,
  completed: [1],
  tab: "work",
  topic: 0,
  customTopic: "",
  course: "https://www.bilibili.com/video/BV1example/",
  courseName: "大模型推理优化：从 Attention 到 KV Cache",
  courseParsed: true,
  style: "technical",
  script: seedScript,
  planFeedback: "",
  scriptFeedback: "",
  videoFeedback: "",
  feedbacks: [],
  revision: 1,
  rendered: false,
  renderProgress: 0,
  title: topics[0].title,
  body: "大模型为什么能接着你的话继续说？\n用一段动画，看看 KV Cache 如何保留历史 token 的 Key 和 Value，以及显存与计算之间的取舍。\n\n#MXStudio #AIInfra #大模型推理 #KVCache",
  platform: "xhs",
  range: "30",
  connectedBili: false,
  lastSync: null,
  published: false,
  publishedUrl: "",
  updatedAt: null,
});
const completeExample = typeof location !== "undefined" && new URLSearchParams(location.search).get("example") === "complete";
const storageKey = completeExample ? "xixi-console-completed-example-v1" : "xixi-console-v1";
function completedExample() {
  return { ...initial(), view: 9, active: 9, completed: [1, 2, 3, 4, 5, 6, 7, 8, 9], rendered: true, renderProgress: 100, published: true, publishedUrl: "", connectedBili: false };
}
let state,
  legacyOutput = false;
try {
  const saved = fromRecord(JSON.parse(localStorage.getItem(storageKey)));
  legacyOutput =
    saved?.schemaVersion === 1 && !Array.isArray(saved.outputFormats);
  state = saved?.schemaVersion === 1 ? { ...(completeExample ? completedExample() : initial()), ...saved } : (completeExample ? completedExample() : initial());
} catch {
  state = completeExample ? completedExample() : initial();
}
state.publishPlatforms = platformDefs
  .filter(
    (p) =>
      Array.isArray(state.publishPlatforms) &&
      state.publishPlatforms.includes(p.id),
  )
  .map((p) => p.id);
state.outputFormats = formatDefs
  .filter(
    (f) =>
      Array.isArray(state.outputFormats) && state.outputFormats.includes(f.id),
  )
  .map((f) => f.id);
if (!state.publishPlatforms.length) state.publishPlatforms = ["xhs"];
if (!state.outputFormats.length) state.outputFormats = ["portrait"];
if (!state.outputFormats.includes(state.previewFormat))
  state.previewFormat = state.outputFormats[0];
let running = null,
  queuedMotionSeek = null,
  renderTimer = null,
  parseTimer = null,
  busyTimer = null,
  currentFrame = 2,
  playing = false,
  playTimer = null,
  playSeconds = 24,
  syncing = false;
const persist = () => {
  state.updatedAt = new Date().toISOString();
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify(toRecord({ ...state, schemaVersion: 1 })),
    );
  } catch {
    toast("浏览器未能保存进度，请下载任务记录留存。");
  }
};
const title = () => state.customTopic || topics[state.topic].title;
const now = () =>
  new Date().toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
function toast(s) {
  const el = $("#toast");
  el.textContent = s;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 3200);
}
function modal(title, body, actions = "") {
  const d = $("#dialog");
  d.innerHTML = `<button class="close-dialog" data-action="close" aria-label="关闭弹窗">×</button><h2 id="dialog-title">${title}</h2>${body}<div class="modal-actions">${actions || button("知道了", "close", true)}</div>`;
  if (!d.open) d.showModal();
}
function stopPlayback() {
  $("#video-stage")?.classList.remove("playing");
  playing = false;
  clearInterval(playTimer);
  playTimer = null;
}
function gotoStep(n) {
  stopPlayback();
  state.tab = "work";
  state.view = n;
  persist();
  render();
  window.scrollTo({ top: 0, behavior: "instant" });
}
function complete(n) {
  if (!state.completed.includes(n)) state.completed.push(n);
  state.active = Math.min(n + 1, 9);
  state.view = Math.min(n + 1, 9);
  persist();
  render();
  window.scrollTo({ top: 0, behavior: "instant" });
}
function invalidate(n) {
  if (n <= 6) {
    state.inputVersion++;
    clearInterval(renderTimer);
    renderTimer = null;
    running = null;
    state.rendered = false;
    state.renderProgress = 0;
    state.motionExport = null;
  }
  state.completed = state.completed.filter((s) => s < n);
  state.active = n;
  state.published = false;
  state.publishedUrl = "";
}
function guard(n) {
  if (n === 1 || state.completed.includes(n - 1)) return true;
  toast(`请先完成第 ${n - 1} 步「${steps[n - 2][0]}」。`);
  return false;
}
function humanState(n) {
  if (state.completed.includes(n)) return "已完成";
  if (n === state.active) {
    if (n === 6) return running ? "制作演示中" : "等待开始制作";
    if (n === 1) return "等待课程输入";
    return [2, 3, 4, 5, 7, 8].includes(n) ? "等待你确认" : "等待发布与归档";
  }
  return "待开始";
}
function shell(content) {
  return `<header class="topbar"><a class="brand" href="#" data-action="brand"><span class="brandmark">MX</span><span class="brand-name">MXStudio<span class="brand-sub">AI Infra 创作空间</span></span></a><nav class="globalnav" aria-label="工作空间"><button class="navtab ${state.tab === "work" ? "active" : ""}" data-action="work" aria-current="${state.tab === "work" ? "page" : "false"}">${icon("grid")}内容工作台</button><button class="navtab ${state.tab === "analytics" ? "active" : ""}" data-action="analytics" aria-current="${state.tab === "analytics" ? "page" : "false"}">${icon("chart")}数据复盘</button></nav><div class="topright"><span class="prototype-tag" title="模拟生成与发布；进度保存在当前浏览器">${completeExample ? "完整流程示例" : "演示模式"}</span><button class="textbtn" data-action="new">新建任务</button><span class="avatar" aria-label="MXStudio 工作空间">MX</span></div></header>${content}`;
}
function flow() {
  return `<aside class="flow" aria-label="九步创作流程"><div class="flow-project"><div><div class="project-label">本期创作</div><h2 class="project-title">${esc(state.customTopic ? "自定义 AI Infra 选题" : topics[state.topic].short)}</h2><div class="project-meta"><span>EP. 001</span><span>技术科普 · 1–3 分钟</span></div></div><select class="mobile-select" id="mobile-step" aria-label="选择流程步骤">${steps.map((s, i) => `<option value="${i + 1}" ${state.view === i + 1 ? "selected" : ""}>${String(i + 1).padStart(2, "0")} ${s[0]}${state.completed.includes(i + 1) ? " ✓" : ""}</option>`).join("")}</select></div><div class="project-progress"><i style="width:${(state.completed.length / 9) * 100}%"></i></div><ol class="step-list">${steps
    .map((s, i) => {
      let n = i + 1,
        done = state.completed.includes(n);
      return `<li><button class="step ${done ? "done" : ""} ${n === state.active ? "current" : ""} ${n === state.view ? "viewed" : ""}" data-step="${n}" aria-current="${n === state.view ? "step" : "false"}"><span class="step-dot">${done ? "✓" : String(n).padStart(2, "0")}</span><span class="step-copy"><span class="step-name">${s[0]}</span><span class="step-status">${humanState(n)}</span></span></button></li>`;
    })
    .join(
      "",
    )}</ol><div class="flow-caption">已完成 ${state.completed.length} / 9</div></aside>`;
}
function heading(kicker, name, desc, tag = "") {
  const done = state.tab === "work" && state.completed.includes(state.view);
  return `<div class="pageheading"><h1>${kicker}</h1>${done ? pill("已完成 · 演示", "green") : tag ? pill(tag, "orange") : ""}</div>`;
}
function banner(text, type = "review") {
  const brief = text.includes("自定义方向")
    ? "自定义选题已保存，以下为示例。"
    : text.includes("尚未完成")
      ? "请先完成视频制作。"
      : type === "success"
        ? "已归档（演示）"
        : "";
  return brief
    ? `<div class="banner ${type === "success" ? "success" : "info"}">${brief}</div>`
    : "";
}
function actionBar(text, desc, nextLabel, action, back) {
  return `<div class="actions"><div class="actions-title">${text}</div><div class="row">${back ? button("上一步", `step-${back}`) : ""}${button(nextLabel, action, true)}</div></div>`;
}
function footer() {
  return "";
}
function render() {
  queuedMotionSeek = null;
  setNarrative();
  document.documentElement.style.setProperty(
    "--video-ratio",
    `${currentFormat().width} / ${currentFormat().height}`,
  );
  $("#app").innerHTML = shell(
    state.tab === "analytics"
      ? analytics()
      : `<div class="work-layout">${flow()}<main class="workspace" id="main"><div class="breadcrumb"><span>工作空间 / 内容工作台 / ${steps[state.view - 1][0]}</span><div class="row"><button class="textbtn" data-action="repository">项目资料</button><button class="textbtn" data-action="help">帮助</button></div></div>${state.customTopic && state.view > 2 ? banner("自定义方向已保存。本轮保留 KV Cache 示例内容演示后续流程，尚未调用 AI 生成该选题。", "info") : ""}${[null, course, topic, research, script, styles, production, review, pack, publish][state.view]()}${footer()}</main></div>`,
  );
  document.title = `MXStudio · ${state.tab === "analytics" ? "数据复盘" : steps[state.view - 1][0]}`;
}
function course() {
  return `${heading("课程输入", "从一堂课，开始一条好内容", "输入 B 站课程链接。AI 将整理字幕、提取技术概念，再为你推荐适合讲解的选题。")}${banner("这是可体验的模拟解析流程，也可以直接使用示例课程。", "info")}<div class="columns"><div class="stack"><section class="panel"><div class="panel-title"><h2>导入课程</h2>${pill("B 站课程", "neutral")}</div><label class="field" for="course-url">课程链接</label><div class="inline-input" style="margin-top:9px"><input class="input" id="course-url" type="url" placeholder="粘贴 https://www.bilibili.com/video/…" value="${state.courseParsed ? "" : esc(state.course)}">${button(parseTimer ? '<span class="spinner"></span> 正在解析' : "解析课程", "parse", true, parseTimer ? "disabled" : "")}</div><div id="course-error" class="error" role="alert"></div><div class="row between" style="margin-top:17px"><button class="textbtn purple" data-action="sample">使用示例课程</button></div>${state.courseParsed ? `<div class="course-card"><div class="course-icon">${icon("play")}</div><div><span class="pill green">✓  已解析</span><h3 style="margin:9px 0 5px">${esc(state.courseName)}</h3><p class="small muted">45 分钟 · 3 个主题</p></div></div>` : ""}${parseTimer ? '<div class="generation-line busy"><span class="spinner"></span>正在解析课程…</div>' : ""}</section>${state.courseParsed ? `<section class="panel"><div class="panel-title"><h2>课程内容摘要</h2>${pill("模拟转写", "neutral")}</div><div class="transcript"><p><span class="time">08:24</span>自回归生成中，每个新 token 都会关注前面的上下文。</p><p><span class="time">12:36</span>KV Cache 保存历史 token 的 Key 和 Value，减少重复计算。</p><p><span class="time">19:08</span>缓存会随序列增长，占用显存。长上下文与并发请求让内存管理更重要。</p></div><div class="row wrap" style="margin-top:16px">${pill("KV Cache")}${pill("Prefill / Decode")}${pill("连续批处理")}</div></section>` : ""}</div><aside class="aside"><section class="panel"><h3>创作设置</h3><dl class="settings"><dt>主题范围</dt><dd>AI Infra · 大模型推理</dd><dt>内容形式</dt><dd>机制动画 + 中文口播</dd><dt>发布平台</dt><dd>${esc(platformNames())}</dd><dt>视频画幅</dt><dd>${esc(formatNames())}</dd></dl></section></aside></div>${actionBar(state.courseParsed ? "示例课程资料已就绪" : "等待导入课程", "课程确认后，AI 会提出候选选题。", "生成选题", "course-next")}`;
}
function selectedFormats() {
  return formatDefs.filter((f) => state.outputFormats.includes(f.id));
}
function currentFormat() {
  return window.XixiMotion.formatFor(state.previewFormat);
}
function platformNames() {
  return platformDefs
    .filter((p) => state.publishPlatforms.includes(p.id))
    .map((p) => p.name)
    .join("、");
}
function formatNames() {
  return selectedFormats()
    .map((f) => `${f.name} ${f.ratio}`)
    .join("、");
}
function outputSpec() {
  const platforms = platformDefs.filter((p) =>
    state.publishPlatforms.includes(p.id),
  );
  return {
    publishPlatforms: platforms,
    outputFormats: selectedFormats(),
    outputs: platforms.flatMap((p) =>
      selectedFormats().map((f) => ({
        platform: p.id,
        format: f.id,
        size: `${f.width}x${f.height}`,
        aspectRatio: f.ratio,
      })),
    ),
  };
}
function publishSettings() {
  return `<section class="panel publish-settings"><div class="panel-title"><h3>发布设置</h3><span class="small muted">可多选</span></div><fieldset class="choice-field"><legend>发布平台</legend><div class="choice-grid">${platformDefs.map((p) => `<button type="button" class="choice ${state.publishPlatforms.includes(p.id) ? "selected" : ""}" data-publish-platform="${p.id}" aria-pressed="${state.publishPlatforms.includes(p.id)}"><span class="choice-check" aria-hidden="true">${state.publishPlatforms.includes(p.id) ? "✓" : "＋"}</span>${p.name}</button>`).join("")}</div></fieldset><fieldset class="choice-field"><legend>视频画幅</legend><div class="format-choices">${formatDefs.map((f) => `<button type="button" class="choice ${state.outputFormats.includes(f.id) ? "selected" : ""}" data-output-format="${f.id}" aria-pressed="${state.outputFormats.includes(f.id)}"><span class="format-icon" style="aspect-ratio:${f.width}/${f.height}" aria-hidden="true"></span><span>${f.name} <span class="small muted">${f.ratio}</span></span><span class="choice-check" aria-hidden="true">${state.outputFormats.includes(f.id) ? "✓" : "＋"}</span></button>`).join("")}</div></fieldset></section>`;
}
function outputSwitcher() {
  const formats = selectedFormats();
  return `<div class="output-toolbar"><span class="small muted">${esc(platformNames())}</span><div class="format-switch" role="group" aria-label="预览画幅">${formats.map((f) => `<button type="button" class="${state.previewFormat === f.id ? "active" : ""}" data-preview-format="${f.id}" aria-pressed="${state.previewFormat === f.id}">${f.name} ${f.ratio}</button>`).join("")}</div></div>`;
}
function toggleOutput(field, id) {
  const values = state[field],
    defs = field === "publishPlatforms" ? platformDefs : formatDefs;
  if (!defs.some((d) => d.id === id)) return;
  if (values.includes(id) && values.length === 1) {
    toast(
      field === "publishPlatforms"
        ? "至少选择一个发布平台。"
        : "至少选择一种视频画幅。",
    );
    return;
  }
  state[field] = defs
    .filter((d) => (d.id === id ? !values.includes(id) : values.includes(d.id)))
    .map((d) => d.id);
  if (!state.outputFormats.includes(state.previewFormat))
    state.previewFormat = state.outputFormats[0];
  invalidate(2);
  state.motionExport = null;
  persist();
  render();
}
function topic() {
  return `${heading("选题", "下一条技术科普，从一个好问题开始", "AI 已从课程中整理出 3 个讲解方向。选择一个，或告诉 AI 你想讲的其他问题。", "等待你选择")}${banner("请选择 1 个选题。确认后将补充资料并形成研究计划。")}<div class="columns"><div class="stack">${topics.map((t, i) => `<button class="topic ${state.topic === i && !state.customTopic ? "selected" : ""}" data-topic="${i}" aria-pressed="${state.topic === i && !state.customTopic}"><div class="topic-top"><span class="radio"></span><h3>${t.title}</h3></div><p class="topic-description">${t.desc}</p><div class="topic-meta"><span>${t.tag}</span><span>${t.duration}</span>${pill(i === 0 ? "推荐方向" : "备选方向", i === 0 ? "" : "neutral")}</div></button>`).join("")}${state.customTopic ? `<div class="topic selected"><div class="topic-top"><span class="radio"></span><h3>${esc(state.customTopic)}</h3></div><p class="topic-description">自定义选题</p></div>` : ""}<button class="other-topic" data-action="custom">＋ 自定义选题</button></div><aside class="aside">${publishSettings()}<section class="panel"><h3>创作设置</h3><dl class="settings"><dt>目标受众</dt><dd>对大模型技术好奇的人</dd><dt>讲解方式</dt><dd>建立直觉，再展示机制</dd><dt>内容时长</dt><dd>1–3 分钟</dd><dt>来源课程</dt><dd>大模型推理优化</dd></dl></section></aside></div>${actionBar(`已选择：${esc(state.customTopic ? "自定义选题" : topics[state.topic].short)}`, "你的选择会保留在任务记录中。", "确认选题", "topic-next", 1)}`;
}
function research() {
  return `${heading("研究与计划", "先把技术讲对，再把故事讲好", `本期选题：${esc(title())} 请审核讲解范围、资料依据和叙事顺序。`, "等待你审核")}${banner("确认研究计划后，AI 将按此范围撰写口播稿。")}<div class="columns"><div class="stack"><section class="panel"><div class="panel-title"><h2>讲解计划</h2>${pill("计划 v1", "neutral")}</div><ol class="outline">${planRows()
    .map(
      (x) =>
        `<li><span class="outline-num">${x[0]}</span><div><h3>${x[1]}</h3><p class="small muted">${x[2]}</p></div></li>`,
    )
    .join(
      "",
    )}</ol></section><details class="panel disclosure"><summary>技术边界</summary><ul class="checklist">${boundaries()
    .map((s) => `<li>${s}</li>`)
    .join(
      "",
    )}</ul></details></div><aside class="aside"><section class="panel"><h3>参考资料</h3><div class="source"><span class="source-type">课程</span><div>课程转写摘要<br><span class="muted">12:36–19:08 · 示例段落</span></div></div><div class="source"><span class="source-type">文档</span><div><a href="https://huggingface.co/docs/transformers/en/cache_explanation" target="_blank" rel="noopener noreferrer">Transformers：缓存机制 ↗</a></div></div><div class="source"><span class="source-type">论文</span><div><a href="https://arxiv.org/abs/2309.06180" target="_blank" rel="noopener noreferrer">PagedAttention 论文 ↗</a></div></div></section><section class="panel"><label class="field" for="plan-feedback">修改意见（选填）<textarea id="plan-feedback" data-field="planFeedback" placeholder="输入修改意见…">${esc(state.planFeedback)}</textarea></label><div style="margin-top:12px">${button("重新生成", "revise-plan", false, 'class="button full"')}</div></section></aside></div>${actionBar("确认本期讲解范围", "继续后生成 1–3 分钟中文口播稿。", "确认计划", "plan-next", 2)}`;
}
function script() {
  return `${heading("口播稿", "让复杂的机制，也能自然地讲出来", "你可以直接编辑稿件，或留下修改意见。确认后进入视觉风格选择。", "等待你确认")}<div class="columns"><section class="panel"><div class="panel-title"><h2>中文口播稿</h2><div class="row wrap">${button("载入口播稿", "load-narration")}${pill(`v${state.revision}`, "neutral")}</div></div>${state.narrationSource ? `<p class="source-caption">${esc(state.narrationSource.path)} · ${esc(state.narrationSource.sha256.slice(0, 12))}${state.narrationSource.modified ? " · 页面草稿已修改" : ""}</p>` : ""}<label for="script-text" class="sr-only">编辑中文口播稿</label><textarea id="script-text" class="script-editor" data-field="script" spellcheck="false">${esc(state.script)}</textarea><div class="editor-toolbar"><span id="script-count">${state.script.replace(/\s/g, "").length} 字 · 预计 ${Math.max(1, Math.round(state.script.replace(/\s/g, "").length / 4.2))} 秒</span><span>已自动保存</span></div></section><aside class="aside"><section class="panel"><label class="field" for="script-feedback">修改意见<textarea id="script-feedback" data-field="scriptFeedback" placeholder="输入修改意见…">${esc(state.scriptFeedback)}</textarea></label><div style="margin-top:12px">${button("生成新版", "revise-script", false)}</div></section></aside></div>${actionBar("审核技术表述与口播节奏", "修改稿件会使后续制作结果需要重新确认。", "确认稿件", "script-next", 3)}`;
}
const styleDefs = [
  {
    id: "technical",
    name: "工程蓝图",
    image: "a",
    desc: "图纸线条，清晰理性。",
    tags: "适合架构与计算机制",
  },
  {
    id: "paper",
    name: "扁平插画",
    image: "b",
    desc: "记忆柜与柔和色块。",
    tags: "适合建立概念与教学",
  },
  {
    id: "editorial",
    name: "撞色知识海报",
    image: "c",
    desc: "剪纸卡片与鲜明撞色。",
    tags: "适合轻量技术科普",
  },
];
function diagram(style = "technical", frame = 2, mini = false) {
  return window.XixiMotion.sceneSvg({
    style,
    topic: state.customTopic ? 0 : state.topic,
    time: Math.min(71, frame * 12 + 5),
    showCaption: !mini,
    aspect: state.previewFormat,
  });
}
function styles() {
  return `${heading("视觉风格", "", "", "等待你选择")}${outputSwitcher()}<div class="motion-style-grid">${styleDefs.map((s) => `<button class="motion-style-card ${state.style === s.id ? "selected" : ""}" data-style="${s.id}" aria-pressed="${state.style === s.id}"><div class="style-art"><img src="motion/style-examples/${s.image}_t4.00.png" alt="${s.name}风格参考图"></div><div class="row between"><h3>${s.name}</h3>${state.style === s.id ? pill("已选择") : ""}</div></button>`).join("")}</div><p class="style-reference-note">上方为风格参考图；下方保留原视频工程，尚未按参考图重新制作。</p>${motionWorkspace(5)}${actionBar(`已选择：${styleDefs.find((s) => s.id === state.style).name}`, "", "开始制作", "style-next", 4)}`;
}
function studio() {
  return `<section class="studio"><div class="studio-top"><span>Motion Showreel · v${String(state.revision).padStart(2, "0")}</span><span>分镜预演 ${pill(currentFormat().ratio, "neutral")}</span></div><div class="video-stage" id="video-stage">${diagram(state.style, currentFrame)}<div class="video-caption" id="caption">${captions[currentFrame]}</div></div><div class="playbar"><button class="playbutton" data-action="play" aria-label="${playing ? "暂停" : "播放"}分镜预演">${playing ? "Ⅱ" : "▶"}</button><span class="mono" id="play-time">${formatTime(playSeconds)} / 01:12</span><input id="play-range" type="range" min="0" max="71" value="${playSeconds}" aria-label="预演播放进度"><span class="mono">1.0×</span></div></section>`;
}

function motionWorkspace(stage) {
  const query = new URLSearchParams({
    style: state.style,
    topic: state.customTopic ? 0 : state.topic,
    stage,
    revision: state.inputVersion,
    task: state.taskId,
    aspect: state.previewFormat,
  });
  return `<section class="motion-workspace" aria-label="Motion Showreel 视频编辑器"><iframe id="motion-workspace-frame" title="Motion Showreel 剪辑工作区" src="motion/editor/index.html?${query}" allow="autoplay; fullscreen" sandbox="allow-scripts allow-same-origin allow-downloads allow-popups" allowfullscreen></iframe></section>`;
}
function seekMotion(time) {
  const frame = document.getElementById("motion-workspace-frame");
  if (!frame) return false;
  queuedMotionSeek = time;
  frame.contentWindow.postMessage(
    { source: "xixi-workbench", type: "seek", time },
    location.origin,
  );
  return true;
}
window.addEventListener("message", (event) => {
  const frame = document.getElementById("motion-workspace-frame");
  if (
    event.origin !== location.origin ||
    !frame ||
    event.source !== frame.contentWindow ||
    event.data?.source !== "xixi-motion"
  )
    return;
  if (event.data.type === "ready" && queuedMotionSeek !== null) {
    seekMotion(queuedMotionSeek);
  }
  if (event.data.type === "time") {
    const t = Number(event.data.time);
    if (!Number.isFinite(t) || t < 0 || t > 72) return;
    if (queuedMotionSeek !== null && Math.abs(t - queuedMotionSeek) > 1 / 60) return;
    queuedMotionSeek = null;
    playSeconds = t;
    currentFrame = Math.min(5, Math.floor(t / 12));
    document.querySelectorAll("[data-frame]").forEach((el) => {
      el.classList.toggle("active", Number(el.dataset.frame) === currentFrame);
      el.setAttribute(
        "aria-pressed",
        String(Number(el.dataset.frame) === currentFrame),
      );
    });
    if ($("#feedback-frame"))
      $("#feedback-frame").textContent = currentFrame + 1;
    if ($("#feedback-time"))
      $("#feedback-time").textContent =
        `${formatTime(t)} · ${frameNames[currentFrame]}`;
  }
  if (event.data.type === "local-help")
    modal(
      "本机工作区",
      "<p>在仓库的 console/ 目录执行 npm ci 和 npm start，再打开终端给出的本机地址。</p><p>当前预览为无声示例；MP4 在本机编辑器中确认后导出。</p>",
      button("关闭", "close", true),
    );
  if (event.data.type === "exported" && typeof event.data.file === "string") {
    state.motionExport = {
      file: event.data.file,
      format: state.previewFormat,
      size: `${currentFormat().width}x${currentFormat().height}`,
      at: new Date().toISOString(),
    };
    persist();
    toast("视频已导出");
  }
});

function formatTime(n) {
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(Math.floor(n % 60)).padStart(2, "0")}`;
}
function frames() {
  return `<section class="panel" style="margin-top:18px"><div class="panel-title"><h3>关键帧 / 6 个分镜</h3></div><div class="keyframes">${frameNames.map((n, i) => `<button class="keyframe ${currentFrame === i ? "active" : ""}" data-frame="${i}" aria-label="关键帧 ${i + 1}：${n}" aria-pressed="${currentFrame === i}"><div class="mini">${diagram(state.style, i, true)}</div><span class="keyframe-title">${String(i + 1).padStart(2, "0")} ${n}</span><span class="mono">${formatTime(i * 12)}</span></button>`).join("")}</div></section>`;
}
function production() {
  const progress = state.rendered ? 100 : state.renderProgress;
  return `${heading("视频制作", "", "")}${outputSwitcher()}${motionWorkspace(6)}<section class="panel motion-production"><div class="panel-title"><h3>制作任务</h3><div class="row">${pill("流程演示", "neutral")}<span class="mono purple" id="render-percent">${progress}%</span></div></div><div class="render-progress"><i id="render-fill" style="width:${progress}%"></i></div><div id="render-tasks">${renderTasks(progress)}</div><div style="margin-top:16px">${button(state.rendered ? "重新制作" : running ? '<span class="spinner"></span> 正在制作' : "开始制作", "render", true, running ? "disabled" : "")}</div></section>${actionBar(state.rendered ? "制作演示已完成" : "等待制作", "", "预览视频", "production-next", 5)}`;
}
function renderTasks(p) {
  return [
    "组织脚本与分镜",
    "生成动画场景",
    "配音与字幕排布（模拟）",
    "渲染与检查（模拟）",
  ]
    .map(
      (n, i) =>
        `<div class="render-item ${p >= (i + 1) * 25 ? "done" : p > i * 25 ? "running" : ""}"><span class="render-icon">${p >= (i + 1) * 25 ? "✓" : p > i * 25 ? '<span class="spinner"></span>' : i + 1}</span><span>${n}</span><span class="${p >= (i + 1) * 25 ? "green" : "muted"}">${p >= (i + 1) * 25 ? "已完成" : p > i * 25 ? "处理中" : "等待中"}</span></div>`,
    )
    .join("");
}
function review() {
  return `${heading("预览与修改", "", "", "等待你审核")}${!state.rendered ? banner("尚未完成本期制作。", "info") : ""}${outputSwitcher()}${motionWorkspace(7)}<div class="review-bottom"><div>${frames()}</div><section class="panel motion-feedback"><label class="field" for="video-feedback">第 <span id="feedback-frame" style="display:contents">${currentFrame + 1}</span> 帧的修改意见<textarea id="video-feedback" data-field="videoFeedback" placeholder="输入修改意见…">${esc(state.videoFeedback)}</textarea></label><p class="form-hint" id="feedback-time">${formatTime(currentFrame * 12)} · ${frameNames[currentFrame]}</p><div class="row wrap" style="margin-top:13px">${button("提交修改", "revise-video")}${button("审核通过", "review-next", true)}</div></section></div>${
    state.feedbacks.length
      ? `<details class="panel disclosure" style="margin-top:16px"><summary>修改记录 · ${state.feedbacks.length}</summary><div class="stack" style="margin-top:15px">${state.feedbacks
          .slice(-3)
          .reverse()
          .map(
            (f) =>
              `<div class="feedback-history"><strong class="purple">v${f.version} · ${formatTime(f.time ?? f.frame * 12)}${f.format ? " · " + esc(window.XixiMotion.formatFor(f.format).ratio) : ""}</strong><p>${esc(f.text)}</p></div>`,
          )
          .join("")}</div></details>`
      : ""
  }`;
}
function pack() {
  return `${heading("发布包", "最后，把它包装成值得点开的内容", "审核成片、封面、标题和正文。确认发布包后，进入平台草稿交接。", "等待你确认")}${outputSwitcher()}<div class="columns"><div class="stack"><section class="panel"><div class="cover-row"><div class="cover">${diagram(state.style, 2, true)}</div><div>${pill(esc(platformNames()) + " · 视频")}<h2 style="margin:13px 0 9px">${esc(title())}</h2><p class="small muted">${esc(formatNames())} · 中文科普</p><p class="small green" style="margin-top:10px">${state.completed.includes(7) ? "✓ 内容审核已通过" : "待完成内容审核"} · v${state.revision}</p></div></div><div class="rule"></div><label class="field" for="publish-title">发布标题<input id="publish-title" class="input" data-field="title" maxlength="100" value="${esc(state.title)}"></label><label class="field" for="publish-body" style="margin-top:17px">发布正文<textarea id="publish-body" data-field="body" style="min-height:150px">${esc(state.body)}</textarea></label></section><section class="panel"><div class="panel-title"><h3>发布素材</h3>${pill("示例素材", "neutral")}</div><div class="asset-row">${button(icon("download") + "封面 SVG", "download-cover")}${button(icon("download") + "口播稿 TXT", "download-script")}${button(icon("download") + "字幕示例 SRT", "download-srt")}${button(icon("download") + "发布包 JSON", "download-package")}</div></section></div><aside class="aside"><section class="panel"><h3>发布设置</h3><dl class="settings"><dt>平台</dt><dd>${esc(platformNames())}</dd><dt>画幅</dt><dd>${selectedFormats()
    .map(
      (f) =>
        `${f.name} ${f.ratio}<br><span class="small muted">${f.width} × ${f.height}</span>`,
    )
    .join(
      "<br>",
    )}</dd><dt>版本</dt><dd>v${state.revision}</dd></dl></section></aside></div>${actionBar("确认本期发布包", "标题和正文可以直接修改，所有素材随任务归档。", "确认发布包", "pack-next", 7)}`;
}
function publish() {
  return `${heading("发布与沉淀", state.published ? "这一次讲清楚的，成为下一次的起点" : "内容已就绪，最后一步交给你", "完成平台发布后，记录作品链接，将 Brief、视觉风格和工程信息一起归档。")}${state.published ? banner("演示作品已标记发布，任务资料已归档。没有向真实平台发布内容。", "success") : banner("平台发布由你确认完成；本原型提供草稿交接与手动上传的操作演示。", "info")}<div class="columns"><div class="stack"><section class="panel"><div class="publish-hero"><span class="publish-check">${state.published ? "✓" : icon("external")}</span><div><h2>${state.published ? "演示发布完成" : esc(platformNames()) + "发布交接"}</h2><p class="small muted">${esc(state.title)} · v${state.revision}</p></div></div><div class="row wrap">${button("打开草稿箱", "draft", true)}${button("查看发布素材", "step-8")}${button("记录发布结果", "record-publish")}</div>${state.publishedUrl ? `<div class="link-box">已记录：${esc(state.publishedUrl)}</div>` : ""}<div class="rule"></div></section><section class="panel"><div class="panel-title"><h2>创作档案</h2>${pill(state.published ? "已归档" : "可下载留存", state.published ? "green" : "neutral")}</div><div class="archive-grid"><div class="archive-item">${icon("file")}<h3>内容 Brief</h3>${button("下载 Brief", "download-brief", false)}</div><div class="archive-item">${icon("grid")}<h3>视觉风格</h3>${button("下载风格设定", "download-style")}</div><div class="archive-item">${icon("code")}<h3>工程与任务记录</h3>${button("下载任务记录", "download-task")}</div></div></section></div><aside class="aside"><section class="panel"><h3>下一步</h3><div style="margin-top:18px">${button("进入数据复盘", "analytics", true)}</div><div class="rule"></div><button class="textbtn purple" data-action="reuse">复用风格，新建任务</button></section></aside></div>`;
}
function analytics() {
  const bili = state.platform === "bili";
  const seven = state.range === "7";
  const values = bili
    ? [
        "32.8 万",
        seven ? "8,420" : "26,840",
        seven ? "1,203" : "3,916",
        "6,208",
      ]
    : [
        "128.6 万",
        seven ? "21,620" : "86,420",
        seven ? "1,682" : "6,218",
        "12,680",
      ];
  const chartPoints = seven
    ? [85, 65, 72, 42, 56, 19, 32]
    : [
        142, 130, 137, 111, 120, 90, 103, 76, 93, 57, 79, 46, 55, 18, 43, 31,
        56, 29, 40, 22,
      ];
  return `<main class="analytics"><div class="breadcrumb"><span>工作空间 / 数据复盘</span><span class="demo-label">${pill("示例数据", "orange")}</span></div><div class="pageheading"><div><h1>数据复盘</h1></div><div class="stack" style="align-items:flex-end;gap:8px">${button(syncing ? '<span class="spinner"></span> 正在获取' : icon("refresh") + "获取最新数据", "sync", true, syncing ? "disabled" : "")}<span class="muted" style="font-size:10px">${state.lastSync ? "更新于 " + esc(state.lastSync) : "尚未刷新"}</span></div></div><div class="platform-row"><button class="platform ${!bili ? "active" : ""}" data-platform="xhs"><span class="mark">红</span>小红书 <span class="muted small">· 演示</span></button><button class="platform bili ${bili ? "active" : ""}" data-platform="bili"><span class="mark">B</span>B 站 <span class="muted small">· ${state.connectedBili ? "演示" : "待接入"}</span></button><button class="platform" data-action="platform-help">＋ 添加平台</button><select class="date-filter" id="date-range" aria-label="统计时间范围"><option value="30" ${!seven ? "selected" : ""}>近 30 天</option><option value="7" ${seven ? "selected" : ""}>近 7 天</option></select></div>${
    bili && !state.connectedBili
      ? `<section class="empty-state">${icon("chart")}<h2>B 站尚未连接</h2>${button("连接 B 站示例账号", "connect-bili", true)}</section>`
      : `<div class="stat-grid">${[bili ? "累计播放量" : "累计阅读量", `近 ${seven ? "7" : "30"} 天${bili ? "播放量" : "阅读量"}`, `近 ${seven ? "7" : "30"} 天互动量`, "粉丝总数"].map((n, i) => `<section class="panel stat"><div class="stat-label">${n}</div><div class="stat-value">${values[i]}</div><div class="stat-note ${i === 1 || i === 3 ? "green" : ""}">${["账号历史累计", `较前 ${seven ? "7" : "30"} 天 ↑ 18.6%`, "赞 + 评 + 藏 + 分享", `近 ${seven ? "7" : "30"} 天净增 +${seven ? "98" : "426"}`][i]}</div></section>`).join("")}</div><div class="chart-row"><section class="panel chart-panel"><div class="panel-title"><h3>${bili ? "播放" : "阅读"}量趋势</h3><span class="small purple">● ${bili ? "B 站" : "小红书"} <span class="muted" style="margin-left:10px">近 ${seven ? "7" : "30"} 天</span></span></div>${chartSvg(chartPoints)}</section><section class="panel insight">${pill("✦ 本期观察")}<h2>下一期建议</h2><p>为什么大模型的第一个字最慢？</p><div class="rule"></div><button class="textbtn purple" data-action="insight-topic" style="text-align:left;line-height:1.9">采用这个选题 ↗</button></section></div><section class="panel"><div class="panel-title"><h2>最近作品</h2><span class="muted" style="font-size:10px">按发布时间排序 ↓</span></div><div class="table-wrap"><table><thead><tr><th>作品</th><th>平台</th><th>${bili ? "播放量" : "阅读量"}</th><th>互动量</th><th>发布时间</th><th>状态</th></tr></thead><tbody>${[
          [
            state.published ? state.title : "KV Cache：大模型的一次记忆",
            "12,860",
            "926",
            "11/17 11:40",
          ],
          [
            "为什么大模型的第一个字，要等那么久？",
            "28,420",
            "2,104",
            "11/12 18:30",
          ],
          ["GPU 的显存，为什么总是不够用？", "19,680", "1,328", "11/08 18:30"],
        ]
          .map(
            (x) =>
              `<tr><td>${esc(x[0])}</td><td>${bili ? "B 站" : "小红书"}</td><td>${x[1]}</td><td>${x[2]}</td><td>${x[3]}</td><td>${pill("示例作品", "neutral")}</td></tr>`,
          )
          .join("")}</tbody></table></div></section>`
  }</main>`;
}
function chartSvg(points) {
  const coordinates = points
    .map((v, i) => `${42 + i * (690 / (points.length - 1))},${v}`)
    .join(" ");
  return `<svg class="chart" viewBox="0 0 750 180" role="img" aria-label="示例趋势折线图"><defs><linearGradient id="fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#7053e7" stop-opacity=".15"/><stop offset="1" stop-color="#7053e7" stop-opacity="0"/></linearGradient></defs>${[20, 63, 106, 149].map((y, i) => `<path d="M40 ${y}H737" stroke="#e5e7f0" stroke-dasharray="4 5"/><text x="2" y="${y + 3}">${["6k", "4k", "2k", "0"][i]}</text>`).join("")}<path d="M${coordinates}L732 150H42Z" fill="url(#fill)"/><polyline points="${coordinates}" class="chartline"/><circle cx="732" cy="${points.at(-1)}" r="4" fill="#7053e7" stroke="white" stroke-width="2"/>${["10/19", "10/26", "11/02", "11/09", "11/17"].map((s, i) => `<text x="${42 + i * 171}" y="174">${state.range === "7" ? ["11/11", "", "11/14", "", "11/17"][i] : s}</text>`).join("")}</svg>`;
}
function regenerate(kind) {
  const field = kind === "plan" ? "planFeedback" : "scriptFeedback";
  if (!state[field].trim()) {
    toast("请先写下希望调整的内容。");
    return;
  }
  if (busyTimer) {
    toast("正在处理上一条修改意见，请稍候。");
    return;
  }
  modal(
    "正在生成",
    `<p>你的意见已收到：${esc(state[field])}</p><p class="busy"><span class="spinner"></span>正在生成演示结果…</p>`,
    button("关闭", "close"),
  );
  busyTimer = setTimeout(() => {
    busyTimer = null;
    if (kind === "script") {
      invalidate(4);
      state.revision++;
      state.script = sampleScript();
      state.narrationSource = null;
      state.feedbacks.push({
        version: state.revision,
        frame: 0,
        text: "口播稿意见：" + state.scriptFeedback,
        at: now(),
      });
    } else {
      invalidate(3);
      state.feedbacks.push({
        version: state.revision,
        frame: 0,
        text: "研究计划意见：" + state.planFeedback,
        at: now(),
      });
    }
    persist();
    render();
    modal(
      "已记录修改意见",
      `<p>演示已生成${kind === "script" ? "一版简化开场的示例口播稿" : "可继续审核的研究计划"}。真实接入后，AI 会根据你的具体意见重新组织内容。</p><p>本次意见：${esc(state[field])}</p>`,
      button("返回审核", "close", true),
    );
  }, 1600);
}
function startRender() {
  if (!guard(6)) return;
  if (running) return;
  invalidate(6);
  state.renderProgress = 0;
  running = "render";
  state.view = 6;
  persist();
  render();
  renderTimer = setInterval(() => {
    state.renderProgress = Math.min(100, state.renderProgress + 5);
    const el = $("#render-fill");
    if (el) {
      el.style.width = state.renderProgress + "%";
      $("#render-percent").textContent = state.renderProgress + "%";
      $("#render-tasks").innerHTML = renderTasks(state.renderProgress);
    }
    if (state.renderProgress >= 100) {
      clearInterval(renderTimer);
      renderTimer = null;
      running = null;
      state.rendered = true;
      if (!state.completed.includes(6)) state.completed.push(6);
      state.active = 7;
      persist();
      render();
      toast("制作演示完成，可以预览视频。");
    }
  }, 180);
}
function updatePlay() {
  const stage = $("#video-stage");
  if (!stage) {
    stopPlayback();
    return;
  }
  currentFrame = Math.min(5, Math.floor(playSeconds / 12));
  stage.classList.toggle("playing", playing);
  stage.innerHTML =
    diagram(state.style, currentFrame) +
    `<div class="video-caption" id="caption">${captions[currentFrame]}</div>`;
  $("#play-time").textContent = `${formatTime(playSeconds)} / 01:12`;
  $("#play-range").value = playSeconds;
  document.querySelectorAll("[data-frame]").forEach((e) => {
    e.classList.toggle("active", Number(e.dataset.frame) === currentFrame);
    e.setAttribute(
      "aria-pressed",
      String(Number(e.dataset.frame) === currentFrame),
    );
  });
  if ($("#feedback-frame")) $("#feedback-frame").textContent = currentFrame + 1;
  if ($("#feedback-time"))
    $("#feedback-time").textContent =
      `${formatTime(currentFrame * 12)} · ${frameNames[currentFrame]}`;
}
function togglePlay() {
  if (playing) {
    stopPlayback();
    $(".playbutton").textContent = "▶";
    $(".playbutton").setAttribute("aria-label", "播放分镜预演");
    return;
  }
  playing = true;
  $("#video-stage")?.classList.add("playing");
  $(".playbutton").textContent = "Ⅱ";
  $(".playbutton").setAttribute("aria-label", "暂停分镜预演");
  playTimer = setInterval(() => {
    playSeconds = (playSeconds + 1) % 72;
    updatePlay();
  }, 1000);
}
function download(name, content, type = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("文件已下载：" + name);
}
function jsonDownload(name, obj) {
  download(
    name,
    JSON.stringify(toRecord({ schemaVersion: 1, taskId: state.taskId, inputVersion: state.inputVersion, revision: state.revision, ...obj }), null, 2),
    "application/json;charset=utf-8",
  );
}
function resetTask(reuse = false, topicId = null) {
  clearInterval(renderTimer);
  clearTimeout(parseTimer);
  clearTimeout(busyTimer);
  renderTimer = null;
  parseTimer = null;
  busyTimer = null;
  running = null;
  stopPlayback();
  const style = state.style,
    publishPlatforms = [...state.publishPlatforms],
    outputFormats = [...state.outputFormats],
    previewFormat = state.previewFormat;
  state = initial();
  if (reuse) {
    Object.assign(state, {
      style,
      publishPlatforms,
      outputFormats,
      previewFormat,
    });
    if (topicId !== null) {
      state.topic = topicId;
      state.title = topics[topicId].title;
    }
  } else {
    state.view = 1;
    state.active = 1;
    state.completed = [];
    state.course = "";
    state.courseParsed = false;
  }
  persist();
  render();
  toast(
    reuse
      ? "已创建新一期示例任务，并保留视觉风格。"
      : "新任务已创建，请输入课程链接。",
  );
}
const actions = {
  repository: () => repositoryDialog(false),
  "load-narration": () => repositoryDialog(true),
  brand: () => gotoStep(state.active),
  work: () => {
    state.tab = "work";
    persist();
    render();
  },
  analytics: () => {
    stopPlayback();
    state.tab = "analytics";
    persist();
    render();
    window.scrollTo(0, 0);
  },
  close: () => $("#dialog").close(),
  help: () =>
    modal(
      "从这里体验你的九步工作流",
      "<p>① 左侧点击步骤，可以自由查看每一个工作区。</p><p>② 从「选题」开始，点击紫色按钮，依次确认内容。</p><p>③ 视频审核中，点击关键帧，再提交带时间点的修改意见。</p><p>④ 顶部随时切换「数据复盘」。</p><p>本原型未连接真实 AI 或发布平台。进度和输入保存在此浏览器，可下载任务记录留存。</p>",
    ),
  new: () =>
    modal(
      "开始一个新任务？",
      "<p>将替换当前任务，建议先下载记录。</p>",
      button("先下载记录", "download-task") +
        button("取消", "close") +
        button("创建新任务", "confirm-new", true),
    ),
  "confirm-new": () => {
    $("#dialog").close();
    resetTask();
  },
  sample: () => {
    if (parseTimer) return;
    invalidate(1);
    state.course = "示例课程";
    state.courseParsed = true;
    state.completed = [1];
    state.active = 2;
    persist();
    render();
    toast("示例课程已就绪，包含转写摘要与三个候选方向。");
  },
  parse: () => {
    const val = $("#course-url").value.trim();
    let u;
    try {
      u = new URL(val);
    } catch {}
    if (
      !u ||
      !["http:", "https:"].includes(u.protocol) ||
      !/(^|\.)bilibili\.com$/.test(u.hostname)
    ) {
      $("#course-error").textContent =
        "请输入有效的 B 站课程链接，或选择「使用示例课程」。";
      return;
    }
    if (parseTimer) return;
    invalidate(1);
    state.course = val;
    state.courseParsed = false;
    parseTimer = setTimeout(() => {
      parseTimer = null;
      state.courseParsed = true;
      state.completed = [1];
      state.active = 2;
      persist();
      render();
      toast("模拟解析完成，已展示示例课程摘要。");
    }, 1800);
    persist();
    render();
  },
  "course-next": () => {
    if (!state.courseParsed) {
      toast("请先解析课程，或使用示例课程。");
      return;
    }
    if (state.completed.includes(1)) {
      gotoStep(2);
      return;
    }
    complete(1);
  },
  custom: () =>
    modal(
      "你想讲清楚哪个技术问题？",
      `<p>输入你的方向，AI 将在研究阶段补充资料。</p><label class="field" for="custom-input">自定义选题<textarea id="custom-input" maxlength="200" placeholder="例如：FlashAttention 为什么能减少显存读写？">${esc(state.customTopic)}</textarea></label><div class="error" id="custom-error" role="alert"></div>`,
      button("取消", "close") + button("采用这个选题", "save-custom", true),
    ),
  "save-custom": () => {
    const val = $("#custom-input").value.trim();
    if (!val) {
      $("#custom-error").textContent = "请先输入想讲解的技术问题。";
      return;
    }
    invalidate(2);
    state.customTopic = val;
    state.title = val;
    persist();
    $("#dialog").close();
    render();
    toast("已选用你的方向。研究内容仍为演示示例。");
  },
  "topic-next": () => {
    if (!guard(2)) return;
    invalidate(3);
    state.script = sampleScript();
    state.narrationSource = null;
    state.body = `${title()}\n\n用机制动画，讲清一个 AI Infra 技术问题。\n\n#MXStudio #AIInfra #大模型推理`;
    complete(2);
    toast("计划已生成");
  },
  "revise-plan": () => regenerate("plan"),
  "revise-script": () => regenerate("script"),
  "plan-next": () => {
    if (!guard(3)) return;
    complete(3);
  },
  "script-next": () => {
    if (!guard(4)) return;
    if (!state.script.trim()) {
      toast("请先填写口播稿。");
      return;
    }
    complete(4);
  },
  "style-next": () => {
    if (!guard(5)) return;
    complete(5);
    startRender();
  },
  render: startRender,
  "production-next": () => {
    if (!state.rendered) {
      toast("请先点击「开始制作」，等待进度完成。");
      return;
    }
    gotoStep(7);
  },
  play: togglePlay,
  "revise-video": () => {
    if (!state.videoFeedback.trim()) {
      toast("请先填写对当前关键帧的修改意见。");
      return;
    }
    if (!guard(7)) return;
    state.feedbacks.push({
      version: state.revision,
      frame: currentFrame,
      time: playSeconds,
      inputVersion: state.inputVersion,
      format: state.previewFormat,
      text: state.videoFeedback,
      at: now(),
    });
    state.videoFeedback = "";
    state.revision++;
    stopPlayback();
    startRender();
    toast("已记录修改意见，正在制作下一版演示。");
  },
  "review-next": () => {
    if (!guard(7)) return;
    if (!state.rendered) {
      toast("请先完成本期视频制作演示。");
      return;
    }
    stopPlayback();
    complete(7);
  },
  "pack-next": () => {
    if (!guard(8)) return;
    if (!state.title.trim() || !state.body.trim()) {
      toast("请先填写发布标题和正文。");
      return;
    }
    complete(8);
  },
  draft: () =>
    modal(
      "草稿箱",
      "<p>尚未接入真实草稿，可先演示记录发布结果。</p>",
      button("返回工作台", "close") +
        button("记录发布结果（演示）", "record-publish", true),
    ),
  "record-publish": () => {
    if (!guard(9)) return;
    modal(
      "记录发布结果",
      `<p>本操作只保存任务记录，不会向任何平台发布。</p><label class="field" for="published-url">作品链接（选填）<input class="input" id="published-url" type="url" placeholder="粘贴已经发布的作品链接" value="${esc(state.publishedUrl)}"></label><div id="publish-error" class="error" role="alert"></div>`,
      button("取消", "close") +
        button("标记演示发布并归档", "confirm-publish", true),
    );
  },
  "confirm-publish": () => {
    const val = $("#published-url").value.trim();
    if (val) {
      try {
        const u = new URL(val);
        if (!["http:", "https:"].includes(u.protocol)) throw Error();
      } catch {
        $("#publish-error").textContent =
          "请填写 http 或 https 作品链接，或留空体验演示发布。";
        return;
      }
    }
    state.published = true;
    state.publishedUrl = val;
    state.completed = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    state.active = 9;
    state.view = 9;
    persist();
    $("#dialog").close();
    render();
    toast("已归档（演示）");
  },
  reuse: () =>
    modal(
      "复用风格，新建任务",
      "<p>沿用当前风格，新建一期示例任务。</p>",
      button("下载任务记录", "download-task") +
        button("取消", "close") +
        button("开始下一期", "confirm-reuse", true),
    ),
  "confirm-reuse": () => {
    $("#dialog").close();
    resetTask(true);
  },
  sync: () => {
    if (syncing) return;
    syncing = true;
    render();
    setTimeout(() => {
      syncing = false;
      state.lastSync = now();
      persist();
      if (state.tab === "analytics") render();
      toast("示例数据已更新");
    }, 1500);
  },
  "connect-bili": () => {
    state.connectedBili = true;
    persist();
    render();
    toast("已载入 B 站示例");
  },
  "platform-help": () =>
    modal(
      "多平台数据空间",
      "<p>第一期以小红书为主，B 站已提供独立示例页面。</p><p>真实接入时，需要相应平台支持的授权或数据导入方式。不同平台的阅读、播放和互动会分别展示。</p>",
    ),
  "insight-topic": () =>
    modal(
      "用这个方向开始下一期？",
      "<p>新任务将沿用当前风格，建议先保存本期记录。</p>",
      button("下载当前记录", "download-task") +
        button("取消", "close") +
        button("创建下一期", "confirm-insight", true),
    ),
  "confirm-insight": () => {
    $("#dialog").close();
    resetTask(true, 1);
  },
  "download-script": () => download("MXStudio-口播稿.txt", state.script),
  "download-cover": () =>
    download(
      `MXStudio-封面-${currentFormat().ratio.replace(":", "x")}.svg`,
      diagram(state.style, 2),
      "image/svg+xml;charset=utf-8",
    ),
  "download-story": () =>
    jsonDownload("MXStudio-分镜说明.json", {
      prototype: true,
      version: state.revision,
      style: state.style,
      ...outputSpec(),
      scenes: frameNames.map((name, i) => ({
        name,
        time: formatTime(i * 12),
        caption: captions[i],
      })),
    }),
  "download-srt": () =>
    download(
      "MXStudio-分镜字幕样例.srt",
      captions
        .map(
          (c, i) =>
            `${i + 1}\n00:${formatTime(i * 12)},000 --> 00:${formatTime((i + 1) * 12)},000\n${c}\n`,
        )
        .join("\n"),
    ),
  "download-package": () =>
    jsonDownload("MXStudio-发布包.json", {
      prototype: true,
      video: "示例预览，未生成 MP4",
      ...outputSpec(),
      title: state.title,
      body: state.body,
      style: state.style,
      script: state.script,
      scenes: frameNames,
    }),
  "download-brief": () =>
    download(
      "MXStudio-内容Brief.txt",
      `MXStudio · AI Infra 科普\n选题：${title()}\n来源：${state.courseName}\n发布平台：${platformNames()}\n视频画幅：${formatNames()}\n风格：${state.style}\n本期范围：标准因果自注意力下的 KV Cache，技术示例待审核。\n\n口播稿\n${state.script}\n\n发布标题\n${state.title}\n\n发布正文\n${state.body}`,
    ),
  "download-style": () =>
    jsonDownload("MXStudio-风格设定.json", {
      prototype: true,
      style: styleDefs.find((s) => s.id === state.style),
      ...outputSpec(),
      previewFormat: state.previewFormat,
      exampleCover: diagram(state.style, 2),
      colors: {
        technical: ["#171c31", "#a38cff", "#8ad3ce"],
        paper: ["#f1f5ff", "#4b78cd", "#cf7a31"],
        editorial: ["#faf0df", "#c87e48", "#647f73"],
      }[state.style],
    }),
  "download-task": () =>
    jsonDownload("MXStudio-任务记录.json", {
      ...state,
      prototype: true,
      exportedAt: new Date().toISOString(),
    }),
};
document.addEventListener("click", (e) => {
  const el = e.target.closest(
    "[data-action],[data-step],[data-topic],[data-style],[data-frame],[data-platform],[data-publish-platform],[data-output-format],[data-preview-format],[data-narration]",
  );
  if (!el) return;
  if (el.tagName === "A" && el.dataset.action) e.preventDefault();
  if (el.dataset.narration) {
    loadNarration(el.dataset.narration);
    return;
  }
  if (el.dataset.publishPlatform) {
    toggleOutput("publishPlatforms", el.dataset.publishPlatform);
    return;
  }
  if (el.dataset.outputFormat) {
    toggleOutput("outputFormats", el.dataset.outputFormat);
    return;
  }
  if (el.dataset.previewFormat) {
    state.previewFormat = el.dataset.previewFormat;
    currentFrame = 0;
    playSeconds = 0;
    persist();
    render();
    return;
  }
  if (el.dataset.step) {
    gotoStep(Number(el.dataset.step));
    return;
  }
  if (el.dataset.topic !== undefined) {
    const id = Number(el.dataset.topic);
    if (id !== state.topic || state.customTopic) {
      invalidate(2);
      state.topic = id;
      state.customTopic = "";
      state.title = topics[id].title;
      persist();
    }
    render();
    return;
  }
  if (el.dataset.style) {
    if (state.style !== el.dataset.style) {
      invalidate(5);
      state.style = el.dataset.style;
      persist();
    }
    render();
    return;
  }
  if (el.dataset.frame !== undefined) {
    if (document.getElementById("motion-workspace-frame")) {
      currentFrame = Number(el.dataset.frame);
      playSeconds = currentFrame * 12;
      seekMotion(playSeconds);
      return;
    }
    stopPlayback();
    currentFrame = Number(el.dataset.frame);
    playSeconds = currentFrame * 12;
    updatePlay();
    $(".playbutton").textContent = "▶";
    $(".playbutton").setAttribute("aria-label", "播放分镜预演");
    return;
  }
  if (el.dataset.platform) {
    state.platform = el.dataset.platform;
    persist();
    render();
    return;
  }
  const a = el.dataset.action;
  if (a?.startsWith("step-")) gotoStep(Number(a.split("-")[1]));
  else actions[a]?.();
});
document.addEventListener("input", (e) => {
  const field = e.target.dataset.field;
  if (field) {
    if (e.target.value !== state[field]) {
      if (field === "script") {
        invalidate(4);
        if (state.narrationSource) state.narrationSource.modified = true;
      }
      if (["title", "body"].includes(field) && state.completed.includes(8))
        invalidate(8);
      state[field] = e.target.value;
      persist();
      if (field === "script" && $("#script-count"))
        $("#script-count").textContent =
          `${state.script.replace(/\s/g, "").length} 字 · 预计 ${Math.max(1, Math.round(state.script.replace(/\s/g, "").length / 4.2))} 秒`;
    }
  }
  if (e.target.id === "play-range") {
    stopPlayback();
    playSeconds = Number(e.target.value);
    updatePlay();
    $(".playbutton").textContent = "▶";
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "mobile-step") gotoStep(Number(e.target.value));
  if (e.target.id === "date-range") {
    state.range = e.target.value;
    persist();
    render();
  }
});
$("#dialog").addEventListener("click", (e) => {
  if (e.target === $("#dialog")) {
    const r = e.target.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      e.target.close();
  }
});
const primaryNames = [
  "一个重复的问题",
  "Query、Key 与 Value",
  "把历史留下来",
  "新 token 读取缓存",
  "时间与空间的取舍",
  "一句话回顾",
];
const primaryCaptions = [
  "每生成一个新 token，都要重算过去吗？",
  "Query 用来匹配，Key 与 Value 保存信息。",
  "历史 token 的 Key 和 Value 可以保留下来。",
  "新 Query 读取已有缓存，再追加新的 Key 和 Value。",
  "减少重复计算，也会占用更多显存。",
  "用显存空间，换一部分重复计算的减少。",
];
function sampleScript() {
  return state.customTopic || state.topic === 0
    ? seedScript
    : state.topic === 1
      ? `你有没有注意过，大模型回答问题时，经常要等一会儿，第一个字才出现？可一旦开始，后面的字又能连续冒出来。

这背后有两个阶段：Prefill 和 Decode。

Prefill，可以理解为先处理你发来的这一整段输入。在这个阶段，模型会处理输入里的 token，并建立后续生成需要的缓存。输入长一些，首个 token 的等待时间也可能随之增加。

接下来进入 Decode。模型在每一步生成一个新 token，再把这个 token 加入上下文，继续预测下一个。这里的每一步通常不能提前知道再下一步的内容，所以自回归输出会一步一步推进。

两者面对的工作不同。Prefill 处理多个输入 token，Decode 则反复执行生成步骤。具体性能还会受到模型大小、硬件、并发与调度方式影响，不能只靠一个标签判断瓶颈。

所以，首字等待和逐字速度，是两个值得分别观察的指标。理解这两段旅程，我们才知道：优化大模型服务，究竟是在让它更快开始，还是更快说完。`
      : `想象一个候车厅，每辆车上都有几个请求。有的请求只回答一句话，有的要写一整篇文章。

如果所有请求必须一起出发，而且要等最后一个请求结束才能换下一批，那些提前完成的位置，就会空在那里。

连续批处理换了一种方式：以生成迭代为粒度，检查哪些请求结束了，再把等待队列里的新请求放进空出来的位置。

因此，同一批中的成员可以变化。长请求继续生成，短请求结束离开，新请求接着进入。

它的目标是提高资源利用率和服务吞吐，但并不意味着每个请求都能获得更低延迟。调度、显存容量和 Prefill 的处理方式，都会影响实际体验。

当你下一次看到多个用户同时向一个模型提问，可以把服务端想成一个持续调度的候车厅：关键不是把所有人锁在同一批，而是让有限的位置更有效地被利用。`;
}
function setNarrative() {
  if (state.topic === 1 && !state.customTopic) {
    frameNames = [
      "等待第一个字",
      "先处理输入",
      "生成第一个 token",
      "逐步解码",
      "观察两种延迟",
      "两段旅程",
    ];
    captions = [
      "为什么第一段等待通常更明显？",
      "Prefill 处理输入 token，并建立缓存。",
      "首个 token 出现，进入生成过程。",
      "Decode 每一步生成一个新 token。",
      "首字等待和逐字速度需要分别观察。",
      "优化开始速度，和优化生成速度，是两个方向。",
    ];
  } else if (state.topic === 2 && !state.customTopic) {
    frameNames = [
      "请求长短不一",
      "静态批处理",
      "提前结束的空位",
      "让新请求加入",
      "持续迭代调度",
      "利用有限的位置",
    ];
    captions = [
      "有的请求只说一句话，有的要写一篇文章。",
      "一批请求同时开始，完成时间却不同。",
      "等最后一个请求，会留下空闲位置。",
      "新请求可以加入已释放的位置。",
      "每轮检查请求状态，持续安排新成员。",
      "提高利用率与吞吐，也要关注延迟和显存。",
    ];
  } else {
    frameNames = primaryNames;
    captions = primaryCaptions;
  }
}
function planRows() {
  const copy =
    state.topic === 1 && !state.customTopic
      ? [
          "为什么第一个字总要多等一会儿？",
          "把请求拆成处理输入和逐步输出两段旅程。",
          "用时间线展示 Prefill、首个 token 与 Decode。",
          "性能取决于模型、硬件、并发与具体调度。",
          "首字等待和逐字速度需要分别优化。",
        ]
      : state.topic === 2 && !state.customTopic
        ? [
            "长短请求一起执行，会留下怎样的空位？",
            "把并发请求放进一个持续变化的队列。",
            "对比固定批次和按生成迭代调整成员的批次。",
            "提升吞吐并不意味着每个请求延迟都会更低。",
            "持续填补空位，让有限资源更有效地利用。",
          ]
        : [
            "为什么接着生成一个 token，还需要前面的上下文？",
            "用“保留已经算过的结果”解释缓存的价值。",
            "展示 Query、Key、Value，再演示读取与追加缓存。",
            "显存占用随序列增长；注意力匹配和访存仍然存在。",
            "用空间换取一部分重复计算的减少。",
          ];
  return copy.map((s, i) => [
    String(i + 1).padStart(2, "0"),
    ["一个问题", "建立直觉", "拆开机制", "说清边界", "一句话收束"][i],
    s,
  ]);
}
function boundaries() {
  return state.topic === 1 && !state.customTopic
    ? [
        "聚焦自回归生成的一般流程，不展开推测解码等特殊策略。",
        "首字等待不仅包含模型计算，也可能包含排队与服务开销。",
        "计算与访存瓶颈取决于实际负载，避免绝对化结论。",
      ]
    : state.topic === 2 && !state.customTopic
      ? [
          "演示请求加入与离开的调度概念，不代表特定框架的实际实现。",
          "吞吐提升不等于每个请求的端到端延迟都会下降。",
          "显存、Prefill 调度和请求长度都会影响实际效果。",
        ]
      : [
          "聚焦标准因果自注意力中的自回归推理，先不展开特殊架构。",
          "KV Cache 缓存的是历史 Key / Value，不是最终答案。",
          "缓存减少历史 K/V 的重复计算，不等于消除注意力计算。",
        ];
}
function alternativeDiagram(t, frame) {
  const prefill = state.topic === 1;
  let body = "";
  if (prefill) {
    body = `<text x="60" y="143" fill="${t.sub}" font-size="12">输入 token</text>${Array.from({ length: 7 }, (_, i) => `<rect x="${60 + i * 37}" y="160" width="28" height="35" rx="4" fill="${t.kvbg}" stroke="${t.kv}"/>`).join("")}<path d="M330 177H382" stroke="${t.q}" stroke-width="2"/><circle class="signal-dot" cx="356" cy="177" r="4" fill="${t.q}"/><text x="400" y="143" fill="${t.sub}" font-size="12">逐步输出</text>${Array.from({ length: Math.min(5, frame + 1) }, (_, i) => `<rect x="${400 + i * 39}" y="160" width="30" height="35" rx="4" fill="${t.q}" fill-opacity=".3" stroke="${t.q}"/>`).join("")}<path d="M60 250H620" stroke="${t.grid}" stroke-width="2"/><rect x="60" y="242" width="272" height="16" rx="4" fill="${t.kv}"/><rect x="385" y="242" width="220" height="16" rx="4" fill="${t.q}"/><text x="60" y="284" fill="${t.sub}" font-size="12">Prefill：处理输入</text><text x="386" y="284" fill="${t.sub}" font-size="12">Decode：逐步生成</text>`;
  } else {
    body =
      Array.from(
        { length: 4 },
        (_, r) =>
          `<text x="58" y="${144 + r * 37}" fill="${t.sub}" font-size="12">请求 ${r + 1}</text>${Array.from(
            { length: 10 },
            (_, i) => {
              const blank = r === 1 && i > 3;
              return `<rect x="${145 + i * 44}" y="${127 + r * 37}" width="35" height="25" rx="4" fill="${blank ? (frame >= 3 ? t.q : t.grid) : t.kvbg}" stroke="${blank && frame >= 3 ? t.q : t.kv}" fill-opacity="${blank && frame < 3 ? ".3" : "1"}"/>`;
            },
          ).join("")}`,
      ).join("") +
      `<text x="145" y="310" fill="${t.sub}" font-size="11">${frame >= 3 ? "空位释放 → 新请求进入" : "各请求长度不同 → 完成时间不同"}</text>`;
  }
  return `<svg viewBox="0 0 680 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${frameNames[frame]}示意图"><rect width="680" height="360" fill="${t.bg}"/><g font-family="sans-serif"><text x="30" y="34" fill="${t.sub}" font-size="10">MXStudio / AI Infra</text><text x="30" y="76" fill="${t.ink}" font-size="24" font-weight="600">${frameNames[frame]}</text>${body}<text x="30" y="337" fill="${t.sub}" font-size="10">${prefill ? "Prefill / Decode" : "Continuous batching"}</text><text x="650" y="337" text-anchor="end" fill="${t.sub}" font-size="10">0${frame + 1} / 06</text></g></svg>`;
}
window.addEventListener("pagehide", () => {
  stopPlayback();
  persist();
});
if (legacyOutput && state.completed.some((n) => n >= 5)) {
  invalidate(5);
  state.motionExport = null;
  persist();
}
render();
