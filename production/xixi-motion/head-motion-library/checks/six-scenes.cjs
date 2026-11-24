const { chromium } = require("playwright"),
  fs = require("fs"),
  path = require("path");
(async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH }
      : {}),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 1100 },
      deviceScaleFactor: 1,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(process.env.XIXI_MOTION_URL || "http://127.0.0.1:8080/");
    await page.waitForFunction(() => window.headMotionPreview?.ready);
    const results = await page.evaluate(() => {
      const lib = window.headMotionPreview.library,
        out = [],
        used = new Set();
      let samples = 0;
      for (const type of Object.keys(lib.motions))
        for (const variant of type === "greeting"
          ? ["opening", "farewell"]
          : ["opening"])
          for (const size of [110, 180, 250])
            for (const rect of [
              { x: 305, y: 420, width: 330, height: 145 },
              { x: 80, y: 470, width: 330, height: 145 },
              { x: 250, y: 340, width: 330, height: 145 },
            ]) {
              const m = lib.createMotion(type, {
                targetRect: rect,
                size,
                variant,
              });
              let previous,
                maxStep = 0;
              for (let i = 0; i <= Math.ceil(m.duration * 120); i++) {
                const t = Math.min(m.duration, i / 120),
                  p = m.sample(t);
                used.add(p.expression);
                samples++;
                if (
                  ![p.x, p.y, p.angle, p.scale, p.opacity].every(
                    Number.isFinite,
                  )
                )
                  throw Error("Nonfinite pose");
                if (previous)
                  maxStep = Math.max(
                    maxStep,
                    Math.hypot(p.x - previous.x, p.y - previous.y),
                  );
                previous = p;
                if (p.arrived) {
                  const b = p.bounds;
                  if (
                    b.left < 0 ||
                    b.right > 720 ||
                    b.top < 0 ||
                    b.bottom > 960
                  )
                    throw Error(`${type}/${variant}/${size} outside viewport`);
                  if (
                    b.right > rect.x &&
                    b.left < rect.x + rect.width &&
                    b.bottom > rect.y &&
                    b.top < rect.y + rect.height
                  )
                    throw Error(`${type} overlaps target`);
                  const e = m.connector(p).end;
                  const onEdge =
                    ((e.x === rect.x || e.x === rect.x + rect.width) &&
                      e.y >= rect.y &&
                      e.y <= rect.y + rect.height) ||
                    ((e.y === rect.y || e.y === rect.y + rect.height) &&
                      e.x >= rect.x &&
                      e.x <= rect.x + rect.width);
                  if (!onEdge) throw Error("Connector not on target");
                }
              }
              if (maxStep > 25)
                throw Error(`Position discontinuity: ${maxStep}`);
              out.push({
                type,
                variant,
                size,
                target: rect,
                maxStepPer120fps: maxStep,
              });
              const delayed = lib.createMotion(type, {
                targetRect: rect,
                variant,
                size,
                startTime: 10,
                duration: 9,
              });
              if (
                delayed.sample(9).opacity !== 0 ||
                delayed.sample(20).opacity !== 0
              )
                throw Error("Clip leaks outside timeline");
              const a = delayed.sample(14),
                b = delayed.sample(14);
              if (JSON.stringify(a) !== JSON.stringify(b))
                throw Error("Not deterministic");
            }
      if (used.size !== 12) throw Error(`Only ${used.size} expressions used`);
      return {
        configurations: out.length,
        samples,
        usedExpressions: [...used],
        cases: out,
      };
    });
    for (const type of [
      "explain",
      "memory",
      "inspiration",
      "emphasis",
      "warning",
      "greeting",
    ]) {
      await page.evaluate((type) => {
        window.headMotionPreview.select(type);
        window.headMotionPreview.renderAt(
          type === "inspiration" ? 4.65 : type === "warning" ? 4.8 : 4.6,
        );
      }, type);
      await page
        .locator("#stage")
        .screenshot({ path: path.join(__dirname, `${type}.png`) });
    }
    await page.getByRole("button", { name: "开场与告别", exact: true }).click();
    await page.locator("#variant").selectOption("farewell");
    await page.locator("#seek").fill("5.8");
    await page
      .locator("#stage")
      .screenshot({ path: path.join(__dirname, "farewell.png") });
    await page.locator("#actorOnly").check();
    const alpha = await page.evaluate(
      () =>
        document
          .querySelector("#stage")
          .getContext("2d")
          .getImageData(0, 0, 1, 1).data[3],
    );
    if (alpha !== 0) throw Error("Nontransparent overlay corner");
    await page.locator("#actorOnly").uncheck();
    await page.getByRole("button", { name: "讲解", exact: true }).click();
    await page.locator("#seek").fill("2.8");
    await page.screenshot({
      path: path.join(__dirname, "six-scenes-review.png"),
      fullPage: true,
    });
    fs.writeFileSync(
      path.join(__dirname, "six-scenes-results.json"),
      JSON.stringify({ errors, alpha, ...results }, null, 2),
    );
    if (errors.length) throw Error(errors.join("\n"));
    console.log(
      JSON.stringify({
        errors,
        configurations: results.configurations,
        samples: results.samples,
        usedExpressions: results.usedExpressions.length,
        alpha,
      }),
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
