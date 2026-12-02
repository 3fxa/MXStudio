import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewTopics, topicCount } from '../scripts/topic-review.mjs';

const draft = {
  kind:'candidate', summary:'面向新手', content:'课程专有正文',
  choices:Array.from({length:topicCount}, (_, index) => '选题 '+(index+1)),
  choice_details:Array(topicCount).fill('课程专有推荐理由'),
  choice_tags:Array(topicCount).fill('课程专有标签'),
  choice_sources:Array(topicCount).fill('课程专有出处'),
  artifacts:[],
};
function reviews(titles, rejected) {
  return JSON.stringify({reviews:titles.map((title, index) => ({
    index:index+1, understood_as:'读者复述 '+title, plain_language:index !== rejected,
    feedback:index === rejected ? '对象不清楚' : '',
  }))});
}

test('reviewer receives only titles and independently rechecks every revised title', async () => {
  const job = {stopped:false}, progress = [];
  let turn = 0;
  const seen = [];
  const result = await reviewTopics(draft, {job, progress:message => progress.push(message), runTurn:input => {
    turn++;
    const data = JSON.parse(input.split('\n').at(-1));
    if (turn === 2) {
      assert.equal(data.draft.content, draft.content);
      assert.deepEqual(data.reviews.map(review => review.index),[2]);
      return JSON.stringify({...draft, choices:draft.choices.map((title, index) => index === 1 ? '改写后的选题' : '应忽略的改动 '+title)});
    }
    assert.doesNotMatch(input,/课程专有/);
    seen.push(data);
    return reviews(data, turn === 1 ? 1 : -1);
  }});
  assert.equal(turn,3);
  const expected = [...draft.choices];
  expected[1] = '改写后的选题';
  assert.deepEqual(seen,[draft.choices, expected]);
  assert.deepEqual(result.choices,expected);
  assert.equal(progress.filter(message => message.includes('盲审')).length,2);
});

test('a response missing any review cannot clear the topic gate', async () => {
  await assert.rejects(reviewTopics(draft, {job:{stopped:false}, progress(){},
    runTurn:() => reviews(draft.choices.slice(1),-1),
  }), /未逐题返回/);
});

test('an invalid review reply gets one format retry in an independent turn', async () => {
  let turn = 0;
  const result = await reviewTopics(draft, {job:{stopped:false}, progress(){}, runTurn(input) {
    assert.deepEqual(JSON.parse(input.split('\n').at(-1)),draft.choices);
    if (++turn === 1) return '{"reviews": "包含"未转义引号"的内容"}';
    assert.match(input, /上一次的回复不是有效 JSON/);
    return reviews(draft.choices,-1);
  }});
  assert.equal(turn,2);
  assert.deepEqual(result.choices,draft.choices);
});

test('late reviewer response cannot publish a cancelled topic draft', async () => {
  const job = {stopped:false};
  const result = await reviewTopics(draft, {job, progress(){}, runTurn() {
    job.stopped = true;
    return reviews(draft.choices,-1);
  }});
  assert.equal(result,undefined);
});
