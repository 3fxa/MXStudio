// A model can preface its result with a sentence. Keep a single, complete JSON
// object and let the caller validate the stage schema and any required files.
export function parseModelObject(output) {
  if (typeof output !== 'string') throw Error('模型结果不是文本');
  const text = output.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  try {
    return JSON.parse(text);
  } catch {
    const lines = text.split(/\r?\n/);
    const start = lines.findIndex(line => /^\s*\{/.test(line));
    const end = lines.findLastIndex(line => /\}\s*$/.test(line));
    if (start === -1 || end < start) throw Error('模型未返回 JSON 对象');
    return JSON.parse(lines.slice(start, end + 1).join('\n'));
  }
}
