import { MOTIONS } from "./motions.js";
export { MOTIONS } from "./motions.js";
/** A transparent head-sticker library plus ONE authored target-aware motion.
 * Rendering is deterministic: use the same time as the course narration timeline.
 */
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const ease = (x) => {
  x = clamp(x);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
const mix = (a, b, t) => a + (b - a) * t,
  lerp = (a, b, t) => ({ x: mix(a.x, b.x, t), y: mix(a.y, b.y, t) });
const overlap = (a, b) =>
  Math.max(0, Math.min(a.right, b.x + b.width) - Math.max(a.left, b.x)) *
  Math.max(0, Math.min(a.bottom, b.y + b.height) - Math.max(a.top, b.y));
const motionIds = ["curious", "thinking", "explaining", "emphasis", "approval"];
function roundedRoute(from, to, laneX) {
  const pts = [from],
    direction = to.x > laneX ? 1 : -1,
    r = Math.min(65, Math.abs(to.x - laneX) * 0.5),
    turn = { x: laneX, y: to.y + r },
    end = { x: laneX + direction * r, y: to.y };
  if (Math.abs(to.x - laneX) < 10) {
    pts.push(to);
  } else {
    pts.push(turn);
    for (let i = 1; i <= 32; i++) {
      const u = i / 32;
      pts.push({
        x: (1 - u) ** 2 * turn.x + 2 * (1 - u) * u * laneX + u * u * end.x,
        y: (1 - u) ** 2 * turn.y + 2 * (1 - u) * u * to.y + u * u * end.y,
      });
    }
    pts.push(to);
  }
  const lengths = [0];
  for (let i = 1; i < pts.length; i++)
    lengths.push(
      lengths[i - 1] +
        Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y),
    );
  return {
    points: pts,
    length: lengths.at(-1),
    at(u) {
      const d = clamp(u) * lengths.at(-1);
      let i = 1;
      while (i < lengths.length - 1 && d > lengths[i]) i++;
      return lerp(
        pts[i - 1],
        pts[i],
        (d - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1),
      );
    },
  };
}
export async function createHeadLibrary(
  manifestUrl = new URL("./manifest.json", import.meta.url),
) {
  const manifest = await (await fetch(manifestUrl)).json(),
    sprites = new Map();
  await Promise.all(
    manifest.expressions.map(async (a) => {
      const image = new Image();
      image.src = new URL(a.file, manifestUrl).href;
      await image.decode();
      sprites.set(a.id, { ...a, image });
    }),
  );
  function extents(id, size) {
    const a = sprites.get(id),
      s = size / a.headWidth,
      b = a.visibleBounds;
    return {
      left: (a.anchor.x - b.left) * s,
      right: (b.right - a.anchor.x) * s,
      top: (a.anchor.y - b.top) * s,
      bottom: (b.bottom - a.anchor.y) * s,
    };
  }
  function draw(
    ctx,
    id,
    { x, y, size = 170, angle = 0, opacity = 1, scale = 1 } = {},
  ) {
    const a = sprites.get(id);
    if (!a) throw Error(`Unknown expression ${id}`);
    const s = (size / a.headWidth) * scale;
    ctx.save();
    ctx.globalAlpha *= opacity;
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(s, s);
    ctx.drawImage(a.image, -a.anchor.x, -a.anchor.y);
    ctx.restore();
  }
  function bounds(id, p) {
    const e = extents(id, p.size),
      s = p.scale ?? 1,
      c = Math.cos(p.angle ?? 0),
      sn = Math.sin(p.angle ?? 0),
      corners = [
        [-e.left, -e.top],
        [e.right, -e.top],
        [e.right, e.bottom],
        [-e.left, e.bottom],
      ].map(([x, y]) => ({
        x: p.x + s * (x * c - y * sn),
        y: p.y + s * (x * sn + y * c),
      }));
    return {
      left: Math.min(...corners.map((v) => v.x)),
      right: Math.max(...corners.map((v) => v.x)),
      top: Math.min(...corners.map((v) => v.y)),
      bottom: Math.max(...corners.map((v) => v.y)),
    };
  }
  function createExplainMotion({
    targetRect,
    viewport = { width: 720, height: 960 },
    size = 170,
    placement = "auto",
    avoidRects = [],
    cues = {},
    expressionIds = motionIds,
    origin,
  } = {}) {
    if (
      !targetRect ||
      !["x", "y", "width", "height"].every((k) =>
        Number.isFinite(targetRect[k]),
      ) ||
      targetRect.width <= 0 ||
      targetRect.height <= 0
    )
      throw Error("A finite target bounding box is required");
    if (
      !Number.isFinite(size) ||
      size <= 0 ||
      ![viewport.width, viewport.height].every(
        (v) => Number.isFinite(v) && v > 0,
      )
    )
      throw Error("Invalid viewport or head size");
    if (origin && ![origin.x, origin.y].every(Number.isFinite))
      throw Error("Invalid origin");
    const rect = { ...targetRect },
      padding = 30,
      margin = 22,
      reach = { left: 0, right: 0, top: 0, bottom: 0 };
    for (const id of expressionIds) {
      const e = extents(id, size);
      for (const k of Object.keys(reach))
        reach[k] = Math.max(reach[k], e[k] * 1.16);
    }
    const cx = rect.x + rect.width / 2,
      cy = rect.y + rect.height / 2;
    const candidates = [
      { side: "above", x: cx, y: rect.y - padding - reach.bottom },
      { side: "left", x: rect.x - padding - reach.right, y: cy },
      { side: "right", x: rect.x + rect.width + padding + reach.left, y: cy },
      { side: "below", x: cx, y: rect.y + rect.height + padding + reach.top },
    ];
    for (const c of candidates) {
      const b = {
        left: c.x - reach.left,
        right: c.x + reach.right,
        top: c.y - reach.top,
        bottom: c.y + reach.bottom,
      };
      const off =
        Math.max(0, margin - b.left) +
        Math.max(0, b.right - viewport.width + margin) +
        Math.max(0, margin - b.top) +
        Math.max(0, b.bottom - viewport.height + margin);
      c.score =
        off * 10000 +
        overlap(b, rect) * 100 +
        avoidRects.reduce((s, r) => s + overlap(b, r) * 100, 0) +
        (placement === "auto"
          ? candidates.indexOf(c)
          : c.side === placement
            ? 0
            : 20);
    }
    const dest = candidates.sort((a, b) => a.score - b.score)[0];
    if (dest.score >= 10000)
      throw Error("No clear space near this target at the requested head size");
    const leftRoom = rect.x - margin,
      rightRoom = viewport.width - (rect.x + rect.width) - margin,
      laneX =
        leftRoom >= reach.left + reach.right + padding
          ? margin + reach.left
          : rightRoom >= reach.left + reach.right + padding
            ? viewport.width - margin - reach.right
            : dest.x > viewport.width / 2
              ? margin + reach.left
              : viewport.width - margin - reach.right;
    const from = origin ?? { x: laneX, y: viewport.height + reach.top + 35 },
      route = roundedRoute(from, dest, laneX);
    const timing = {
      moveStart: 0.15,
      arrive: 2.15,
      emphasis: 4.4,
      confirm: 5.3,
      end: 6.8,
      ...cues,
    };
    if (
      !(
        timing.moveStart < timing.arrive &&
        timing.arrive < timing.emphasis &&
        timing.emphasis < timing.confirm &&
        timing.confirm < timing.end
      )
    )
      throw Error("Motion cues must be ordered");
    function sample(time) {
      const t = clamp(time, 0, timing.end),
        u = ease((t - timing.moveStart) / (timing.arrive - timing.moveStart)),
        pos = route.at(u),
        expression =
          t < 0.35
            ? "curious"
            : t < timing.arrive - 0.12
              ? "thinking"
              : t < timing.emphasis
                ? "explaining"
                : t < timing.confirm
                  ? "emphasis"
                  : "approval";
      let angle = 0,
        scale = 1;
      if (t < timing.arrive) {
        const before = route.at(Math.max(0, u - 0.008)),
          after = route.at(Math.min(1, u + 0.008)),
          vx = after.x - before.x;
        angle = clamp(vx / 14, -1, 1) * 0.055 * Math.sin(Math.PI * u);
      }
      if (t > timing.arrive && t < timing.emphasis) {
        const q = t - timing.arrive;
        angle =
          -0.028 * Math.sin(Math.PI * clamp(q / 0.52)) * Math.exp(-q * 0.8);
        scale = 1 + 0.012 * Math.sin(Math.PI * clamp(q / 0.5));
      }
      if (t >= timing.emphasis && t < timing.confirm) {
        const q = clamp((t - timing.emphasis) / 0.55);
        scale = 1 + 0.045 * Math.sin(Math.PI * q);
        angle = 0.025 * Math.sin(Math.PI * q);
      }
      if (t >= timing.confirm) {
        const q = clamp((t - timing.confirm) / 0.48);
        angle = -0.025 * Math.sin(Math.PI * q);
      }
      const pose = {
        ...pos,
        size,
        scale,
        angle,
        opacity: ease(t / 0.25),
        expression,
        phase:
          t < timing.arrive
            ? "moving"
            : t < timing.emphasis
              ? "explaining"
              : t < timing.confirm
                ? "emphasis"
                : "confirmation",
        arrived: t >= timing.arrive,
        time: t,
      };
      pose.bounds = bounds(expression, pose);
      return pose;
    }
    function connector(p) {
      let start, end;
      if (dest.side === "above") {
        start = { x: p.x, y: p.bounds.bottom + 5 };
        end = {
          x: clamp(p.x, rect.x + 20, rect.x + rect.width - 20),
          y: rect.y,
        };
      } else if (dest.side === "below") {
        start = { x: p.x, y: p.bounds.top - 5 };
        end = {
          x: clamp(p.x, rect.x + 20, rect.x + rect.width - 20),
          y: rect.y + rect.height,
        };
      } else if (dest.side === "left") {
        start = { x: p.bounds.right + 5, y: p.y };
        end = {
          x: rect.x,
          y: clamp(p.y, rect.y + 20, rect.y + rect.height - 20),
        };
      } else {
        start = { x: p.bounds.left - 5, y: p.y };
        end = {
          x: rect.x + rect.width,
          y: clamp(p.y, rect.y + 20, rect.y + rect.height - 20),
        };
      }
      return { start, end };
    }
    function render(ctx, time, { showConnector = true, opacity = 1 } = {}) {
      const p = sample(time);
      if (showConnector && p.arrived) {
        const { start, end } = connector(p),
          a = ease((time - timing.arrive) / 0.28),
          point = lerp(start, end, a);
        ctx.save();
        ctx.globalAlpha *= a * opacity;
        ctx.strokeStyle = "#8054c5";
        ctx.fillStyle = "#8054c5";
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.quadraticCurveTo(
          (start.x + point.x) / 2 + 7,
          (start.y + point.y) / 2,
          point.x,
          point.y,
        );
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      draw(ctx, p.expression, { ...p, opacity: p.opacity * opacity });
      return p;
    }
    return {
      duration: timing.end,
      targetRect: rect,
      destination: dest,
      timing,
      route,
      sample,
      render,
      connector,
    };
  }
  function createMotion(type, options = {}) {
    const recipe = MOTIONS[type];
    if (!recipe) throw Error(`Unknown motion: ${type}`);
    const {
      duration = recipe.duration,
      variant = "opening",
      startTime = 0,
      connectorColor = "#8054c5",
      ...rest
    } = options;
    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      !Number.isFinite(startTime)
    )
      throw Error("Invalid duration or startTime");
    if (type === "greeting" && !recipe.variants.includes(variant))
      throw Error("Greeting variant must be opening or farewell");
    const base = createExplainMotion({
      ...rest,
      expressionIds: recipe.expressions,
      cues: options.cues,
    });
    const end = base.duration;
    function sample(videoTime) {
      const local = ((videoTime - startTime) * end) / duration,
        t = clamp(local, 0, end),
        p = base.sample(t);
      const k =
        t < 0.35
          ? 0
          : t < base.timing.arrive - 0.12
            ? 1
            : t < base.timing.emphasis
              ? 2
              : t < base.timing.confirm
                ? 3
                : 4;
      p.expression = recipe.expressions[k];
      const q = t - base.timing.arrive,
        b = t - base.timing.emphasis,
        r = t - base.timing.confirm;
      p.angle = 0;
      p.scale = 1;
      if (!p.arrived)
        p.angle =
          0.045 *
          Math.sin(
            Math.PI *
              clamp(
                (t - base.timing.moveStart) /
                  (base.timing.arrive - base.timing.moveStart),
              ),
          );
      const pulse = (v, span) =>
        v >= 0 && v <= span ? Math.sin((Math.PI * v) / span) ** 2 : 0;
      // All offsets return to zero at cue boundaries. Never warp the face.
      if (type === "explain" && p.arrived) {
        p.angle = -0.04 * pulse(q, 0.65);
        p.y += 3 * pulse(q, 0.65);
      }
      if (type === "memory" && p.arrived) {
        p.y += 5 * pulse(b, 0.38) + 5 * pulse(b - 0.48, 0.38);
        p.angle = -0.025 * pulse(b, 0.38);
      }
      if (type === "inspiration" && p.arrived) {
        p.angle = -0.065 * pulse(q, 1.7);
        p.y -= 17 * pulse(b, 0.7);
        p.angle += 0.035 * pulse(b, 0.7);
      }
      if (type === "emphasis" && p.arrived) {
        p.scale += 0.06 * pulse(b, 0.65);
        p.angle = -0.035 * pulse(b, 0.65);
      }
      if (type === "warning" && p.arrived) {
        p.y -= 9 * ease(b / 0.42);
        p.angle = 0.035 * pulse(b, 0.65);
      }
      if (type === "greeting") {
        if (variant === "opening") {
          p.angle += 0.09 * pulse(q, 0.9);
          p.y -= 9 * pulse(q, 0.75);
        } else {
          // The farewell is visible from frame zero, then exits on the reversed route.
          const exitStart = base.timing.confirm,
            exitU = ease((t - exitStart) / (end - exitStart));
          const pos = base.route.at(1 - exitU);
          p.x = pos.x;
          p.y = pos.y;
          p.expression =
            t < base.timing.emphasis
              ? "laughing"
              : t < exitStart
                ? "encouraging"
                : "farewell";
          p.angle = 0.065 * pulse(t, 0.9) - 0.08 * Math.sin(Math.PI * exitU);
          p.opacity = 1;
          p.arrived = t < exitStart;
          p.phase =
            t < base.timing.emphasis
              ? "explaining"
              : t < exitStart
                ? "confirmation"
                : "exiting";
        }
      }
      p.visible = local >= 0 && local <= end;
      if (!p.visible) p.opacity = 0;
      p.localTime = t;
      p.time = videoTime;
      p.bounds = bounds(p.expression, p);
      return p;
    }
    function render(
      ctx,
      videoTime,
      { showConnector = true, opacity = 1 } = {},
    ) {
      const p = sample(videoTime);
      if (!p.visible) return p;
      if (showConnector && p.arrived && type !== "greeting") {
        const { start, end } = base.connector(p),
          a = ease((p.localTime - base.timing.arrive) / 0.28),
          point = lerp(start, end, a);
        ctx.save();
        ctx.globalAlpha *= a * opacity;
        ctx.strokeStyle = connectorColor;
        ctx.fillStyle = connectorColor;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        ctx.quadraticCurveTo(
          (start.x + point.x) / 2 + 7,
          (start.y + point.y) / 2,
          point.x,
          point.y,
        );
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      draw(ctx, p.expression, { ...p, opacity: p.opacity * opacity });
      return p;
    }
    return {
      type,
      variant,
      duration,
      startTime,
      targetRect: base.targetRect,
      destination: base.destination,
      timing: Object.fromEntries(
        Object.entries(base.timing).map(([k, v]) => [
          k,
          startTime + (v / end) * duration,
        ]),
      ),
      sample,
      render,
      connector: base.connector,
    };
  }
  return {
    manifest,
    draw,
    bounds,
    createExplainMotion,
    createMotion,
    motions: MOTIONS,
    expressionIds: [...sprites.keys()],
  };
}
