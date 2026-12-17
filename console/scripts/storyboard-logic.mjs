import { requireThat as check } from './agent-store.mjs';

// relation describes the teaching point before the author picks a diagram.
// The optional declaration never overrides evidence in the approved script.
const kinds = {
  process:'flow', alternatives:'choice', contrast:'compare', exchange:'exchange',
  append:'sequence', parts:'split', causal_mask:'mask', weighted_sum:'weighted',
};
const clean = s => s.normalize('NFKC').replace(/[“”‘’「」『』"\s]/gu, '');

// Only use a connective between these two labels. A choice earlier in a
// sentence need not concern the process illustrated later in the same shot.
function evidence(text, a, b) {
  let alternatives = false, ordered = false;
  for (let i = text.indexOf(a); i !== -1; i = text.indexOf(a, i + a.length)) {
    const before = text.slice(Math.max(0, i - 8), i);
    const after = text.slice(i + a.length, i + a.length + 14 + b.length);
    const j = after.indexOf(b);
    if (j < 0) continue;
    const gap = after.slice(0, j);
    const tail = after.slice(j + b.length);
    if (/^,?(?:或者?|还是|要么|也(?:有)?可能|也可以)(?:会)?(?:猜|选|去|选择|猜到|是|用|得到)?$/u.test(gap)
      || (/^(?:和|与|、|,)$/.test(gap) && /^(?:二选一|都(?:可以|可能|是候选|是选项))/.test(tail))) {
      alternatives = true;
    }
    if (/先(?:去|做|看|用|执行|处理|选择)?$/.test(before)
      && /^,?(?:再|然后|接着|最后)(?:去|做|看|用|执行|处理|选择)?$/.test(gap)) ordered = true;
  }
  return {alternatives, ordered};
}

export function checkLogic({kind, items, focus, add = 1}, relation, narration, label) {
  if (relation !== undefined) {
    check(typeof relation === 'string' && Object.hasOwn(kinds, relation),
      label + 'relation 可选 ' + Object.keys(kinds).join('、'));
    check(kinds[relation] === kind, label + 'relation 为 ' + relation + '，请使用 ' + kinds[relation] +
      ' 或用 custom 自编这一镜');
  }
  const names = items.map(clean);
  if (kind === 'choice') check(names[1] && names[2] && names[1] !== names[2],
    label + 'choice 要给出两个不同的选项，items 顺序为题干、选项甲、选项乙');
  if (kind === 'compare') check(names[0] !== names[2],
    label + 'compare 的两个条件相同，请说明条件差异或用 choice 展示同一条件的两个选项');
  if (!['flow','choice','sequence'].includes(kind)) return;

  const text = clean(narration);
  if (kind === 'sequence') {
    const inserted = names.slice(-add);
    const instruction = inserted.find(name => /^(?:继续|再次|开始|模型)(?:预测|生成|追加)(?:下一个|下一块|下一个词)?$/u.test(name));
    check(!instruction || text.includes(names.join('')), label + 'sequence 会把“' + instruction +
      '”拼入原句。请只保留实际词块，把动作说明移至 note');
  }
  if (kind === 'flow') {
    // Explicitly adding the selected token calls for a growing prefix. Keep
    // general explanations of prediction and other kinds of append operations
    // eligible for process diagrams.
    const append = text.split(/[。!,;]/u).some(clause =>
      /^(?:它|模型|我们)?(?:就|会|再|接着|然后)?[把将]/u.test(clause) &&
      /(?:词块|文字块|词元|token)(?:接在|接到|追加到|放到)(?:原句|原文|原来的?句子|已有的?上文)的?(?:后面|末尾|后)$/iu.test(clause));
    check(!append, label + '口播在把词块接回原句，请用 sequence 保留原句各块，末尾放选中的词块，add 填 1。下一轮继续沿用这些块');
  }
  if (kind === 'choice' && focus) {
    // Count only a direct statement about an exact option. Questions,
    // negations and uncertain predictions leave the emphasis to the author.
    const selected = new Set();
    for (const clause of text.split(/[。!,;]/u)) {
      const result = /^(?:这次|这一轮|最终|最后)?(?:模型|它|我|我们)?(?:选中了|选择了|答案是)(.+)$/u.exec(clause);
      if (result && names.slice(1).includes(result[1])) selected.add(result[1]);
    }
    check(selected.size !== 1 || selected.has(names[focus - 1]),
      label + 'choice 的 focus 与口播选中的“' + [...selected][0] + '”不符，请核对选项编号');
  }
  const pairs = kind === 'choice' ? [[1,2]] : names.slice(1).map((_,i) => [i,i+1]);
  if (kind === 'flow') pairs.push([0,2]);
  for (const [i,j] of pairs) {
    const a = names[i], b = names[j];
    if (!a || !b || a === b) continue;
    const forward = evidence(text, a, b), reverse = evidence(text, b, a);
    // Leave ambiguous passages to the author, including first presenting
    // options and later visiting both places in sequence.
    const options = forward.alternatives || reverse.alternatives;
    const steps = forward.ordered || reverse.ordered;
    if (options === steps) continue;
    const pair = '“' + items[i] + '”和“' + items[j] + '”';
    if (options) {
      check(kind === 'choice', label + '口播中' + pair + '是并列候选，不能用 ' + kind +
        ' 串联。请用 choice，items 填题干、选项甲、选项乙');
    } else {
      check(kind !== 'choice', label + '口播中' + pair + '有先后顺序，请用 flow 展示过程');
      check(kind !== 'flow' || forward.ordered, label + 'flow 顺序与口播相反，请先画“' +
        items[j] + '”，再画“' + items[i] + '”');
    }
  }
}
