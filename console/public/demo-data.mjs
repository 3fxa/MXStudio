export const demoPlan = [
  '1. 一个问题：为什么接着生成一个 token，还需要前面的上下文？',
  '2. 建立直觉：用“保留已经算过的结果”解释缓存的价值。',
  '3. 拆开机制：展示 Query、Key、Value，再演示读取与追加缓存。',
  '4. 说清边界：显存占用随序列增长；注意力匹配和访存仍然存在。',
  '5. 一句话收束：用空间换取一部分重复计算的减少。',
].join('\n');

export const demoTranscript = [
  '## 生成文字时的上下文',
  '今天我们讲大模型生成文字时的一项优化：KV Cache。',
  '模型每生成一个 token，都要参考前面的内容。已经算过的 Key 和 Value 可以保存下来，下次直接读取。',
  '## Key 和 Value 的保存与复用',
  '第一次处理提示词时，模型会建立缓存。之后每生成一个 token，就读取旧缓存，并把新位置的 Key 和 Value 追加进去。',
  '## 计算量和显存占用',
  '这样可以减少重复计算，但缓存会占用显存。对话越长，需要保留的历史信息也越多。',
].join('\n\n');

export const demoStyles = [
  { id:'technical', title:'工程蓝图', image:'a' },
  { id:'paper', title:'扁平插画', image:'b' },
  { id:'editorial', title:'编辑拼贴', image:'c' },
];

export const demoTopics = [
  ['大模型为什么记得你刚才说的话？', '用文字接龙说明模型如何用前文预测下一个词，以及缓存如何保留前文算出的 Key 和 Value。'],
  ['为什么第一个字常常要等更久？', '对比处理整段提示词和逐词生成的工作量，说明缓存何时建立，以及它从哪一步开始被复用。'],
  ['聊天越长，为什么越占显存？', '每个位置的 Key 和 Value 都会保存到缓存中。用新增条目解释聊天越长、显存占用越高的原因。'],
  ['生成一个新词，模型到底重算了什么？', '旧位置的 Key 和 Value 从缓存读取。新位置的结果需要重新计算，再追加到缓存。'],
  ['有了缓存，长对话就能一直很快吗？', '区分省下的历史计算和还要做的注意力匹配。对话变长后，模型仍需读取更多历史条目。'],
  ['文字接龙时，存下旧结果为什么能少算一次？', '对照同一段接龙有无缓存的两次推理，指出哪些计算会重复、哪些结果在下一步保持相同。'],
  ['缓存存的是聊天原文，还是计算结果？', '区分输入文字、模型表示和注意力的中间结果，说明 KV 缓存为什么不能当作聊天记录使用。'],
  ['模型怎么知道该读前文的哪一部分？', '用一句有明确指代的话解释注意力如何用当前 Query 匹配前文 Key，再组合对应的 Value。'],
  ['为什么加快生成要花更多显存？', '把一次计算和长期保存计算结果放在一起比较，从重复计算和缓存占用两个角度解释空间与时间的取舍。'],
  ['一句话逐词生成时，缓存是怎么变长的？', '按生成顺序追踪缓存从提示词开始建立，到每个新位置追加 Key 和 Value 的过程。'],
];

const narration = '你有没有发现，大模型生成下一个词时，好像从来不会忘记前面说过什么？\n\n它会把历史位置已经算过的 Key 和 Value 留在缓存里。生成下一步时，模型读取这些结果，再把新位置的结果追加进去。\n\n少算一次，就要多占一份显存。对话越长，这份缓存也就越大。';

export const demoPublication = {
  title:'大模型怎么记住你刚才说的话？',
  content:'从一个简单的接龙例子，看懂 KV Cache 怎样用显存换取更少的重复计算。',
};

function exampleCandidate(stage, summary, content = '', fields = {}) {
  return { candidate_id: `example-${stage}`, stage, summary, content, choices: [], artifacts: [], ...fields };
}

export const demoCandidates = [
  exampleCandidate(1, '课程资料', '**内容名称**：大模型推理入门 · KV Cache\n**一句话介绍**：这段视频讲解大模型如何用显存换取更快的文本生成速度。\n\n## 内容大纲\n\n1. **生成文字时的上下文**\n   模型每生成一个新词，都要参考前面的内容。\n2. **Key 和 Value 的保存与复用**\n   KV Cache 让模型直接复用之前算好的 Key 和 Value。\n3. **计算量和显存占用**\n   缓存能减少重复计算，但上下文越长，占用的显存越多。', {
    run_id: 'example',
    artifacts: [{ path:'course/example/course-transcript.md', text:demoTranscript }],
  }),
  exampleCandidate(2, '选题', '', {
    choices: demoTopics.map(([title]) => title),
    choice_details: demoTopics.map(([, detail]) => detail),
  }),
  exampleCandidate(3, '研究计划', demoPlan),
  exampleCandidate(4, '口播稿', narration),
  exampleCandidate(5, '视觉风格', '画面以缓存卡片和注意力连线解释历史信息如何被复用。', {
    choices: demoStyles.map(style => style.title),
    artifacts: demoStyles.map(({image}) => ({path:`风格-${image}.png`, url:`motion/style-examples/${image}_t4.00.png`})),
  }),
  exampleCandidate(6, '动态短段', '演示缓存中的数据如何读取和追加。'),
  exampleCandidate(7, '视频制作结果', '竖屏工程已生成。镜头从逐词生成切入，随后演示历史缓存被读取和更新。'),
  exampleCandidate(8, '整片预览', '已检查字幕和画面。结尾保留「减少重复计算，同时占用显存」的总结。'),
  exampleCandidate(9, '小红书发布材料', `### 标题\n${demoPublication.title}\n\n### 正文\n${demoPublication.content}`, {
    artifacts: [{path:'MXStudio.zip', url:'demo-materials.zip'}],
  }),
];
