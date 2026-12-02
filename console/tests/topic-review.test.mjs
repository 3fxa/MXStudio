import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultTopicCount, requestedTopicCount, reviewTopics } from '../scripts/topic-review.mjs';

const draft = {
  kind:'candidate', summary:'面向新手', content:'课程专有正文',
  choices:Array.from({length:defaultTopicCount}, (_, index) => '选题 '+(index+1)),
  choice_details:Array(defaultTopicCount).fill('课程专有知识点。'),
  artifacts:[],
};

test('topic counts follow explicit requests and keep the last quantity through ordinary revisions', () => {
  assert.equal(requestedTopicCount({request:'这门课有 20 个知识点，生成科普视频'}),10);
  assert.equal(requestedTopicCount({request:'https://example.com/course\n\n请给我二十个选题'}),20);
  assert.equal(requestedTopicCount({request:'请给十道选题。\n\ncourse.md\n这里举例写「给我二十个选题」'}),10);
  assert.equal(requestedTopicCount({request:'短视频选题数量：２０'}),20);
  assert.equal(requestedTopicCount({request:'课程资料', feedback:[
    {target_stage:1,message:'也需要 12 个选题'},
    {target_stage:2,message:'改成20个就行'},
    {target_stage:2,message:'把第 20 个选题的标题改自然一些'},
    {target_stage:3,message:'研究 3 个方向'},
  ]}),20);
  assert.equal(requestedTopicCount({request:'需要 10 个选题', feedback:[{target_stage:2,message:'20 个选题'}]}),20);
});
function reviews(titles, rejected) {
  return JSON.stringify({reviews:titles.map((title, index) => ({
    index:index+1, understood_as:'读者复述 '+title, plain_language:index !== rejected,
    feedback:index === rejected ? '对象不清楚' : '',
  }))});
}

test('one blind review is followed by revisions to flagged titles and no further review', async () => {
  const job = {stopped:false}, progress = [];
  let turn = 0;
  const seen = [];
  const result = await reviewTopics(draft, {job, progress:message => progress.push(message), runTurn:input => {
    turn++;
    const data = JSON.parse(input.split('\n').at(-1));
    if (turn === 2) {
      assert.deepEqual(data.edit.map(topic => topic.index),[2]);
      assert.deepEqual(data.accepted_titles, draft.choices.filter((_, i) => i !== 1));
      assert.match(input, /主 Agent/);
      assert.match(input, /每题说明约 30～50 字/);
      assert.match(input, /优先用一句话.*必要时用第二句.*省略.*「知识点：」「说明：」/);
      return JSON.stringify({revisions:[{index:2, title:'改写后的选题', detail:'修改后的知识点。'}]});
    }
    assert.equal(turn,1);
    assert.doesNotMatch(input,/课程专有/);
    seen.push(data);
    return reviews(data, turn === 1 ? 1 : -1);
  }});
  assert.equal(turn,2);
  const expected = [...draft.choices];
  expected[1] = '改写后的选题';
  assert.deepEqual(seen,[draft.choices]);
  assert.deepEqual(result.choices,expected);
  assert.equal(result.choice_details[1],'修改后的知识点。');
  assert.equal(result.choice_details[0],draft.choice_details[0]);
  assert.equal(progress.filter(message => message.includes('盲审')).length,1);
});

test('all passing titles are returned as-is after one blind review', async () => {
  let calls = 0;
  const result = await reviewTopics(draft, {job:{stopped:false}, progress(){}, runTurn(input) {
    assert.equal(++calls,1);
    assert.deepEqual(JSON.parse(input.split('\n').at(-1)),draft.choices);
    return reviews(draft.choices,-1);
  }});
  assert.equal(calls,1);
  assert.deepEqual(result,draft);
});

test('a duplicate revision is corrected without another blind review', async () => {
  let turn = 0;
  const result = await reviewTopics(draft, {job:{stopped:false}, progress(){}, runTurn(input) {
    if (++turn === 1) return reviews(draft.choices,1);
    assert.deepEqual(JSON.parse(input.split('\n').at(-1)).edit.map(topic => topic.index),[2]);
    if (turn === 2) return JSON.stringify({revisions:[{index:2,title:draft.choices[0],detail:'重复标题。'}]});
    assert.equal(turn,3);
    assert.match(input, /不能与其他题目重复/);
    return JSON.stringify({revisions:[{index:2,title:'修改后的标题',detail:'修改后的知识点。'}]});
  }});
  assert.equal(turn,3);
  assert.equal(result.choices[1],'修改后的标题');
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
