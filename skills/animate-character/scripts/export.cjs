/** Render portable transparent frames. Requires npm install + npx playwright install chromium. */
const fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http"),
  { spawnSync } = require("node:child_process"),
  { chromium } = require("playwright");
const root = path.resolve(__dirname, ".."),
  args = process.argv.slice(2),
  opts = {};
for (let i = 0; i < args.length; i += 2) {
  if (!args[i].startsWith("--") || args[i + 1] === undefined)
    throw Error("Use --key value pairs");
  opts[args[i].slice(2)] = args[i + 1];
}
const fps = Number(opts.fps ?? 30),
  width = Number(opts.width ?? 1080),
  height = Number(opts.height ?? 1440),
  size = Number(opts.size ?? 180),
  duration = opts.duration ? Number(opts.duration) : undefined;
if (
  !Number.isInteger(fps) ||
  fps < 1 ||
  fps > 120 ||
  ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096) ||
  !Number.isFinite(size) ||
  size <= 0
)
  throw Error("Invalid frame rate, dimensions or size");
const values = (opts.target ?? "305,420,330,145").split(",").map(Number);
if (values.length !== 4 || !values.every(Number.isFinite))
  throw Error("Target format: x,y,width,height");
if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0))
  throw Error("Invalid duration");
const format = opts.format ?? "png";
if (!["png", "webm", "mov"].includes(format))
  throw Error("Format: png, webm or mov");
const out = path.resolve(opts.out ?? `export-${opts.motion ?? "explain"}`);
fs.mkdirSync(out, { recursive: true });
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
};
const server = http.createServer((req, res) => {
  const file = path.resolve(
    root,
    "." + decodeURIComponent(req.url.split("?")[0]),
  );
  if (!file.startsWith(root + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (e, b) => {
    if (e) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      mime[path.extname(file)] ?? "application/octet-stream",
    );
    res.end(b);
  });
});
(async () => {
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH
        ? { executablePath: process.env.CHROMIUM_PATH }
        : {}),
    });
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/render.html`);
    await page.waitForFunction(() => window.actorRenderer?.ready);
    const config = {
      type: opts.motion ?? "explain",
      variant: opts.variant ?? "opening",
      size,
      width,
      height,
      targetRect: {
        x: values[0],
        y: values[1],
        width: values[2],
        height: values[3],
      },
      ...(duration ? { duration } : {}),
    };
    const result = await page.evaluate(
      (o) => window.actorRenderer.configure(o),
      config,
    );
    const count = Math.ceil(result.duration * fps);
    const indices = opts.frames
      ? opts.frames.split(",").map(Number)
      : Array.from({ length: count }, (_, i) => i);
    if (!indices.every((i) => Number.isInteger(i) && i >= 0 && i < count))
      throw Error("Frame index outside motion duration");
    if (opts.frames && format !== "png")
      throw Error("Selected frames only support png");
    for (const i of indices) {
      await page.evaluate((t) => window.actorRenderer.render(t), i / fps);
      await page.screenshot({
        path: path.join(out, `${String(i).padStart(5, "0")}.png`),
        omitBackground: true,
      });
    }
    if (format !== "png") {
      const output = path.join(
        out,
        `xixi-${config.type}-${config.variant}.${format}`,
      );
      const codec =
        format === "webm"
          ? [
              "-c:v",
              "libvpx-vp9",
              "-pix_fmt",
              "yuva420p",
              "-b:v",
              "0",
              "-crf",
              "22",
              "-auto-alt-ref",
              "0",
            ]
          : [
              "-c:v",
              "prores_ks",
              "-profile:v",
              "4",
              "-pix_fmt",
              "yuva444p10le",
              "-alpha_bits",
              "16",
            ];
      const ff = spawnSync(
        "ffmpeg",
        [
          "-n",
          "-framerate",
          String(fps),
          "-i",
          path.join(out, "%05d.png"),
          ...codec,
          output,
        ],
        { stdio: "inherit" },
      );
      if (ff.error) throw ff.error;
      if (ff.status !== 0)
        throw Error("FFmpeg encoding failed; transparent PNG frames retained");
    }
    fs.writeFileSync(
      path.join(out, "render.json"),
      JSON.stringify(
        { config, fps, ...result, frames: indices.length, format },
        null,
        2,
      ),
    );
    console.log(`Rendered ${indices.length} transparent frames into ${out}`);
  } finally {
    if (browser) await browser.close();
    await new Promise((r) => server.close(r));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
