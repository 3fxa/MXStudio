export function recoverPlanFeedback(storage, now = new Date()) {
  const history = [];
  for (const key of ['xixi-console-v1', 'xixi-console-completed-example-v1']) {
    let saved;
    try { saved = JSON.parse(storage.getItem(key)); } catch { continue; }
    if ((saved?.schema_version ?? saved?.schemaVersion) !== 1 || !Array.isArray(saved.feedbacks)) continue;
    for (const entry of saved.feedbacks) {
      const prefix = '研究计划意见：';
      if (typeof entry?.text !== 'string' || !entry.text.startsWith(prefix)) continue;
      const message = entry.text.slice(prefix.length);
      if (!message.trim() || message.length > 10000 || typeof entry.at !== 'string' || entry.at.length > 64) continue;
      history.push({ message, at:entry.at });
    }
  }
  const timeOf = value => {
    const parsed = /^(\d{1,2})[\/.-](\d{1,2})\s+(\d{1,2}):(\d{2})$/.exec(value);
    if (!parsed) return 0;
    const time = new Date(now.getFullYear(), Number(parsed[1]) - 1, Number(parsed[2]), Number(parsed[3]), Number(parsed[4]));
    if (time.getTime() > now.getTime() + 86400000) time.setFullYear(time.getFullYear() - 1);
    return time.getTime();
  };
  history.sort((a, b) => timeOf(b.at) - timeOf(a.at));
  return history.filter((entry, index) => history.findIndex(item => item.message === entry.message) === index);
}
