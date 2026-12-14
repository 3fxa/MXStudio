import fs from 'node:fs';
import path from 'node:path';
import { readNarration } from './agent-store.mjs';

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
      decision.stage === 4 && decision.candidate_id === candidate.candidate_id && decision.sha256 === candidate.sha256),
    ...(candidate && {candidate_id: candidate.candidate_id, candidate_sha256: candidate.sha256}),
    ...(artifact.artifact_id && {artifact_id: artifact.artifact_id, artifact_version: artifact.version}),
    script_file: 'narration.md', source_sha256: artifact.sha256,
  };
  fs.writeFileSync(path.join(directory, 'context.json'), JSON.stringify(context, null, 2) + '\n');
  return path.relative(workspace, path.join(directory, 'context.json')).split(path.sep).join('/');
}
