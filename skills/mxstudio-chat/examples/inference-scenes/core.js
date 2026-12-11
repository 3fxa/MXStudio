/* Shared deterministic scene renderer for previews, style frames and export. */
(function (root) {
  const formats = {
    portrait: {
      id: "portrait",
      name: "竖屏",
      ratio: "9:16",
      width: 1080,
      height: 1920,
    },
    landscape: {
      id: "landscape",
      name: "横屏",
      ratio: "16:9",
      width: 1920,
      height: 1080,
    },
    square: {
      id: "square",
      name: "方形",
      ratio: "1:1",
      width: 1080,
      height: 1080,
    },
  };
  const formatFor = (id) =>
    Object.hasOwn(formats, id) ? formats[id] : formats.portrait;
  const themes = {
    technical: {
      bg: "#151d31",
      ink: "#eef2ff",
      muted: "#91a2c8",
      line: "#344465",
      cache: "#a38cff",
      block: "#3c345c",
      signal: "#85d9ce",
    },
    paper: {
      bg: "#f3f6fc",
      ink: "#263c60",
      muted: "#7c8dab",
      line: "#d7e0ee",
      cache: "#547bc7",
      block: "#dce6f8",
      signal: "#408e92",
    },
    editorial: {
      bg: "#faf1df",
      ink: "#514639",
      muted: "#9c8e7c",
      line: "#e4d4bb",
      cache: "#bd784d",
      block: "#efd8b9",
      signal: "#668777",
    },
  };
  const titles = [
    [
      "每一个新词，都从哪里开始？",
      "先认识 Query、Key、Value",
      "把已经算过的，留在原地",
      "读取历史，再追加新的缓存",
      "少一些重复，多一份记忆",
      "用空间，换一部分计算",
    ],
    [
      "为什么第一个字，要多等一会儿？",
      "先处理你发来的输入",
      "第一个 token，出现了",
      "接下来，一步一步生成",
      "两种等待，分别观察",
      "开始更快，还是说完更快？",
    ],
    [
      "每个请求，都有自己的长度",
      "一批开始，未必一起结束",
      "提前结束，留下了空位",
      "让新请求，及时进入",
      "每轮迭代，重新安排",
      "让有限的位置，持续被利用",
    ],
  ];
  const captions = [
    [
      "每生成一个新 token，都要重算过去吗？",
      "Query 用来匹配，Key 与 Value 保存信息。",
      "保留历史 token 的 Key 和 Value，留给后续生成复用。",
      "新 Query 读取已有缓存，再追加新的 Key 和 Value。",
      "缓存减少重复计算，也会占用更多显存。",
      "用显存空间，换一部分重复计算的减少。",
    ],
    [
      "为什么首字等待和后续生成的速度不一样？",
      "Prefill 处理输入 token，并建立缓存。",
      "首个 token 出现，进入生成过程。",
      "Decode 每一步生成一个新的 token。",
      "首字等待和逐字速度，需要分别观察。",
      "开始速度和生成速度，是两个优化方向。",
    ],
    [
      "有的请求只说一句话，有的要写一篇文章。",
      "一批请求同时开始，完成时间却不同。",
      "等待最后一个请求，会留下空闲位置。",
      "新请求可以加入已经释放的位置。",
      "每轮检查状态，持续安排新成员。",
      "提高利用率与吞吐，也要关注延迟和显存。",
    ],
  ];
  const names = [
    ["提出问题", "注意力结构", "保留历史", "读取与追加", "空间与计算", "回顾"],
    ["首字等待", "处理输入", "首个 token", "逐步解码", "延迟观察", "回顾"],
    ["长短请求", "固定批次", "空位释放", "新请求加入", "持续调度", "回顾"],
  ];
  const esc = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const ease = (x) => {
    x = clamp(x);
    return x * x * (3 - 2 * x);
  };
  function sceneSvg({
    style = "technical",
    topic = 0,
    time = 29,
    showCaption = true,
    aspect = "portrait",
  } = {}) {
    const c = themes[style] || themes.technical,
      k = clamp(Number(topic) || 0, 0, 2),
      t = clamp(Number(time) || 0, 0, 71.999),
      shot = Math.floor(t / 12),
      u = t % 12,
      appear = ease(u / 1.4);
    const text = (x, y, s, size = 16, fill = c.ink, extra = "") =>
      `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${extra}>${esc(s)}</text>`;
    let body = "";
    if (k === 0) {
      const count = shot < 2 ? Math.min(5, Math.floor(t / 4) + 1) : 5;
      body +=
        text(354, 167, "历史 token", 14, c.muted) +
        text(804, 167, "新 token", 14, c.muted);
      for (let r = 0; r < 2; r++)
        for (let i = 0; i < 6; i++) {
          const x = 352 + i * 77,
            y = 190 + r * 75,
            isNew = i === 5,
            opacity = isNew ? ease((u - 3) / 3) : i < count ? 1 : 0.16;
          body += `<g opacity="${opacity}"><rect x="${x}" y="${y}" width="61" height="53" rx="9" fill="${isNew ? c.cache : c.block}" fill-opacity="${isNew ? 0.22 : 1}" stroke="${c.cache}" ${isNew ? 'stroke-dasharray="5 4"' : ""}/>${text(x + 30.5, y + 33, (r ? "V" : "K") + (i + 1), 19, c.ink, 'text-anchor="middle"')}</g>`;
        }
      const qx = 235 + ease((u - 1) / 5) * 10;
      body += `<rect x="${qx}" y="223" width="82" height="59" rx="10" fill="${c.signal}" fill-opacity=".12" stroke="${c.signal}"/>${text(qx + 41, 259, "Query", 17, c.signal, 'text-anchor="middle"')}<path d="M${qx + 82} 252H340" stroke="${c.signal}" stroke-width="2"/><circle cx="${qx + 85 + ((u % 2) / 2) * 17}" cy="252" r="4" fill="${c.signal}"/>`;
      body +=
        text(354, 354, "已缓存的 Key / Value", 13, c.muted) +
        text(785, 354, "追加", 13, c.muted);
      const active = Math.floor((u % 6) / 1.2);
      body += `<path d="M${qx + 40} 224Q300 132 ${382 + active * 77} 188" stroke="${c.signal}" stroke-width="1.8" fill="none" opacity="${0.3 + Math.sin(u * 2) * 0.12}"/>`;
      if (shot === 4) {
        body +=
          text(350, 405, "减少重复计算", 17, c.signal) +
          text(640, 405, "显存随序列增长", 17, c.cache);
      }
    } else if (k === 1) {
      body +=
        text(250, 175, "Prefill", 19, c.cache) +
        text(625, 175, "Decode", 19, c.signal);
      for (let i = 0; i < 7; i++)
        body += `<rect x="${250 + i * 42}" y="199" width="32" height="43" rx="5" fill="${c.block}" stroke="${c.cache}" opacity="${0.3 + 0.7 * ease((u - i * 0.2) / 1.6)}"/>`;
      const n =
        shot < 2 ? 0 : Math.min(6, Math.floor((shot - 2) * 1.5 + u / 2) + 1);
      for (let i = 0; i < 6; i++)
        body += `<rect x="${625 + i * 39}" y="199" width="29" height="43" rx="5" fill="${c.signal}" stroke="${c.signal}" fill-opacity="${i < n ? 0.55 : 0.08}" stroke-opacity="${i < n ? 1 : 0.22}"/>`;
      body += `<path d="M250 310H879" stroke="${c.line}" stroke-width="2"/><rect x="250" y="303" width="288" height="14" rx="4" fill="${c.cache}"/><rect x="625" y="303" width="${Math.max(5, Math.min(233, n * 39))}" height="14" rx="4" fill="${c.signal}"/><circle cx="${250 + (t / 72) * 629}" cy="310" r="5" fill="${c.ink}"/>`;
      body +=
        text(250, 355, "处理输入", 15, c.muted) +
        text(625, 355, "逐步生成", 15, c.muted) +
        text(250, 407, "首字等待", 16, c.cache) +
        text(625, 407, "每个 token 的间隔", 16, c.signal);
    } else {
      const phase = shot < 3 ? 0 : ease(u / 4),
        play = (t % 12) / 12;
      for (let r = 0; r < 4; r++) {
        body += text(232, 194 + r * 47, "请求 " + (r + 1), 14, c.muted);
        for (let i = 0; i < 10; i++) {
          const freed = r === 1 && i > 3,
            other = r === 3 && i > 6,
            x = 327 + i * 53,
            y = 173 + r * 47,
            color = freed && phase > 0.2 ? c.signal : c.cache;
          body += `<rect x="${x}" y="${y}" width="43" height="31" rx="5" fill="${freed ? (phase > 0.2 ? c.signal : c.line) : c.block}" fill-opacity="${freed ? 0.15 + phase * 0.45 : other ? 0.22 : 1}" stroke="${color}" stroke-opacity="${other ? 0.25 : 0.8}"/>`;
        }
      }
      body +=
        `<path d="M${327 + play * 530} 163V366" stroke="${c.signal}" stroke-width="2" opacity=".55"/>` +
        text(
          329,
          408,
          shot >= 3 ? "空位释放 → 新请求加入" : "请求长短不同，完成时间不同",
          17,
          c.signal,
        );
    }
    const f = formatFor(aspect);
    const lines = (s, max) => {
      const out = [];
      let line = "",
        units = 0;
      for (const token of s.match(/[A-Za-z0-9]+|\s+|./gu) || []) {
        const width = Array.from(token).reduce(
          (n, c) => n + (/[^\x00-\x7F]/.test(c) ? 1 : 0.55),
          0,
        );
        if (
          units + width > max &&
          line &&
          !/^[，。？！、：；）]/u.test(token)
        ) {
          out.push(line.trim());
          line = "";
          units = 0;
        }
        line += token;
        units += width;
      }
      if (line.trim()) out.push(line.trim());
      if (out.length > 1 && Array.from(out.at(-1)).length < 3) {
        const tail = Array.from(out[out.length - 2]);
        out[out.length - 1] = tail.splice(-3).join("") + out.at(-1);
        out[out.length - 2] = tail.join("");
      }
      return out;
    };
    const wrapped = (s, x, y, size, max, fill = c.ink, extra = "") =>
      lines(s, max)
        .map((line, i) => text(x, y + i * size * 1.5, line, size, fill, extra))
        .join("");
    let width = 960,
      height = 540,
      content;
    if (f.id === "portrait") {
      width = 540;
      height = 960;
      let diagram = "";
      if (k === 0) {
        diagram +=
          text(270, 306, "Query", 22, c.signal, 'text-anchor="middle"') +
          `<rect x="210" y="273" width="120" height="52" rx="11" stroke="${c.signal}" fill="${c.signal}" fill-opacity=".09"/><path d="M270 326V377" stroke="${c.signal}" stroke-width="2"/><circle cx="270" cy="${331 + ((u % 2) / 2) * 39}" r="4" fill="${c.signal}"/>`;
        diagram += text(61, 382, "历史 Key / Value", 18, c.muted);
        for (let r = 0; r < 2; r++)
          for (let i = 0; i < 6; i++) {
            const x = 61 + i * 70,
              y = 404 + r * 82,
              isNew = i === 5,
              opacity = isNew ? ease((u - 3) / 3) : 1;
            diagram += `<g opacity="${opacity}"><rect x="${x}" y="${y}" width="58" height="61" rx="9" fill="${isNew ? c.cache : c.block}" fill-opacity="${isNew ? 0.22 : 1}" stroke="${c.cache}" ${isNew ? 'stroke-dasharray="5 4"' : ""}/>${text(x + 29, y + 38, (r ? "V" : "K") + (i + 1), 22, c.ink, 'text-anchor="middle"')}</g>`;
          }
        diagram +=
          text(61, 592, "读取已有缓存", 19, c.signal) +
          text(411, 592, "追加", 19, c.cache);
        diagram +=
          `<path d="M62 641H477" stroke="${c.line}"/>` +
          text(
            61,
            687,
            shot === 4 ? "显存随序列增长" : "保留已经算过的结果",
            23,
            c.ink,
          ) +
          text(
            61,
            727,
            shot === 4 ? "注意力匹配仍然存在" : "让下一次生成继续复用",
            18,
            c.muted,
          );
      } else if (k === 1) {
        diagram +=
          text(60, 303, "Prefill", 27, c.cache) +
          text(60, 338, "处理整段输入", 18, c.muted);
        for (let i = 0; i < 7; i++)
          diagram += `<rect x="${60 + i * 61}" y="363" width="47" height="58" rx="7" fill="${c.block}" stroke="${c.cache}" opacity="${0.3 + 0.7 * ease((u - i * 0.2) / 1.6)}"/>`;
        diagram +=
          `<path d="M270 444V480" stroke="${c.signal}" stroke-width="2"/>` +
          text(60, 527, "Decode", 27, c.signal) +
          text(60, 562, "每一步，生成一个新 token", 18, c.muted);
        const n =
          shot < 2 ? 0 : Math.min(6, Math.floor((shot - 2) * 1.5 + u / 2) + 1);
        for (let i = 0; i < 6; i++)
          diagram += `<rect x="${60 + i * 70}" y="587" width="57" height="58" rx="7" fill="${c.signal}" fill-opacity="${i < n ? 0.45 : 0.06}" stroke="${c.signal}" stroke-opacity="${i < n ? 1 : 0.22}"/>`;
        diagram += text(
          60,
          719,
          shot < 3 ? "先开始，再逐步说完" : "首字等待 / 逐字速度",
          22,
          c.ink,
        );
      } else {
        const phase = shot < 3 ? 0 : ease(u / 4),
          play = (t % 12) / 12;
        for (let r = 0; r < 4; r++) {
          diagram += text(60, 313 + r * 88, "请求 " + (r + 1), 17, c.muted);
          for (let i = 0; i < 10; i++) {
            const freed = r === 1 && i > 3,
              other = r === 3 && i > 6,
              color = freed && phase > 0.2 ? c.signal : c.cache;
            diagram += `<rect x="${60 + i * 43}" y="${330 + r * 88}" width="34" height="39" rx="5" fill="${freed ? (phase > 0.2 ? c.signal : c.line) : c.block}" fill-opacity="${freed ? 0.15 + phase * 0.45 : other ? 0.22 : 1}" stroke="${color}" stroke-opacity="${other ? 0.25 : 0.8}"/>`;
          }
        }
        diagram +=
          `<path d="M${60 + play * 422} 321V644" stroke="${c.signal}" stroke-width="2" opacity=".55"/>` +
          text(
            60,
            721,
            shot >= 3 ? "释放空位 → 新请求加入" : "完成时间不同，空位出现",
            22,
            c.signal,
          );
      }
      content =
        text(42, 62, "MXStudio  /  AI Infra", 16, c.muted) +
        text(498, 62, `0${shot + 1} / 06`, 15, c.muted, 'text-anchor="end"') +
        wrapped(titles[k][shot], 42, 144, 35, 13, c.ink, 'font-weight="600"') +
        `<g opacity="${0.65 + appear * 0.35}" transform="translate(0 ${8 * (1 - appear)})">${diagram}</g>`;
      if (showCaption)
        content +=
          `<rect x="36" y="802" width="468" height="112" rx="12" fill="${c.block}" opacity=".7"/>` +
          wrapped(
            captions[k][shot],
            270,
            847,
            21,
            20,
            c.ink,
            'text-anchor="middle"',
          );
    } else if (f.id === "square") {
      width = 720;
      height = 720;
      content =
        text(33, 43, "MXStudio  /  AI Infra", 15, c.muted) +
        text(687, 43, `0${shot + 1} / 06`, 15, c.muted, 'text-anchor="end"') +
        wrapped(titles[k][shot], 33, 109, 32, 20, c.ink, 'font-weight="600"') +
        `<g opacity="${0.65 + appear * 0.35}" transform="translate(-145 ${100 + 8 * (1 - appear)}) scale(.9)">${body}</g>`;
      if (showCaption)
        content +=
          `<rect x="36" y="592" width="648" height="92" rx="10" fill="${c.block}" opacity=".7"/>` +
          wrapped(
            captions[k][shot],
            360,
            629,
            21,
            29,
            c.ink,
            'text-anchor="middle"',
          );
    } else {
      content =
        text(32, 36, "MXStudio  /  AI Infra", 12, c.muted) +
        text(928, 36, `0${shot + 1} / 06`, 12, c.muted, 'text-anchor="end"') +
        text(33, 92, titles[k][shot], 31, c.ink, 'font-weight="600"') +
        `<g opacity="${0.65 + appear * 0.35}" transform="translate(-85 ${8 * (1 - appear)})">${body}</g>`;
      if (showCaption)
        content +=
          `<rect x="132" y="467" width="696" height="41" rx="7" fill="${c.block}" opacity=".7"/>` +
          text(480, 493, captions[k][shot], 16, c.ink, 'text-anchor="middle"');
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${f.width}" height="${f.height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(names[k][shot])} · ${f.name} ${f.ratio}"><rect width="${width}" height="${height}" fill="${c.bg}"/><g font-family="XixiSans, 'PingFang SC', sans-serif">${content}</g></svg>`;
  }
  root.XixiMotion = {
    sceneSvg,
    themes,
    titles,
    captions,
    names,
    formats,
    formatFor,
    DUR: 72,
    FPS: 30,
  };
})(typeof window === "undefined" ? globalThis : window);
