import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverPlanFeedback } from '../public/legacy-feedback.mjs';

test('recovers submitted research feedback from old browser records in chronological order', () => {
  const values = new Map([
    ['xixi-console-v1', JSON.stringify({
      schema_version:1,
      feedbacks:[
        { text:'研究计划意见：请补充来源。', at:'11/17 19:42' },
        { text:'口播稿意见：加快节奏', at:'11/18 12:00' },
      ],
      plan_feedback:'未提交的文字',
    })],
    ['xixi-console-completed-example-v1', JSON.stringify({
      schemaVersion:1,
      feedbacks:[
        { text:'研究计划意见：  用图解释机制  ', at:'11/18 09:17' },
        { text:'研究计划意见：请补充来源。', at:'11/18 09:01' },
      ],
    })],
  ]);
  assert.deepEqual(recoverPlanFeedback({getItem:key=>values.get(key)}, new Date(2026, 10, 18, 12)), [
    {message:'  用图解释机制  ',at:'11/18 09:17'},
    {message:'请补充来源。',at:'11/18 09:01'},
  ]);
});

test('ignores invalid records, unrelated text and blank comments', () => {
  const values = new Map([
    ['xixi-console-v1', 'not json'],
    ['xixi-console-completed-example-v1', JSON.stringify({
      schema_version:1,
      feedbacks:[
        { text:'研究计划意见：   ', at:'11/18 09:17' },
        { text:'视频意见：请调整', at:'11/18 09:18' },
        { text:'研究计划意见：' + 'a'.repeat(10001), at:'11/18 09:19' },
      ],
    })],
  ]);
  assert.deepEqual(recoverPlanFeedback({getItem:key=>values.get(key)}), []);
});
