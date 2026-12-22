// Render the MX Studio READY / DUR / render(t) contract in an isolated Chromium page.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { chromium } from 'playwright';
import { playbackRates, safeFile } from './agent-store.mjs';
import { motionRuntimeUpgrade } from './motion-project.mjs';

const origin = 'http://mxstudio.invalid';
const mime = {
  '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.json':'application/json',
  '.css':'text/css', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif',
  '.webp':'image/webp', '.svg':'image/svg+xml', '.woff':'font/woff', '.woff2':'font/woff2',
  '.ttf':'font/ttf', '.wav':'audio/wav',
};

export async function openRenderBrowser() {
  const options = process.env.CHROME_PATH ? [{executablePath:process.env.CHROME_PATH}] : [{}, {channel:'chrome'}, {channel:'msedge'}];
  let lastError;
  for (const option of options) {
    try { return await chromium.launch({headless:true, ...option}); } catch (error) { lastError = error; }
  }
  throw Error('无法启动 Chromium。请安装 Playwright Chromium 或配置 CHROME_PATH。', {cause:lastError});
}

export class SceneRenderer {
  async close() { await this.browser?.close(); }

  async withProject(folder, config, render) {
    const [width, height] = String(config.size).split('x').map(Number);
    if (![width,height].every(n => Number.isInteger(n) && n > 0 && n <= 4096 && n % 2 === 0) ||
        !Number.isInteger(config.fps) || config.fps < 1 || config.fps > 120)
      throw Error('工程画幅或帧率无效');
    this.browser ||= await openRenderBrowser();
    const upgrade = motionRuntimeUpgrade(folder);
    const context = await this.browser.newContext({viewport:{width,height}, deviceScaleFactor:1, serviceWorkers:'block'});
    try {
      // The render origin is virtual. Authored assets cannot reach other origins or local services.
      await context.routeWebSocket('**/*', socket => socket.close());
      await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
        let file;
        try {
          const name = decodeURIComponent(url.pathname.slice(1));
          file = upgrade?.get(name) ?? safeFile(folder, name);
        }
        catch { return route.fulfill({status:404, body:''}); }
        return route.fulfill({path:file, contentType:mime[path.extname(file)] || 'application/octet-stream',
          headers:{'Access-Control-Allow-Origin':'*'}});
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin + '/index.html?render=1&w=' + width + '&h=' + height);
      await page.waitForFunction(() => window.MOTION_ERROR || (typeof window.render === 'function' && window.READY !== false), null, {timeout:65000});
      const scene = await page.evaluate(async () => {
        await document.fonts.ready;
        return {error:window.MOTION_ERROR, duration:window.DUR};
      });
      if (scene.error) throw Error(scene.error);
      const duration = Number(config.duration ?? scene.duration);
      if (!Number.isFinite(duration) || duration <= 0 || duration > 1200 || !Number.isFinite(scene.duration) || Math.abs(duration - scene.duration) > 1 / config.fps) throw Error('工程时长无效');
      const frame = async seconds => {
        await page.evaluate(t => window.render(t), seconds);
        if (errors.length) throw Error(errors[0]);
        return page.screenshot({type:'png', timeout:15000});
      };
      return await render(frame, duration, page);
    } finally { await context.close(); }
  }

  async validate(folder, config, {checkCaptions = false} = {}) {
    const samples = await this.withProject(folder, config, async (frame, duration, page) => {
      if (checkCaptions) await page.evaluate(() => window.verifyCaptions());
      const samples = [];
      for (const fraction of [0.11, 0.37, 0.5, 0.73, 0.93, Math.max(0, 1 - 1 / (config.fps * duration))]) {
        const t = duration * fraction;
        samples.push({t, image:await frame(t)});
      }
      return samples;
    });
    await this.withProject(folder, config, async (frame, duration, page) => {
      for (const sample of samples.toReversed()) {
        const image = await frame(sample.t);
        if (sample.image.equals(image)) continue;
        // Allow subpixel differences on GPU-antialiased edges across Chromium pages.
        const different = await page.evaluate(async encodings => {
          const png = await Promise.all(encodings.map(async text => {
            const img = new Image();
            img.src = 'data:image/png;base64,' + text;
            await img.decode();
            return img;
          }));
          const surface = new OffscreenCanvas(png[0].width, png[0].height);
          const ctx = surface.getContext('2d', {willReadFrequently:true});
          const [first, second] = png.map(img => {
            ctx.drawImage(img, 0, 0);
            return ctx.getImageData(0, 0, surface.width, surface.height).data;
          });
          let changed = 0;
          for (let i = 0; i < first.length; i += 4) {
            if ([0,1,2].some(k => Math.abs(first[i+k] - second[i+k]) > 24)) changed++;
          }
          return changed > surface.width * surface.height * 0.0005;
        }, [sample.image.toString('base64'), image.toString('base64')]);
        if (different) throw Error('镜头在同一时刻重复渲染时画面不同，请检查时间轴');
      }
    });
    // Reuse these verified frames for review without starting a second renderer.
    return samples;
  }

  poster(folder, config, time, output) {
    return this.withProject(folder, config, async frame => fs.promises.writeFile(output, await frame(time)));
  }

  video(folder, config, output, audio, playbackRate = 1, onProgress) {
    if (!playbackRates.includes(playbackRate)) throw Error('视频导出倍速无效');
    return this.withProject(folder, config, async (frame, duration) => {
      const frameCount = Math.ceil(duration * config.fps / playbackRate - 1e-7);
      async function* frames() {
        const interval = Math.ceil(frameCount / 20);
        for (let i = 0; i < frameCount; i++) {
          yield await frame(i * playbackRate / config.fps);
          if ((i + 1) % interval === 0 && i + 1 < frameCount)
            onProgress?.(Math.floor(100 * (i + 1) / frameCount));
        }
      }
      const temp = path.join(path.dirname(output), randomUUID() + '.mp4');
      const args = ['-v','error','-nostdin','-f','image2pipe','-c:v','png','-framerate',String(config.fps),'-i','pipe:0'];
      if (audio) {
        const filter = playbackRate === 1 ? 'apad' : 'atempo=' + playbackRate + ',apad';
        args.push('-protocol_whitelist','file,pipe','-f','wav','-i',audio,'-map','0:v','-map','1:a','-af',filter,'-c:a','aac','-b:a','256k');
      }
      args.push('-c:v','libx264','-pix_fmt','yuv420p','-crf','18','-t',String(frameCount/config.fps),'-movflags','+faststart',temp);
      const ffmpeg = spawn('ffmpeg', args, {stdio:['pipe','ignore','pipe'], windowsHide:true});
      let detail = '';
      ffmpeg.stderr.on('data', bytes => { detail = (detail + bytes).slice(-1800); });
      const closed = new Promise((resolve, reject) => {
        ffmpeg.once('error', reject);
        ffmpeg.once('close', code => code === 0 ? resolve() : reject(Error('FFmpeg 导出失败：' + detail)));
      });
      try {
        await Promise.all([closed, pipeline(Readable.from(frames()), ffmpeg.stdin)]);
        await fs.promises.rename(temp, output);
      } finally {
        if (ffmpeg.exitCode === null) ffmpeg.kill();
        await closed.catch(() => {});
        await fs.promises.rm(temp, {force:true});
      }
    });
  }
}
