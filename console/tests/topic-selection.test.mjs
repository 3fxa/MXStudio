import test from 'node:test';
import assert from 'node:assert/strict';
import { requestedTopicCount } from '../scripts/topic-selection.mjs';

test('new courses default to 20 options without changing existing task counts', () => {
  assert.equal(requestedTopicCount({request:'', course_material:'课程原文'}),20);
  assert.equal(requestedTopicCount({request:'这门课有 10 个知识点，生成科普视频'}),20);
  assert.equal(requestedTopicCount({request:'课程原文', topic_count:10}),10);
  assert.equal(requestedTopicCount({request:'课程原文', topic_count:10, feedback:[{target_stage:2,message:'20 个选题'}]}),20);
});

test('topic counts follow explicit requests and keep the last quantity through ordinary revisions', () => {
  assert.equal(requestedTopicCount({request:'https://example.com/course\n\n请给我十二个选题'}),12);
  assert.equal(requestedTopicCount({request:'请给十道选题。\n\ncourse.md\n这里举例写「给我二十个选题」'}),10);
  assert.equal(requestedTopicCount({request:'短视频选题数量：１５'}),15);
  assert.equal(requestedTopicCount({request:'课程资料', feedback:[
    {target_stage:1,message:'也需要 12 个选题'},
    {target_stage:2,message:'改成20个就行'},
    {target_stage:2,message:'把第 20 个选题的标题改自然一些'},
    {target_stage:3,message:'研究 3 个方向'},
  ]}),20);
  assert.equal(requestedTopicCount({request:'需要 10 个选题', feedback:[{target_stage:2,message:'20 个选题'}]}),20);
});
