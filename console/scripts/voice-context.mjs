import fs from 'node:fs';
import path from 'node:path';
import { readNarration, requireThat, safeFile } from './agent-store.mjs';
import { candidateNarration, digest, editsVideoNarration, nextVoiceVersion } from './task-artifacts.mjs';

// Read only frozen, explicitly submitted files. A stale workspace draft cannot
// modify the narration used by the renderer or change a previously approved run.
export function readMotionNarration(task, directory, workspace, submitted) {
  const original = readNarration(task, directory);
  if (!editsVideoNarration(task)) return original;
  requireThat(original, '缺少本轮绑定的口播稿');
  const drafts = submitted.filter(name => path.basename(name) === 'narration.md')
    .map(name => ({path:name, bytes:fs.readFileSync(safeFile(workspace, name))}));
  const revision = candidateNarration(task, drafts);
  const full = revision ? {
    bytes:drafts[0].bytes, artifact:{...nextVoiceVersion(task, 'narration'), sha256:revision.sha256},
  } : original;
  if (task.stage !== 6) return full;
  const excerpt = `motion/${task.run_id}/excerpt.md`;
  requireThat(submitted.includes(excerpt), '有声关键镜头须提交三段原文 ' + excerpt);
  const bytes = fs.readFileSync(safeFile(workspace, excerpt));
  const compact = text => text.replace(/\s+/g, '');
  const source = compact(full.bytes.toString('utf8'));
  const parts = bytes.toString('utf8').trim().split(/\r?\n\s*\r?\n/).map(compact);
  requireThat(parts.length === 3 && parts.every(part => part && source.includes(part)),
    '关键镜头配音稿须从本轮成片口播稿摘取三段原文，用空行分隔');
  return {bytes, artifact:{...nextVoiceVersion(task, 'narration_excerpt'), sha256:digest(bytes)}};
}

// Copy the bound, hash-checked narration into the directory for this run.
export function snapshotVoiceInput(task, taskDirectory, workspace) {
  const script = readNarration(task, taskDirectory);
  if (!script) return null;
  const { candidate, artifact, bytes } = script;
  const directory = path.join(workspace, 'voice-input', task.run_id);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'narration.md'), bytes);
  const context = {
    schema_version: 1, task_id: task.task_id,
    run_id: task.run_id, revision: task.revision,
    confirmed: !!candidate && task.decisions.some(decision =>
      decision.stage === candidate.stage && decision.candidate_id === candidate.candidate_id && decision.sha256 === candidate.sha256),
    ...(candidate && {candidate_id: candidate.candidate_id, candidate_sha256: candidate.sha256}),
    ...(artifact.artifact_id && {artifact_id: artifact.artifact_id, artifact_version: artifact.version}),
    script_file: 'narration.md', source_sha256: artifact.sha256,
  };
  if (editsVideoNarration(task)) {
    context.revision_target = nextVoiceVersion(task, 'narration');
    if (task.stage === 6) context.excerpt_target = nextVoiceVersion(task, 'narration_excerpt');
  }
  fs.writeFileSync(path.join(directory, 'context.json'), JSON.stringify(context, null, 2) + '\n');
  return path.relative(workspace, path.join(directory, 'context.json')).split(path.sep).join('/');
}
