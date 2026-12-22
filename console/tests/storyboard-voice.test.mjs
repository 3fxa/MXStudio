import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/agent-store.mjs';
import { compileShots } from '../scripts/storyboard.mjs';
import { voiceFiles, readVoice } from '../scripts/storyboard-voice.mjs';

// Standard PCM16 WAV with an optional odd-sized, padded ancillary chunk.
function wav(extra) {
  const n = 48000 * 4 + 480, offset = extra ? 46 : 36;
  const bytes = Buffer.alloc(offset + 8 + 2 * n);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(48000, 24);
  bytes.writeUInt32LE(96000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  if (extra) {
    bytes.write('JUNK', 36);
    bytes.writeUInt32LE(1, 40);
  }
  bytes.write('data', offset);
  bytes.writeUInt32LE(2 * n, offset + 4);
  return bytes;
}

function fixture(extra = false) {
  const board = {voice_bundle:'audio/run-1', shots:[
    {through:1, kind:'flow', items:['输入','拆分','词元']},
    {through:2, kind:'flow', items:['词元','处理','结果']},
  ]};
  const cues = ['先看输入。','再看结果。'].map(text => ({speaker:'narrator', text}));
  const task = {stage:7,task_id:'lesson'};
  const text = cues.map(c => c.text).join('');
  const narration = {candidate:{candidate_id:'c4',sha256:digest('candidate')},artifact:{sha256:digest(text)}};
  const audio = wav(extra);
  const version = {schema_version:1, audio_sha256:digest(audio)};
  const common = {line_id:'p1',speaker:'narrator'};
  const script = {schema_version:1, confirmed:true, script_id:'lesson', revision:'1', source_sha256:narration.artifact.sha256,
    script_sha256:digest(text), lines:[{...common, display_text:text, spoken_text:text}],
    workbench:{task_id:task.task_id, candidate_id:'c4', candidate_sha256:narration.candidate.sha256, source_sha256:narration.artifact.sha256}};
  const manifest = {...version, script_id:script.script_id, script_revision:'1', script_sha256:script.script_sha256,
    status:'aligned_needs_review', duration:4.01};
  const alignment = {...version, status:manifest.status, granularity:'token', method:'fixture', lines:[
    {line_id:'p1', spoken_text:text, words:[
      {text:'先看', start:.1,end:.8}, {text:'输入', start:.9,end:1.2},
      {text:'再看', start:1.8,end:2.1}, {text:'结果', start:2.3,end:3.9},
    ]},
  ]};
  const subtitles = {...version, captions:[{...common,text,start:.1,end:3.9}]};
  const events = {...version, status:'ready_for_review', events:[]};
  function read() {
    const bytes = [audio,...[script, manifest, alignment, subtitles, events].map(x => Buffer.from(JSON.stringify(x))),
      Buffer.from('1\n00:00:00,100 --> 00:00:03,900\n' + text + '\n')];
    const files = voiceFiles(board).map((name, i) => ({name, bytes:bytes[i]}));
    return readVoice(board, task, narration, files, cues, 24);
  }
  return {board, cues, audio, script, manifest, alignment, subtitles, events, read, task, narration};
}

test('a single audio caption spanning two shots splits at the measured word pause', () => {
  const {board, cues, read} = fixture(true);
  const audio = read();
  assert.equal(audio.path, 'audio/run-1/voice.wav');
  assert.deepEqual(audio.boundaries, [0, 1.5, 97 / 24]);
  assert.equal(audio.sync.granularity, 'token');
  assert.equal(audio.sync.reviewed, false);
  const {shots} = compileShots(board, cues, {full:true, audio});
  assert.deepEqual(shots.map(s => s.captions), [[[.1,1.2,'先看输入。']], [[.3,2.4,'再看结果。']]]);
});

test('an audio subtitle wrap next to a shot cut does not leave a one-word flash', () => {
  const {board, cues, subtitles, read} = fixture();
  const c = subtitles.captions[0];
  subtitles.captions = [{...c, text:'先看输入。再看', end:2.1}, {...c, text:'结果。', start:2.3}];
  const {shots} = compileShots(board, cues, {full:true, audio:read()});
  assert.deepEqual(shots[1].captions, [[.3,2.4,'再看结果。']]);
});

test('a phrase-level alignment cannot be split inside a phrase, but the shots may be merged', () => {
  const {board, cues, alignment, read} = fixture();
  alignment.granularity = 'phrase';
  alignment.lines[0].words = [{text:'先看输入。再看结果。',start:.1,end:3.9}];
  const audio = read();
  assert.equal(audio.sync.granularity, 'phrase');
  assert.throws(() => compileShots(board, cues, {full:true, audio}), /第 1 拍末.*合并.*词级/);
  board.shots.shift();
  const {shots} = compileShots(board, cues, {full:true, audio});
  assert.deepEqual(shots[0].captions, [[.1,3.9,'先看输入。再看结果。']]);
});

test('frame rounding does not repeat text when aligned subtitles touch', () => {
  const {board, cues, alignment, subtitles, read} = fixture();
  alignment.lines[0].words[1].end = alignment.lines[0].words[2].start = 1.51;
  const c = subtitles.captions[0];
  subtitles.captions = [{...c, text:cues[0].text, end:1.51}, {...c, text:cues[1].text, start:1.51}];
  const {shots} = compileShots(board, cues, {full:true, audio:read()});
  assert.deepEqual(shots.map(s => s.captions), [[[.1,1.5,'先看输入。']], [[.01,2.4,'再看结果。']]]);
});

test('mismatched WAV, task, alignment, and captions cannot be submitted', () => {
  for (const [change, error] of [
    [f => f.audio.writeUInt16LE(2,22), /PCM16/],
    [f => f.audio.writeUInt32LE(500000,40), /PCM16/],
    [f => { f.audio[44] = 1; }, /音频版本/],
    [f => { f.manifest.duration = 4.5; }, /实际采样/],
    [f => { f.script.workbench.candidate_id = 'old'; }, /确认稿/],
    [f => { f.script.source_sha256 = digest('other'); }, /确认稿/],
    [f => { f.alignment.method = ''; }, /未对齐/],
    [f => { f.alignment.lines[0].words[1].text = '改字'; }, /对齐文字/],
    [f => { f.alignment.lines[0].words[2].start = .5; }, /对齐文字/],
    [f => { f.subtitles.captions[0].text = '改过字幕'; }, /确认口播/],
    [f => { f.subtitles.captions[0].end = 4.11; }, /越界/],
    [f => { f.subtitles.captions[0].start = .3; }, /词级时间/],
  ]) {
    const f = fixture();
    change(f);
    assert.throws(f.read, error);
  }
  assert.deepEqual(voiceFiles({}), []);
  assert.throws(() => voiceFiles({voice_bundle:'../outside'}), /配音目录/);
});

test('imported, revised and excerpt tracks require the matching workbench artifact version', () => {
  for (const stage of [6,7]) {
    const f = fixture();
    f.task.stage = stage;
    const {artifact} = f.narration;
    Object.assign(artifact, {artifact_id:'voice-' + stage, version:2});
    delete f.narration.candidate;
    f.script.confirmed = false;
    f.script.workbench = {task_id:f.task.task_id, source_sha256:artifact.sha256,
      artifact_id:artifact.artifact_id, artifact_version:2};
    const {sync} = f.read();
    assert.equal(sync.source_sha256, artifact.sha256);
    assert.equal(sync.artifact_id, artifact.artifact_id);
    assert.equal(sync.artifact_version, 2);
    assert.equal(sync.candidate_id, undefined);
    f.script.workbench.artifact_version = 1;
    assert.throws(f.read, /产物版本/);
    f.script.workbench.artifact_version = 2;
    f.task.plan = {audio_mode:'silent'};
    assert.throws(f.read, /无声/);
  }
});
