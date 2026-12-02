import fs from 'node:fs';
import path from 'node:path';
import { readApprovedNarration } from './agent-store.mjs';

// Snapshot only the script already approved in the workbench, never the mutable draft.
export function snapshotVoiceInput(task, taskDirectory, workspace) {
  const script = readApprovedNarration(task, taskDirectory);
  if (!script) return null;
  const { candidate, artifact, bytes } = script;
  const directory = path.join(workspace, 'voice-input', task.run_id);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'narration.md'), bytes);
  const context = {
    schema_version: 1, confirmed: true, task_id: task.task_id,
    run_id: task.run_id, revision: task.revision,
    candidate_id: candidate.candidate_id, candidate_sha256: candidate.sha256,
    script_file: 'narration.md', source_sha256: artifact.sha256,
  };
  fs.writeFileSync(path.join(directory, 'context.json'), JSON.stringify(context, null, 2) + '\n');
  return path.relative(workspace, path.join(directory, 'context.json')).split(path.sep).join('/');
}
