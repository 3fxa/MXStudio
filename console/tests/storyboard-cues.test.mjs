import assert from 'node:assert/strict';
import test from 'node:test';
import { narrationCues } from '../scripts/storyboard-cues.mjs';

test('standalone and inline speaker labels follow voice_sync.py paragraph boundaries', () => {
  const script = [
    '\uFEFF# 开场', '> **曦曦：**', '', '> 你用过缓存吗？', '', '同一页再开一次呢？',
    '旁白：先看输入。', '**xixi**: 为什么？', '', '报告先来。', 'narrator:', '这就是缓存命中。',
  ].join('\r\n');
  assert.deepEqual(narrationCues(script).map(c => [c.text, c.speaker]), [
    ['你用过缓存吗？', 'xixi'], ['同一页再开一次呢？', 'xixi'],
    ['先看输入。', 'narrator'], ['为什么？', 'xixi'], ['报告先来。', 'narrator'], ['这就是缓存命中。', 'narrator'],
  ]);
});

test('the same dialogue has identical cues with legacy and plain formatting', () => {
  const plain = '曦曦：先排谁？\n\n曦曦：报告还是合同？\n\n旁白：报告先来。\n\n曦曦：然后呢？\n\n旁白：轮到合同。';
  const legacy = '**曦曦：**\n\n先排谁？\n\n报告还是合同？\n\n**旁白：** 报告先来。\n**曦曦**：然后呢？\n\n轮到合同。';
  assert.deepEqual(narrationCues(plain), narrationCues(legacy));
});

test('only spoken prose survives headings, metadata and non-spoken notes', () => {
  const script = [
    '---', 'title: 课程', '---', '# 什么是 Decoder-Only？',
    '**口播稿 v6｜单人男声｜全片约 5 分 13 秒**', '预计时长：5 分钟', '## 01 开场｜0:00–0:22',
    '先看一个例子。', '## 02 输入', '保留正文里的 # 符号。', '###', '#hashtag不是标题。',
  ].join('\n');
  for (const end of ['## 版本与估时（不朗读）', '【不朗读区】', '**不朗读说明：**', '## 参考资料']) {
    const cues = narrationCues(script + '\n' + end + '\n这些文字不应该出现在字幕里。');
    assert.deepEqual(cues.map(c => c.text), ['先看一个例子。', '保留正文里的 # 符号。', '#hashtag不是标题。']);
    assert.ok(cues.every(c => c.speaker === 'narrator'));
  }
  assert.deepEqual(narrationCues('# 口播稿\n旁白：\n\n## 不朗读区\n只有说明。'), []);
  assert.deepEqual(narrationCues(''), []);
});

test('split on meaningful pauses, then balance long unpunctuated sentences without losses', () => {
  assert.deepEqual(narrationCues('我们先看左边这个例子，然后再看右边这个结果。').map(c => c.text),
    ['我们先看左边这个例子，', '然后再看右边这个结果。']);
  const source = '这是一个没有标点的特别长的句子所以需要帮它拆开使得每个字幕都非常容易被看清楚。';
  const cues = narrationCues(source);
  assert.equal(cues.map(c => c.text).join(''), source);
  assert.ok(cues.every(c => c.text.length >= 8 && c.text.length <= 20));
  assert.deepEqual(narrationCues(source), cues);
});

test('technical terms and closing marks stay attached', () => {
  const source = '我们刚才说到的 `Decoder-Only` 是什么意思？先看“今天天气真……”然后输入 GPT-4.5 和 3.14，再看结果。';
  const lines = narrationCues(source).map(c => c.text);
  assert.equal(lines.join('').replaceAll(' ', ''), source.replace(/[ `]/g, ''));
  for (const term of ['Decoder-Only', 'GPT-4.5', '3.14']) assert.ok(lines.some(line => line.includes(term)));
  assert.ok(lines.every(line => !/^[，。！？…”]|[“「]$/.test(line)));
});

test('silent timing accounts for pauses and gives short interjections time to read', () => {
  assert.equal(narrationCues('缓存能减少重复计算')[0].seconds, 2);
  assert.equal(narrationCues('缓存能减少重复计算。')[0].seconds, 2.28);
  assert.ok(narrationCues('曦曦：啊？')[0].seconds >= 1.2);
});

test('production notes mixed into the body need correction before captioning', () => {
  for (const text of ['先看输入。\n【画面】左侧出现数字。', '$$a+b$$', '```js\n1+1\n```']) {
    assert.throws(() => narrationCues(text), /核对朗读正文/);
  }
});
