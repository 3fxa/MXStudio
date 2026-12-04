import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentModelSettings } from '../scripts/agent-model-settings.mjs';

test('each local Hermes installation remembers its last model choice', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mxstudio-model-settings-'));
  t.after(() => fs.rmSync(directory, {recursive:true, force:true}));
  function runner(defaultModel) {
    return {
      id:'hermes',
      async modelSettings(saved, change) {
        const model = change?.model || saved.model || defaultModel;
        return {controls:{model:{value:model, options:['model-a', 'model-b'].map(value => ({value, name:value}))}},
          selected:change ? {...saved, ...change} : saved};
      },
    };
  }
  const firstRoot = path.join(directory, 'first');
  const secondRoot = path.join(directory, 'second');
  fs.mkdirSync(firstRoot);
  fs.mkdirSync(secondRoot);
  const first = agentModelSettings(firstRoot, runner('model-a'));
  const second = agentModelSettings(secondRoot, runner('model-b'));
  assert.equal((await first.get()).model.value, 'model-a');
  assert.equal((await second.get()).model.value, 'model-b');
  await first.get({model:'model-b'});
  const restored = agentModelSettings(firstRoot, runner('model-a'));
  assert.equal(restored.selection().model, 'model-b');
  assert.equal((await restored.get()).model.value, 'model-b');
  assert.equal((await second.get()).model.value, 'model-b');
});
