// Slice the accepted 4x3 sprite sheet; preserve its pixels and transparency.
const sharp = require("sharp"),
  fs = require("fs"),
  path = require("path");
const out = __dirname,
  source = path.join(out, "../head-expressions/xixi-chibi-twelve-extra.png");
const entries = [
  ["curious", "好奇倾听"],
  ["puzzled", "疑惑"],
  ["thinking", "思考"],
  ["inspiration", "恍然大悟"],
  ["approval", "赞许"],
  ["encouraging", "鼓励"],
  ["explaining", "认真讲解"],
  ["emphasis", "重点提醒"],
  ["caution", "谨慎担心"],
  ["mistake", "发现错误"],
  ["laughing", "开心大笑"],
  ["farewell", "俏皮告别"],
];
(async () => {
  const meta = await sharp(source).metadata(),
    items = [];
  for (let i = 0; i < 12; i++) {
    const col = i % 4,
      row = Math.floor(i / 4),
      x = Math.round((col * meta.width) / 4),
      y = Math.round((row * meta.height) / 3),
      w = Math.round(((col + 1) * meta.width) / 4) - x,
      h = Math.round(((row + 1) * meta.height) / 3) - y;
    const buffer = await sharp(source)
      .extract({ left: x, top: y, width: w, height: h })
      .png()
      .toBuffer();
    fs.writeFileSync(path.join(out, "assets", entries[i][0] + ".png"), buffer);
    const { data } = await sharp(buffer)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true }),
      seen = new Uint8Array(w * h);
    let largest = [];
    for (let k = 0; k < w * h; k++)
      if (!seen[k] && data[k * 4 + 3] >= 128) {
        const stack = [k],
          part = [];
        seen[k] = 1;
        while (stack.length) {
          const v = stack.pop();
          part.push(v);
          const xx = v % w,
            yy = Math.floor(v / w);
          for (const next of [
            xx ? v - 1 : -1,
            xx < w - 1 ? v + 1 : -1,
            yy ? v - w : -1,
            yy < h - 1 ? v + w : -1,
          ])
            if (next >= 0 && !seen[next] && data[next * 4 + 3] >= 128) {
              seen[next] = 1;
              stack.push(next);
            }
        }
        if (part.length > largest.length) largest = part;
      }
    let l = w,
      t = h,
      r = 0,
      b = 0;
    for (const k of largest) {
      l = Math.min(l, k % w);
      r = Math.max(r, k % w);
      t = Math.min(t, Math.floor(k / w));
      b = Math.max(b, Math.floor(k / w));
    }
    let al = w,
      at = h,
      ar = 0,
      ab = 0;
    for (let k = 0; k < w * h; k++)
      if (data[k * 4 + 3] > 8) {
        al = Math.min(al, k % w);
        ar = Math.max(ar, k % w);
        at = Math.min(at, Math.floor(k / w));
        ab = Math.max(ab, Math.floor(k / w));
      }
    items.push({
      id: entries[i][0],
      label: entries[i][1],
      file: `assets/${entries[i][0]}.png`,
      width: w,
      height: h,
      anchor: { x: (l + r) / 2, y: (t + b) / 2 },
      headWidth: r - l + 1,
      visibleBounds: { left: al, top: at, right: ar + 1, bottom: ab + 1 },
    });
  }
  const { MOTIONS } = await import("./motions.js");
  fs.writeFileSync(
    path.join(out, "manifest.json"),
    JSON.stringify(
      {
        version: 2,
        source: "../head-expressions/xixi-chibi-twelve-extra.png",
        expressions: items,
        motions: Object.entries(MOTIONS).map(([id, r]) => ({
          id,
          label: r.label,
          duration: r.duration,
          status: "candidate",
          ...(r.variants ? { variants: r.variants } : {}),
        })),
      },
      null,
      2,
    ),
  );
  console.log("Prepared", items.length, "unchanged transparent sprites");
})();
