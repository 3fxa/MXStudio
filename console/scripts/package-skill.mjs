#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageSkills } from './codex-runner.mjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = process.argv[2] && path.resolve(process.argv[2]);
if (!output) throw Error('用法：node console/scripts/package-skill.mjs <不存在的输出目录>/xixi-workbench');
if (fs.existsSync(output)) throw Error('目标已存在，请使用新目录，避免覆盖已安装版本。');
const source = path.join(repositoryRoot, '.agents/skills/xixi-workbench');
if (output.startsWith(source + path.sep)) throw Error('不能打包到 Skill 源目录内部');
fs.mkdirSync(path.dirname(output), { recursive:true });
fs.cpSync(source, output, { recursive:true, filter: item => !fs.lstatSync(item).isSymbolicLink() });
const runtime = path.join(output, 'runtime');
// Explicit allowlist: never ship node_modules, qa, .runtime, tasks or credentials.
const workflowSkills = ['xixi-workbench', ...new Set(stageSkills.flat()), 'mx-studio', 'xixi-motion', 'voice-sync'].map(name => `.agents/skills/${name}`);
for (const relative of ['LICENSE','README.md','AGENTS.md','CONTRIBUTING.md','console/public','console/scripts','console/tests','console/package.json','console/package-lock.json','console/README.md','console/THIRD_PARTY.md','vendor','docs/workflow.md','docs/code-conventions.md','docs/agent-workbench-api.md', ...workflowSkills]) {
  const target = path.join(runtime, relative);
  fs.mkdirSync(path.dirname(target), { recursive:true });
  fs.cpSync(path.join(repositoryRoot, relative), target, { recursive:true, filter: item => !fs.lstatSync(item).isSymbolicLink() && !['node_modules','.runtime','.cache','.git'].includes(path.basename(item)) });
}
console.log(`已打包：${output}\n检查：node ${path.join(output,'scripts/start.mjs')} --check\n启动：node ${path.join(output,'scripts/start.mjs')} --open`);
