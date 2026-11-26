import fs from 'node:fs';
import path from 'node:path';
import { safeFile, digest } from './agent-store.mjs';

// Snapshot only the script already approved in the workbench, never the mutable draft.
export function snapshotVoiceInput(task, taskDirectory, workspace) {
  const decision = task.decisions.find(item => item.stage === 4);
  if (!decision) return null;
  const candidate = task.candidates.find(item => item.candidate_id === decision.candidate_id);
  if (!candidate || candidate.stage !== 4 || candidate.sha256 !== decision.sha256) {
    throw Error('配音输入与已确认的口播版本不符');
  }
  const artifact = candidate.artifacts.find(item => item.path === 'narration.md');
  if (!artifact || !/^[a-f0-9]{64}$/.test(artifact.sha256)) throw Error('缺少已确认的 narration.md');
  const source = safeFile(taskDirectory, `candidates/${candidate.candidate_id}/${artifact.sha256}`);
  const bytes = fs.readFileSync(source);
  if (digest(bytes) !== artifact.sha256) throw Error('已确认口播快照内容发生变化');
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
