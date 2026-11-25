/** Demo content lives here, NOT in the reusable actor library. */
export const SCENES = {
  explain: {
    title: "Q",
    term: "Query",
    line: "用来发起查询",
    subtitle: "Q 用来发起查询。",
  },
  memory: {
    title: "Q · K · V",
    term: "",
    line: "查询 · 匹配 · 内容",
    subtitle: "记住三个角色，再看它们怎样配合。",
  },
  inspiration: {
    title: "QKᵀ",
    term: "",
    line: "从匹配分数开始",
    subtitle: "原来，查询与键的匹配可以用点积计算。",
  },
  emphasis: {
    title: "softmax(QKᵀ / √dₖ)",
    term: "",
    line: "归一化后，再加权汇总 V",
    subtitle: "重点：先得到权重，再汇总内容。",
  },
  warning: {
    title: "示例权重 ≠ 真实结果",
    term: "",
    line: "这些数字仅用于演示",
    subtitle: "注意：示例数字不代表模型真实计算结果。",
  },
  greeting: {
    title: "Transformer",
    term: "",
    line: "一起理解注意力",
    subtitle: "我们开始吧！",
  },
};
export function paintScene(
  ctx,
  { motion, type, time, actorOnly = false, variant = "opening" },
) {
  ctx.save();
  const rect = motion.targetRect,
    p = motion.sample(time),
    scene = SCENES[type];
  if (!actorOnly) {
    ctx.fillStyle = "#fcfaff";
    ctx.fillRect(0, 0, 720, 960);
    ctx.fillStyle = "#e7ddf7";
    ctx.beginPath();
    ctx.ellipse(610, 160, 235, 210, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e2f4df";
    ctx.beginPath();
    ctx.ellipse(55, 760, 180, 155, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.strokeStyle =
      type === "warning" && p.localTime >= 4.4 ? "#b84463" : "#bea7df";
    ctx.lineWidth = p.phase === "emphasis" ? 3 : 2;
    ctx.beginPath();
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, 24);
    ctx.fill();
    ctx.stroke();
    const text = (s, x, y, max, font) => {
      ctx.font = font;
      let size = parseFloat(font.match(/(\d+)px/)[1]);
      while (ctx.measureText(s).width > max && size > 12) {
        size--;
        ctx.font = font.replace(/\d+px/, size + "px");
      }
      ctx.fillText(s, x, y);
    };
    ctx.fillStyle = "#000";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    text(
      scene.title,
      rect.x + 24,
      rect.y + 50,
      rect.width - 48,
      "700 43px system-ui",
    );
    if (scene.term) {
      ctx.font = "21px system-ui";
      ctx.fillText(scene.term, rect.x + 86, rect.y + 50);
    }
    text(
      variant === "farewell" && type === "greeting" ? "下节课再见" : scene.line,
      rect.x + 24,
      rect.y + 106,
      rect.width - 48,
      "600 25px system-ui",
    );
    if (p.arrived || type === "greeting") {
      ctx.textAlign = "center";
      text(
        type === "greeting" && variant === "farewell"
          ? "下节课再见！"
          : scene.subtitle,
        360,
        905,
        650,
        "24px system-ui",
      );
    }
  }
  motion.render(ctx, time, { showConnector: !actorOnly });
  ctx.restore();
  return p;
}
