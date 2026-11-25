/** Public motion recipes. Fractions refer to the actor's local duration. */
export const MOTIONS = Object.freeze({
  explain: {
    label: "讲解",
    duration: 6.8,
    description: "沿弧线靠近知识点，停稳讲解，轻点头收势。",
    expressions: ["curious", "thinking", "explaining", "emphasis", "approval"],
  },
  memory: {
    label: "帮助记忆",
    duration: 6.8,
    description: "移到记忆点，提醒后两次轻点头，最后鼓励确认。",
    expressions: [
      "curious",
      "explaining",
      "emphasis",
      "approval",
      "encouraging",
    ],
  },
  inspiration: {
    label: "发现灵感",
    duration: 6.8,
    description: "疑惑着靠近，歪头思考，亮出灯泡并轻跃，开心收势。",
    expressions: ["puzzled", "thinking", "thinking", "inspiration", "laughing"],
  },
  emphasis: {
    label: "强调重点",
    duration: 6.2,
    description: "快速靠近并停住，短促前倾、提醒，最后停留供阅读。",
    expressions: [
      "curious",
      "explaining",
      "explaining",
      "emphasis",
      "emphasis",
    ],
  },
  warning: {
    label: "警告提醒",
    duration: 6.8,
    description: "发现疑点，停稳警告，识别错误时略后撤，保持谨慎。",
    expressions: ["puzzled", "caution", "caution", "mistake", "caution"],
  },
  greeting: {
    label: "开场与告别",
    duration: 6.8,
    description: "开场俏皮探入；告别先开心回应，再回头倾斜并离场。",
    expressions: ["curious", "curious", "laughing", "encouraging", "farewell"],
    variants: ["opening", "farewell"],
  },
});
