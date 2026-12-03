import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

export const skill = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const packaged = fs.existsSync(path.join(skill, 'runtime/console/scripts/serve-workbench.mjs'));
export const root = packaged ? path.join(skill, 'runtime') : path.resolve(skill, '../../..');
export const consoleRoot = path.join(root, 'console');
export const server = path.join(consoleRoot, 'scripts/serve-workbench.mjs');

export function requireRuntime() {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('请安装 Node.js 22 或更高版本（含 npm）。');
  if (!fs.existsSync(server)) throw Error('缺少工作台运行时。请解压完整 mxstudio 包，或从完整仓库运行。');
}

function probe(command, args) {
  return spawnSync(command, args, { cwd: consoleRoot, encoding: 'utf8', timeout: 30000, windowsHide: true });
}

export function dependenciesInstalled() {
  const lock = JSON.parse(fs.readFileSync(path.join(consoleRoot, 'package-lock.json'), 'utf8'));
  const { dependencies, devDependencies } = lock.packages[''];
  return Object.keys({ ...dependencies, ...devDependencies }).every(name => {
    const file = path.join(consoleRoot, 'node_modules', name, 'package.json');
    return fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).version === lock.packages['node_modules/' + name].version;
  });
}

function browserProbe() {
  // Use Motion's actual browser selection (including CHROME_PATH and system Chrome).
  // Its CLI helpers may exit the process on failure, so run them in a child.
  const script = `import { loadChromium, launch } from ${JSON.stringify(pathToFileURL(path.join(root,'vendor/skills/motion-showreel/scripts/lib/browser.mjs')).href)};
    const browser = await launch(await loadChromium(process.cwd()));
    try {
      const page = await browser.newPage();
      await page.setContent('<canvas width="32" height="32"></canvas>');
      await page.screenshot();
    } finally { await browser.close(); }`;
  return probe(process.execPath, ['--input-type=module', '-e', script]).status === 0;
}

function run(command,args) {
  const result = spawnSync(command,args,{cwd:consoleRoot,stdio:'inherit',windowsHide:true});
  if (result.status !== 0) throw Error(`准备依赖失败 (${command} ${args.join(' ')})。请检查工具是否在 PATH 中、网络是否可用，修复后可重新运行 --setup。`);
}

export function prepare() {
  if (!dependenciesInstalled()) {
    const npmArgs = ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
    if (process.platform === 'win32') {
      // npm.cmd needs cmd.exe. Only these fixed flags go through the shell.
      run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm.cmd ' + npmArgs.join(' ')]);
    } else {
      run('npm', npmArgs);
    }
  }
  if (!browserProbe()) {
    run(process.execPath, [path.join(consoleRoot,'node_modules/playwright/cli.js'), 'install','chromium']);
    if (!browserProbe()) throw Error('Chromium 尚不能渲染。Linux/WSL2 可在 runtime/console 运行 npx playwright install-deps chromium 后重试；如配置了 CHROME_PATH，请核实其可执行文件。');
  }
}

export async function checkEnvironment() {
  const { hermesInvocation } = await import(pathToFileURL(path.join(consoleRoot,'scripts/hermes-launch.mjs')));
  const { workbenchProfiles } = await import(pathToFileURL(path.join(consoleRoot,'scripts/runtime-paths.mjs')));
  const { primary, profiles } = workbenchProfiles();
  const { provider, data, config } = profiles.find(profile => profile.executor === primary);
  let version = {};
  if (provider === 'hermes') {
    const { command, args } = hermesInvocation();
    version = probe(command, [...args, '--version']);
  }
  const available = version.status === 0;
  const js = dependenciesInstalled();
  const checks = {
    ...(provider === 'hermes' ? {hermes:available} : {acp:false}),
    ffmpeg_h264: /\blibx264\b/.test(probe('ffmpeg',['-hide_banner','-encoders']).stdout || ''),
    ffprobe: probe('ffprobe',['-version']).status === 0,
    npm_dependencies: js,
    headless_browser: js && browserProbe(),
  };
  let agent;
  if (provider === 'acp' && js) {
    try {
      const { AcpRunner, acpConfig } = await import(pathToFileURL(path.join(consoleRoot, 'scripts/acp-runner.mjs')));
      agent = await new AcpRunner({repositoryRoot:root,config:acpConfig(config)}).availability();
      checks.acp = agent.available;
    } catch (error) { agent = {id:'acp', available:false, error:error.message}; }
  }
  return {schema_version:1,provider,agent,ready:Object.values(checks).every(Boolean),node:process.version,runtime:root,data_dir:data,hermes_available:available,hermes_version:available?version.stdout.trim():null,checks,optional:{yt_dlp:probe('yt-dlp',['--version']).status===0}};
}
