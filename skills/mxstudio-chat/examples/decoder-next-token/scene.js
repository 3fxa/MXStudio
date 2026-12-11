// 用完整时间轴驱动两镜。单镜预览也会收到同一个绝对时间 t。
export function createScene({ ctx, width, height, headLibrary }) {
  const paper = '#fcfaf7';
  const ink = '#2c1d39';
  const violet = '#654396';
  const lilac = '#ede5f5';
  const line = '#cfc3db';
  const gold = '#f5be57';
  const ochre = '#774809';

  const clamp = value => Math.max(0, Math.min(1, value));
  function ease(t, start, end) {
    const p = clamp((t - start) / (end - start));
    return p * p * (3 - 2 * p);
  }
  const mix = (a, b, p) => a + (b - a) * p;

  // 两镜共享 720×960 设计坐标和底部字幕保留区，渲染时同比例放大。
  const head = headLibrary.createMotion('emphasis', {
    viewport: { width: 720, height: 960 },
    size: 74,
    targetRect: { x: 367, y: 390, width: 66, height: 70 },
    avoidRects: [{ x: 0, y: 832, width: 720, height: 128 }],
    placement: 'above', origin: { x: 624, y: 273 },
    startTime: 21.7, duration: 4.7, connectorColor: violet,
  });

  const firstHead = headLibrary.createMotion('inspiration', {
    viewport: { width: 720, height: 960 },
    size: 76,
    targetRect: { x: 367, y: 390, width: 66, height: 70 },
    avoidRects: [{ x: 0, y: 832, width: 720, height: 128 }],
    placement: 'right', origin: { x: 652, y: 514 },
    startTime: 8.1, duration: 5, connectorColor: violet,
  });

  function label(text, x, y, size, color = ink, align = 'left') {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + size + 'px Xixi, sans-serif';
    ctx.fillText(text, x, y);
  }

  function box(x, y, w, h, radius, fill, border) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (border) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = border;
      ctx.stroke();
    }
  }

  function tile(text, x, y, w, generated = false) {
    box(x, y, w, 70, 13, generated ? '#ffe2a8' : '#fff', generated ? gold : line);
    label(text, x + w / 2, y + 35, 34, generated ? ochre : ink, 'center');
  }

  function trace(points, amount, color) {
    // 两股信号分别沿输入和输出路径移动，复用一轮后留下来的上下文。
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = line;
    ctx.stroke();
    if (amount <= 0 || amount >= 1) return;
    const segment = amount * (points.length - 1);
    const index = Math.floor(segment);
    const from = points[index], to = points[index + 1];
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(mix(from[0], to[0], segment % 1), mix(from[1], to[1], segment % 1), 7, 0, Math.PI * 2);
    ctx.fill();
  }

  function decoder(t) {
    const glyphX = 244, glyphY = 136;
    const passes = [6.5, 14.2, 25, 28.2];
    const local = t - (passes.filter(at => at <= t).at(-1) ?? -100);
    trace([[103, 378], [103, 276], [291, 276], [291, 236]], ease(local, 0, 1.65), violet);
    trace([[382, 236], [382, 276], [481, 276], [481, 365], [403, 365]], ease(local, 2, 3.4), ochre);
    box(glyphX - 12, glyphY + 20, 276, 87, 19, lilac, line);
    box(glyphX - 6, glyphY + 10, 276, 87, 19, lilac, line);
    box(glyphX, glyphY, 276, 87, 19, '#fff', violet);
    for (let i = 0; i < 3; i++) {
      const pulse = Math.sin(Math.PI * clamp((local - 1.2 - .22 * i) / .8));
      box(glyphX + 17 + i * 11, glyphY + 35 - pulse * 8, 7, 25 + pulse * 16, 3, pulse > .1 ? gold : violet);
    }
    label('Decoder', glyphX + 74, glyphY + 45, 39, violet);
  }

  function context(t) {
    const words = [
      ['今天', 51, 103, 2.2], ['天气', 167, 103, 2.42], ['真', 283, 66, 2.64],
    ];
    for (const [word, x, w, at] of words) {
      const shown = ease(t, at, at + .46);
      ctx.save();
      ctx.globalAlpha = shown;
      tile(word, x, 390 + (1 - shown) * 18, w);
      ctx.restore();
    }
    // 用同色把候选中的“好”移到语句末尾，第二镜继续引用它。
    const flight = ease(t, 11.2, 12.6);
    if (t < 12.6) {
      ctx.save();
      ctx.setLineDash([6, 6]);
      box(367, 390, 66, 70, 13, null, violet);
      ctx.restore();
      label('?', 400, 426, 35, violet, 'center');
    }
    if (flight > 0) {
      const x = mix(63, 367, flight);
      const y = mix(602, 390, flight) - Math.sin(flight * Math.PI) * 72;
      tile('好', x, y, 66, true);
    }
  }

  function candidates(t) {
    const show = ease(t, 6.6, 7.4) * (1 - ease(t, 12.3, 13.2));
    if (!show) return;
    ctx.save();
    ctx.globalAlpha = show;
    label('下一块有哪些可能？', 53, 547, 31, violet);
    for (const [i, word] of ['好', '冷', '热'].entries()) {
      const selected = i === 0 && t >= 10.94;
      const alpha = i === 0 ? 1 : mix(1, .46, ease(t, 10.94, 11.5));
      ctx.save();
      ctx.globalAlpha *= alpha;
      const x = 53 + i * 202;
      box(x, 596, 177, 83, 13, selected ? '#ffe2a8' : lilac, selected ? gold : line);
      if (i !== 0 || t <= 11.2) label(word, x + 49, 639, 38, selected ? ochre : violet, 'center');
      ctx.restore();
    }
    ctx.restore();
  }

  const continuation = [
    ['，', 53, 56], ['适合', 120, 100], ['出去', 231, 100],
    ['散步', 342, 100], ['。', 453, 56],
  ];
  function moreText(t) {
    const reveal = ease(t, 13.35, 14.1);
    if (!reveal) return;
    ctx.save();
    ctx.globalAlpha = reveal;
    const secondShot = t >= 20.5;
    label(secondShot ? '继续生成的词块' : '接着预测', 53, 547, 27, violet);
    for (const [i, [word, x, w]] of continuation.entries()) {
      const at = 17.45 + i * .43;
      const shown = ease(t, at, at + .40);
      if (!shown) continue;
      ctx.save();
      ctx.globalAlpha *= shown;
      tile(word, x, 590 + (1 - shown) * 16, w, true);
      ctx.restore();
    }
    if (t < 19.7) {
      const next = continuation.findIndex((item, i) => t < 17.85 + i * .43);
      if (next !== -1) {
        const [, x] = continuation[next];
        box(x + 3, 607, 4, 36, 2, violet);
      }
    }
    ctx.restore();
  }

  function tokenGuide(t) {
    const shown = ease(t, 21.75, 22.55);
    if (!shown) return;
    ctx.save();
    ctx.globalAlpha = shown;
    const lineY = 725;
    ctx.strokeStyle = violet;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(53, lineY - 14);
    ctx.lineTo(53, lineY);
    ctx.lineTo(mix(53, 510, shown), lineY);
    ctx.lineTo(mix(53, 510, shown), lineY - 14);
    ctx.stroke();
    label('token', 53, 777, 34, violet);
    label('模型处理的一小块文字', 172, 777, 28);
    const trace = ease(t, 26.9, 31.1);
    for (const [i, [, x, w]] of continuation.entries()) {
      const step = clamp(trace * continuation.length - i);
      if (step) box(x, 674, w * step, 6, 3, gold);
    }
    ctx.restore();
  }

  return { render(t) {
    ctx.setTransform(width / 720, 0, 0, height / 960, 0, 0);
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, 720, 960);
    decoder(t);
    context(t);
    candidates(t);
    moreText(t);
    tokenGuide(t);
    firstHead.render(ctx, t);
    head.render(ctx, t);
  } };
}
