import fs from 'node:fs';
import path from 'node:path';
import { requireThat } from './agent-store.mjs';

const keys = ['model', 'effort', 'fast'];

export function agentModelSettings(root, runner) {
  const file = path.join(root, `model-settings-${runner.id === 'acp' ? 'acp' : 'hermes'}.json`);
  let selection = {};
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    selection = Object.fromEntries(keys.filter(key => typeof saved[key] === 'string').map(key => [key, saved[key]]));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let busy, cached;
  return {
    selection: () => selection,
    async get(change) {
      if (change) {
        const [key] = Object.keys(change);
        requireThat(Object.keys(change).length === 1 && keys.includes(key) && typeof change[key] === 'string'
          && change[key].length > 0 && change[key].length <= 240, '请选择有效的模型设置');
      }
      if (!runner.modelSettings) return change ? requireThat(false, '当前 Agent 不支持在工作台更改模型设置', 409) : {};
      if (!change) {
        if (busy) return busy.catch(() => cached || {});
        if (cached) return cached;
      }
      requireThat(!busy, '正在更新模型设置，请稍后重试', 409);
      busy = (async () => {
        const { controls, selected } = await runner.modelSettings(selection, change);
        if (change) {
          const temp = file + '.tmp';
          fs.writeFileSync(temp, JSON.stringify(selected), {mode:0o600});
          fs.renameSync(temp, file);
          selection = selected;
        }
        cached = controls;
        return controls;
      })();
      try { return await busy; }
      finally { busy = null; }
    },
  };
}
