import assert from 'node:assert/strict';
import test from 'node:test';
import { compileShots } from '../scripts/storyboard.mjs';
import { voiceTimeline } from '../scripts/storyboard-voice.mjs';

const fps = 24;
const choice = {kind:'choice', through:1, items:['目的地','操场','图书馆']};

function voiced(lines, words, shots, duration, granularity = 'token') {
  const text = lines.join('');
  const cues = lines.map(text => ({text}));
  const spoken_text = words.map(w => w[0]).join('');
  const line = {line_id:'1', speaker:'narrator', display_text:text, spoken_text};
  const captions = [{...line, text, start:words[0][1], end:words.at(-1)[2]}];
  if (text !== spoken_text) line.caption_spans = [{text, spoken_match:spoken_text}];
  const alignment = {lines:[{...line, words:words.map(([text,start,end]) => ({text,start,end}))}]};
  const timeline = voiceTimeline({lines:[line]}, alignment, {captions}, duration, cues, fps);
  const audio = {...timeline, sync:{granularity}};
  return compileShots({shots, fps}, cues, {audio, full:true}).shots;
}

test('word timing survives a cut inside one caption, uneven pauses and a late choice', () => {
  const shots = voiced(['先看公园。', '可选操场，也能去图书馆。'], [
    ['先看',0,.25], ['公园。',.7,1.5], ['可选',2.5,2.75], ['操场，',2.9,3.1],
    ['也能去',3.2,3.7], ['图书馆。',5.6,5.9],
  ], [
    {kind:'flow', through:1, items:['提示','解读','公园'], cue:'先看'},
    {...choice, through:2, anchors:['可选',null,null], cue:'也能去图书馆'},
  ], 6);
  assert.deepEqual(shots.map(s => s.seconds), [2,4]);
  assert.equal(shots[0].visual.reveal, .125 / 2);
  const {visual} = shots[1];
  assert.deepEqual(visual.beats, [.625 / 4, 1 / 4, 3.75 / 4]);
  assert.deepEqual(visual.beatSources, ['token','token','token']);
  assert.equal(visual.reveal, 3.75 / 4);
  assert.equal(visual.revealSource, 'token');
  assert.ok(!Object.hasOwn(shots[1], 'spans'));
});

test('phrase timing estimates within measured spans and preserves the silence between them', () => {
  const [shot] = voiced(['猜操场，或者图书馆。'], [
    ['猜操场，',0,1], ['或者图书馆。',3,4],
  ], [{...choice, focus:2}], 4, 'phrase');
  assert.deepEqual(shot.visual.beatSources, [null,'phrase','phrase']);
  assert.deepEqual(shot.visual.beats, [null,16/96,89/96]);
  assert.equal(shot.visual.reveal, 16/96);
  assert.equal(shot.visual.revealSource, 'phrase');
});

test('different written and spoken readings do not borrow unrelated token boundaries', () => {
  const [shot] = voiced(['我用 AI。'], [['我用',0,.5], ['人工智能',3,4]], [
    {kind:'flow', through:1, items:['我','用','AI']},
  ], 4);
  assert.equal(shot.visual.revealSource, 'phrase');
  assert.equal(shot.visual.reveal, .75);
});

test('cue and item anchors disambiguate repeated words, including a phrase across captions', () => {
  const lines = ['我选“图书馆”，','也选图书馆。'].map(text => ({text, seconds:3}));
  const compile = options => compileShots({fps, shots:[{...choice, through:2, ...options}]}, lines).shots[0].visual;
  const auto = compile({cue:'图书馆'});
  const earlier = compile({cue:'图书馆', cueOccurrence:1, anchors:[
    '图书馆， 也选', null, {text:'图书馆', occurrence:1},
  ]});
  assert.equal(auto.revealSource, 'estimate');
  assert.equal(auto.reveal, auto.beats[2]);
  assert.equal(compile({cue:'我选图书馆，也选图书馆。'}).reveal, auto.beats[2]);
  assert.equal(earlier.reveal, earlier.beats[2]);
  assert.ok(earlier.reveal < .5 && .5 < earlier.beats[0] && earlier.beats[0] < auto.reveal);
  assert.equal(earlier.beats[1], null);
  assert.equal(compile({items:['目的地','公园','学校']}).revealSource, 'fallback');
  for (const options of [
    {anchors:['原文']}, {anchors:[null,'不存在',null]}, {anchors:[null,null,{}]},
    {anchors:[null,null,{text:'图书馆', occurrence:3}]}, {cue:'图书馆', cueOccurrence:0},
    {cue:'图书馆', cueOccurrence:3}, {cueOccurrence:1},
  ]) assert.throws(() => compile(options), /第 1 镜.*(anchors|cueOccurrence)/);
});
