import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function workbench() {
  const element = { addEventListener() {}, classList: { add() {}, remove() {} } };
  const context = vm.createContext({
    console, URLSearchParams, crypto: { randomUUID: () => 'test-task' },
    setTimeout, clearTimeout, setInterval, clearInterval,
    localStorage: { getItem: () => null, setItem() {} },
    document: { querySelector: () => element, documentElement: { style: { setProperty() {} } }, addEventListener() {} },
    window: { addEventListener() {}, scrollTo() {} },
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/motion/scene/core.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'public/app.js'), 'utf8'), context);
  vm.runInContext(`state.completed=[1,2,3,4,5,6,7,8,9];state.rendered=true;state.motionExport={file:'candidate.mp4'};state.published=true;state.publishedUrl='https://example.com/work';`, context);
  return context;
}

test('publication copy edits invalidate publication while preserving reviewed video', () => {
  const context = workbench();
  const previous = vm.runInContext('state.inputVersion', context);
  vm.runInContext('invalidate(8)', context);
  assert.equal(vm.runInContext('state.rendered', context), true);
  assert.equal(vm.runInContext('state.inputVersion', context), previous);
  assert.equal(vm.runInContext('state.motionExport.file', context), 'candidate.mp4');
  assert.equal(vm.runInContext('state.completed.includes(7)', context), true);
  assert.equal(vm.runInContext('state.completed.includes(8)', context), false);
  assert.equal(vm.runInContext('state.published', context), false);
  assert.equal(vm.runInContext('state.publishedUrl', context), '');
});

test('changed narration invalidates downstream results and exported JSON carries input identity', () => {
  const context = workbench();
  vm.runInContext('invalidate(4)', context);
  assert.equal(vm.runInContext('state.rendered', context), false);
  assert.equal(vm.runInContext('state.motionExport', context), null);
  assert.equal(vm.runInContext('state.completed.includes(4)', context), false);
  const record = JSON.parse(vm.runInContext('JSON.stringify(toRecord({schemaVersion:1,...state}))', context));
  assert.equal(record.schema_version, 1);
  assert.equal(record.task_id, 'test-task');
  assert.equal(record.input_version, 2);
  assert.equal(record.preview_format, 'portrait');
  assert.deepEqual(record.publish_platforms, ['xhs']);
  assert.equal(Object.hasOwn(record, 'taskId'), false);
});
