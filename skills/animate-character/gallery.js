import { createHeadLibrary, MOTIONS } from "./library.js";
import { paintScene } from "./scene-renderer.js";
const $ = (s) => document.querySelector(s),
  canvas = $("#stage"),
  ctx = canvas.getContext("2d"),
  library = await createHeadLibrary();
let type = "explain",
  time = 0,
  playing = true,
  last = performance.now(),
  alternate = false,
  variant = "opening",
  motion;
const target = () => ({
  x: alternate ? 80 : 305,
  y: alternate ? 470 : 420,
  width: 330,
  height: 145,
});
function rebuild() {
  motion = library.createMotion(type, {
    targetRect: target(),
    size: +$("#size").value,
    variant,
    avoidRects: [{ x: 30, y: 865, width: 660, height: 75 }],
  });
  $("#seek").max = motion.duration;
  $("#sizeValue").value = $("#size").value;
}
function select(id) {
  type = id;
  time = 0;
  $("#size").value = type === "greeting" ? 250 : 180;
  $("#sceneName").textContent = MOTIONS[type].label;
  $("#description").textContent = MOTIONS[type].description;
  $("#greetingOptions").hidden = type !== "greeting";
  for (const b of $("#sceneTabs").children) {
    b.classList.toggle("selected", b.dataset.type === type);
    b.setAttribute("aria-pressed", b.dataset.type === type);
  }
  rebuild();
  setPlaying(true);
}
const phaseNames = {
  moving: "移向目标",
  explaining: "停稳 · 表演",
  emphasis: "语义重点",
  confirmation: "确认 · 停留",
  exiting: "告别 · 离场",
};
function renderAt(t) {
  time = Math.max(0, Math.min(motion.duration, t));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / 720, canvas.height / 960);
  const p = paintScene(ctx, {
    motion,
    type,
    time,
    actorOnly: $("#actorOnly").checked,
    variant,
  });
  $("#seek").value = time;
  $("#time").value = `${time.toFixed(2)} / ${motion.duration.toFixed(2)} s`;
  $("#phase").textContent = phaseNames[p.phase];
  return p;
}
function setPlaying(on) {
  playing = on;
  $("#play").textContent = on ? "暂停" : "播放";
  last = performance.now();
}
$("#play").onclick = () => {
  if (time >= motion.duration) time = 0;
  setPlaying(!playing);
};
$("#replay").onclick = () => {
  time = 0;
  setPlaying(true);
};
$("#seek").oninput = (e) => {
  setPlaying(false);
  renderAt(+e.target.value);
};
$("#previous").onclick = () => {
  setPlaying(false);
  renderAt(time - 1 / 60);
};
$("#next").onclick = () => {
  setPlaying(false);
  renderAt(time + 1 / 60);
};
$("#target").onclick = () => {
  alternate = !alternate;
  rebuild();
  time = 0;
  setPlaying(true);
};
$("#actorOnly").onchange = () => renderAt(time);
$("#size").oninput = () => {
  rebuild();
  renderAt(time);
};
$("#variant").onchange = (e) => {
  variant = e.target.value;
  rebuild();
  time = 0;
  setPlaying(true);
};
$("#png").onclick = () => {
  const old = $("#actorOnly").checked;
  $("#actorOnly").checked = true;
  renderAt(time);
  const a = document.createElement("a");
  a.href = canvas.toDataURL();
  a.download = `xixi-${type}-${variant}-${time.toFixed(2)}s.png`;
  a.click();
  $("#actorOnly").checked = old;
  renderAt(time);
};
const thumbs = [];
for (const [id, recipe] of Object.entries(MOTIONS)) {
  const tab = document.createElement("button");
  tab.textContent = recipe.label;
  tab.dataset.type = id;
  tab.onclick = () => select(id);
  $("#sceneTabs").append(tab);
  const card = document.createElement("button");
  card.className = "motion-card";
  card.setAttribute("aria-label", `审核${recipe.label}`);
  const c = document.createElement("canvas");
  c.width = 360;
  c.height = 480;
  const text = document.createElement("div"),
    strong = document.createElement("strong"),
    small = document.createElement("small");
  strong.textContent = recipe.label;
  small.textContent =
    recipe.duration.toFixed(1) +
    " 秒 · " +
    (id === "greeting" ? "含开场 / 告别两个版本" : "可绑定知识点");
  text.append(strong, small);
  card.append(c, text);
  card.onclick = () => {
    select(id);
    $("#stage").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("#gallery").append(card);
  thumbs.push({
    id,
    canvas: c,
    ctx: c.getContext("2d"),
    motion: library.createMotion(id, {
      targetRect: { x: 260, y: 450, width: 350, height: 145 },
      size: id === "greeting" ? 240 : 190,
    }),
  });
}
for (const a of library.manifest.expressions) {
  const f = document.createElement("figure"),
    img = new Image(),
    cap = document.createElement("figcaption");
  img.src = a.file;
  cap.textContent = a.label;
  f.append(img, cap);
  $("#palette").append(f);
}
select("explain");
let thumbTime = 0,
  thumbTick = 0;
window.headMotionPreview = {
  library,
  renderAt(t) {
    setPlaying(false);
    return renderAt(t);
  },
  select,
  get type() {
    return type;
  },
  setTarget(rect) {
    motion = library.createMotion(type, {
      targetRect: rect,
      size: +$("#size").value,
      variant,
    });
    return renderAt(time);
  },
  get motion() {
    return motion;
  },
  ready: true,
};
function frame(now) {
  const delta = Math.min(0.1, (now - last) / 1000);
  if (playing) {
    time += delta * +$("#speed").value;
    if (time >= motion.duration) {
      if ($("#loop").checked) time = 0;
      else {
        time = motion.duration;
        setPlaying(false);
      }
    }
  }
  last = now;
  renderAt(time);
  thumbTime += delta;
  if (now - thumbTick > 1000 / 24) {
    thumbTick = now;
    for (const o of thumbs) {
      const t = thumbTime % (o.motion.duration + 0.65);
      o.ctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
      o.ctx.clearRect(0, 0, 720, 960);
      paintScene(o.ctx, {
        motion: o.motion,
        type: o.id,
        time: Math.min(o.motion.duration, t),
      });
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
