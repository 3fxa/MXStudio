#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { root, requireRuntime } from './environment.mjs';

requireRuntime();
const args = process.argv.slice(2).filter(arg => arg !== '--host');
let parent = path.join(os.homedir(), '.agents', 'skills');
if (args.length) {
  if (args.length !== 2 || args[0] !== '--skills-dir' || !args[1]) throw Error('用法：node scripts/install.mjs [--skills-dir <技能父目录>]');
  parent = path.resolve(args[1]);
}
// Resolve existing symlinked ancestors, including when the final directories do not yet exist.
function prospectivePath(directory) {
  if (fs.existsSync(directory)) return fs.realpathSync(directory);
  const ancestor = path.dirname(directory);
  if (ancestor === directory) throw Error('无法访问安装路径：' + directory);
  return path.join(prospectivePath(ancestor), path.basename(directory));
}
parent = prospectivePath(parent);
const target = path.join(parent, 'mxstudio');
const relative = path.relative(fs.realpathSync(root), target);
if (relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
  throw Error('安装目录不能位于源工作台内，请指定另一个技能目录。');
}
if (fs.existsSync(target)) throw Error('已存在安装：'+target+'。升级时先停止旧服务，将原 Skill 目录备份至 skills 以外的位置，再执行安装。');
fs.mkdirSync(parent, {recursive:true});
const work = fs.mkdtempSync(path.join(parent,'.mxstudio-install-'));
try {
  const stage = path.join(work,'mxstudio');
  const build = spawnSync(process.execPath,[path.join(root,'console/scripts/package-skill.mjs'),stage],{stdio:'inherit',windowsHide:true});
  if (build.status !== 0) throw Error('打包工作台失败。');
  const setup = spawnSync(process.execPath,[path.join(stage,'scripts/start.mjs'),'--setup'],{stdio:'inherit',windowsHide:true});
  if (setup.status !== 0) throw Error('安装检查未通过。根据上方提示补齐所需环境后重新运行安装命令。');
  fs.renameSync(stage,target);
  console.log(`安装完成：${target}\n执行 node "${path.join(target,'scripts/start.mjs')}" --background --open`);
} finally {
  fs.rmSync(work,{recursive:true,force:true});
}
