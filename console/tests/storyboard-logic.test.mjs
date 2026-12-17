import assert from 'node:assert/strict';
import test from 'node:test';
import { narrationCues } from '../scripts/storyboard-cues.mjs';
import { compileShots, resolveBoard } from '../scripts/storyboard.mjs';

const question = '“放学后我想去……”你会怎么接？\n\n你可能猜操场，也可能猜图书馆。';
const choice = {kind:'choice', items:['放学后我想去','操场','图书馆']};
function compile(shot, text = question) {
  const cues = narrationCues(text);
  return compileShots({shots:[{...shot, through:cues.length}]}, cues, {full:true}).shots[0];
}

test('a spoken pair of alternatives cannot become a chain or a concatenated answer', () => {
  const flow = {...choice, kind:'flow'};
  assert.throws(() => compile(flow), /第 1 镜.*操场.*图书馆.*并列候选.*choice/);
  assert.throws(() => compile({...flow, items:['操场','选择','图书馆']}), /并列候选/);
  assert.throws(() => compile({...flow, relation:'process'}, '去图书馆，还是去操场？'), /并列候选/);
  assert.throws(() => compile({kind:'sequence', items:['去','操场','图书馆']}, '操场和图书馆二选一。'), /并列候选/);
  assert.throws(() => compile({kind:'flow', items:['语言','C++','C#']}, '可以用“C++”或者用“C#”。'), /并列候选/);
  const shot = compile(choice);
  assert.equal(shot.name, choice.items[0]);
  assert.equal(shot.visual.focus, undefined);
  for (const focus of [2, 3]) assert.equal(compile({...choice, focus}).visual.focus, focus);
  for (const focus of [0, 1, '2', 2.5, 4]) assert.throws(() => compile({...choice, focus}), /choice.*focus/);
  assert.throws(() => compile({...choice, items:['想去','操场','“操场”']}), /两个不同的选项/);
});

test('sequence appends only real tokens, allowing quoted literal commands', () => {
  const prediction = {kind:'sequence',items:['今天天气真','继续预测','好'],add:2};
  assert.throws(() => compile(prediction, '今天天气真，模型会继续预测下一个字，比如“好”。'), /拼入原句/);
  assert.equal(compile({...prediction, items:['请','继续预测'], add:1}, '把“请继续预测”拆成两块。').visual.add, 1);
});

test('a definite selection agrees with the highlighted choice', () => {
  const selected = {...choice, focus:2};
  assert.throws(() => compile(selected, '假设这一轮，它选中了图书馆。'), /focus.*图书馆/);
  for (const text of ['它没有选中图书馆。','它选中了图书馆？','这次选择了操场。']) {
    assert.equal(compile(selected, text).visual.focus, 2);
  }
});

test('validate declared teaching relations, distinct conditions and order without guessing from unrelated words', () => {
  const steps = '先去操场，再去图书馆。';
  const flow = {...choice, kind:'flow'};
  assert.throws(() => compile(choice, steps), /先后顺序.*flow/);
  assert.throws(() => compile({...flow, items:['出发','图书馆','操场']}, steps), /顺序与口播相反.*操场.*图书馆/);
  assert.throws(() => compile({...flow, relation:'alternatives'}, '该去哪儿呢？'), /alternatives.*choice/);
  assert.throws(() => compile({...choice, relation:'constructor'}), /relation 可选/);
  assert.throws(() => compile({kind:'compare', items:['放学后','操场','放学后','图书馆']}), /条件相同.*choice/);
  assert.equal(compile({...choice, relation:'alternatives'}).visual.kind, 'choice');
  for (const text of [steps, '今天去操场，也可能晚一点再去图书馆。', '操场或图书馆？' + steps]) {
    assert.equal(compile(flow, text).visual.kind, 'flow');
  }
  const lookup = {kind:'flow', items:['前文','模型预测','候选集合']};
  assert.equal(compile(lookup, question + '模型预测候选集合。').visual.kind, 'flow');
});

test('adding a selected block to the original sentence needs a visible prefix', () => {
  const flow = {kind:'flow',items:['已有上文','接上图书馆','新的上文']};
  const line = '它就把这个词块接在原句后面。';
  assert.throws(() => compile(flow, line), /sequence.*原句.*add/);
  assert.equal(compile({kind:'sequence',items:['我','想去','图书馆']},line).visual.add, 1);
  assert.equal(compile(flow, '不要把这个词块接在原句后面。').visual.kind, 'flow');
});

test('referenced diagrams are rechecked against the effective narration', () => {
  const cues = narrationCues(question + '\n\n接着，开始写答案。');
  const sample = {shots:[{...choice, id:'opening', from:1, through:cues.length - 1, kind:'flow'}]};
  const ending = {kind:'flow', items:['题目','选词','答案'], through:cues.length};
  const {shots} = resolveBoard({shots:[{sample:'opening'}, ending]}, cues, true, sample);
  assert.throws(() => compileShots({shots}, cues, {full:true}), /并列候选/);
});
