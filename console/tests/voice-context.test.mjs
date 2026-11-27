import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { digest } from '../scripts/agent-store.mjs';
import { snapshotVoiceInput } from '../scripts/voice-context.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-context-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  fs.mkdirSync(workspace);
  const bytes = Buffer.from('这是已确认的口播。\n');
  const candidate = { candidate_id: randomUUID(), stage: 4, sha256: 'a'.repeat(64),
    artifacts: [{ path: 'narration.md', sha256: digest(bytes) }] };
  const task = { task_id: randomUUID(), run_id: randomUUID(), revision: 2,
    candidates: [candidate], decisions: [{ stage: 4, candidate_id: candidate.candidate_id, sha256: candidate.sha256 }] };
  const directory = path.join(root, 'candidates', candidate.candidate_id);
  fs.mkdirSync(directory, { recursive: true });
  const source = path.join(directory, digest(bytes));
  fs.writeFileSync(source, bytes);
  return { root, workspace, task, source, bytes };
}

test('voice input comes from the approved immutable script, not the newer draft', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.workspace, 'narration.md'), '未确认的草稿');
  const relative = snapshotVoiceInput(f.task, f.root, f.workspace);
  const context = JSON.parse(fs.readFileSync(path.join(f.workspace, relative)));
  assert.equal(context.source_sha256, digest(f.bytes));
  assert.deepEqual(fs.readFileSync(path.join(f.workspace, path.dirname(relative), context.script_file)), f.bytes);
  assert.equal(context.candidate_id, f.task.candidates[0].candidate_id);
});

test('voice snapshot rejects changed bytes and stale approvals', t => {
  const f = fixture(t);
  fs.writeFileSync(f.source, '改过的内容');
  assert.throws(() => snapshotVoiceInput(f.task, f.root, f.workspace), /发生变化/);
  fs.writeFileSync(f.source, f.bytes);
  f.task.decisions[0].sha256 = 'b'.repeat(64);
  assert.throws(() => snapshotVoiceInput(f.task, f.root, f.workspace), /版本不符/);
});

test('tasks without approved narration do not gain a fabricated voice input', t => {
  const f = fixture(t);
  f.task.decisions = [];
  assert.equal(snapshotVoiceInput(f.task, f.root, f.workspace), null);
  assert.equal(fs.existsSync(path.join(f.workspace, 'voice-input')), false);
});
