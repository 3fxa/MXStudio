#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { root, skill, packaged, requireRuntime } from './environment.mjs';

requireRuntime();
const args = process.argv.slice(2);
let parent = path.join(process.env.HERMES_HOME || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA, 'hermes') : path.join(os.homedir(), '.hermes')), 'skills');
if (args.length) {
  if (args.length !== 2 || args[0] !== '--skills-dir' || !args[1]) throw Error('用法：node scripts/install.mjs [--skills-dir <skills 父目录>]');
  parent = path.resolve(args[1]);
}
const target = path.join(parent, 'mxstudio');
if (fs.existsSync(target)) throw Error('已存在安装：'+target+'。升级时先停止旧服务，将原 Skill 目录备份至 skills 以外的位置，再执行安装。');
fs.mkdirSync(parent, {recursive:true});
const work = fs.mkdtempSync(path.join(parent,'.mxstudio-install-'));
try {
  const stage = path.join(work,'mxstudio');
  if (packaged) {
    if (path.resolve(work).startsWith(skill+path.sep)) throw Error('安装目标不能在源 Skill 内部。');
    fs.cpSync(skill,stage,{recursive:true,filter:entry=>!fs.lstatSync(entry).isSymbolicLink() && !['.runtime','node_modules','.DS_Store','.git'].includes(path.basename(entry))});
  } else {
    const build = spawnSync(process.execPath,[path.join(root,'console/scripts/package-skill.mjs'),stage],{stdio:'inherit',windowsHide:true});
    if (build.status !== 0) throw Error('打包工作台失败。');
  }
  const setup = spawnSync(process.execPath,[path.join(stage,'scripts/start.mjs'),'--setup'],{stdio:'inherit',windowsHide:true});
  if (setup.status !== 0) throw Error('安装检查未通过。根据上方提示补齐所需环境后重新运行安装命令。');
  fs.renameSync(stage,target);
  console.log(`安装完成：${target}\n执行 node "${path.join(target,'scripts/start.mjs')}" --open`);
} finally {
  fs.rmSync(work,{recursive:true,force:true});
}
