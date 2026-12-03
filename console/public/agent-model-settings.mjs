export function bindModelSettings(request) {
  const byId = id => document.getElementById(id);
  const panel = byId('agent-settings');
  const model = byId('agent-model'), effort = byId('agent-effort'), fast = byId('agent-fast');
  const modelName = byId('agent-model-name'), effortLabel = byId('agent-effort-label'), fastIndicator = byId('agent-fast-indicator');
  const status = byId('agent-settings-status');
  const route = '/api/agent/model-settings';
  let settings, updating = false;

  function fill(select, control) {
    select.parentElement.hidden = !control;
    if (!control) return;
    select.replaceChildren(...control.options.map(({value, name}) => new Option(name, value)));
    select.value = control.value;
  }

  function render() {
    fill(model, settings?.model);
    fill(effort, settings?.effort);
    const modelChoice = settings?.model?.options.find(option => option.value === settings.model.value);
    const effortChoice = settings?.effort?.options.find(option => option.value === settings.effort.value);
    const fastEnabled = settings?.fast?.value === 'on';
    modelName.textContent = modelChoice?.name || '';
    modelName.title = modelChoice?.value || '';
    modelName.hidden = !modelChoice;
    effortLabel.textContent = effortChoice?.value === 'medium' ? 'MED' : effortChoice?.name || '';
    effortLabel.hidden = !effortChoice;
    fast.hidden = !settings?.fast;
    fast.setAttribute('aria-pressed', String(fastEnabled));
    fastIndicator.hidden = !fastEnabled;
    const summary = [modelName, effortLabel, fastIndicator].filter(item => !item.hidden).map(item => item.id);
    byId('agent-settings-trigger').setAttribute('aria-describedby', summary.join(' '));
  }

  function message(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  async function update(change) {
    if (updating) return;
    updating = true;
    [model, effort, fast].forEach(control => { control.disabled = true; });
    panel.setAttribute('aria-busy', 'true');
    message(change ? '' : '正在读取模型设置…');
    try {
      ({settings} = await request(route, change));
      message(Object.keys(settings).length ? '' : '此执行器的模型由其自身配置管理。');
    } catch (error) {
      message(change ? error.message : '无法读取模型设置。关闭菜单后重新打开可重试。');
    } finally {
      render();
      [model, effort, fast].forEach(control => { control.disabled = false; });
      panel.removeAttribute('aria-busy');
      updating = false;
    }
  }

  model.addEventListener('change', () => update({model:model.value}));
  effort.addEventListener('change', () => update({effort:effort.value}));
  fast.addEventListener('click', () => update({fast:settings.fast.value === 'on' ? 'off' : 'on'}));
  panel.addEventListener('toggle', event => {
    const open = event.newState === 'open';
    byId('agent-settings-trigger').setAttribute('aria-expanded', String(open));
    if (open && !settings) void update();
  });
  return { load: () => update() };
}
