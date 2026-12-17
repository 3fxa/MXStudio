import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { keyShotFlow } from './task-plan.mjs';

export const digest = value => createHash('sha256').update(value).digest('hex');

const inputsByStage = {
  1:['course_source'],
  2:['course_source','course_outline','transcript','content_summary'],
  3:['topic','course_outline','transcript','content_summary'],
  4:['topic','course_outline','transcript','content_summary','research_plan'],
  6:['narration'],
  7:['narration','short_preview','storyboard'],
  8:['editable_project'],
  9:['final_preview','narration'],
  10:['video','final_preview','narration'],
};

export function artifactRef({task_id, artifact_id, version, sha256}) {
  return {task_id, artifact_id, version, sha256};
}

export function importedNarration(task) {
  if (task.plan?.start_from === 'narration')
    return task.artifacts?.find(item => item.type === 'narration' && item.source === 'user');
}

export function narrationRevisionRef(task) {
  return task.feedback.findLast(item => item.target_stage === 4)?.narration_source;
}

export function editsVideoNarration(task) {
  return task.video_flow === keyShotFlow && (task.stage === 6 || task.stage === 7);
}

// Reserve deterministic identities for audio made before the candidate is frozen.
// A fork may inherit its source from another task, which must keep its own history.
export function nextVoiceVersion(task, type) {
  const previous = task.artifacts?.findLast(item => item.task_id === task.task_id && item.type === type);
  return {
    artifact_id:previous?.artifact_id ?? (type === 'narration' ? task.run_id : task.task_id),
    version:(previous?.version ?? 0) + 1,
  };
}

export function candidateNarration(task, files) {
  if (!editsVideoNarration(task)) return;
  const drafts = files.filter(file => path.basename(file.path) === 'narration.md');
  if (!drafts.length) return;
  const filename = `motion/${task.run_id}/narration.md`;
  if (drafts.length !== 1 || drafts[0].path !== filename)
    throw Object.assign(Error('请将完整成片口播稿只提交一份，路径为 ' + filename), {status:400});
  const {bytes} = drafts[0];
  const content = bytes.toString('utf8');
  if (!content.trim() || content.length > 100000 || !Buffer.from(content).equals(bytes))
    throw Object.assign(Error('成片口播稿须为非空 UTF-8 文本，最多 10 万字'), {status:400});
  return {content, filename, sha256:digest(bytes), version:nextVoiceVersion(task, 'narration').version};
}

// Rewinding past a video edit or forking from an earlier step restores its source.
export function restoreNarration(task) {
  if (task.video_flow !== keyShotFlow) return;
  const selected = new Set([...task.decisions, ...(task.accepted || [])].map(item => item.candidate_id));
  const records = (task.artifacts || []).filter(item => item.type === 'narration');
  const latest = records.findLast(item => item.source === 'user' || selected.has(item.candidate_id));
  for (const item of records) item.state = item === latest ? 'current' : 'stale';
}

export function boundInputs(task) {
  if (task.stage === 4) {
    const original = importedNarration(task);
    if (original) return [narrationRevisionRef(task) ?? artifactRef(original)];
  }
  const types = inputsByStage[task.stage] || [];
  return (task.artifacts || []).filter(artifact =>
    artifact.state === 'current' && artifact.confirmation_status !== 'pending' && types.includes(artifact.type))
    .map(artifactRef);
}

function addArtifact(task, type, fields, {candidate, variant, source = 'agent', dependencies = task.run_inputs || []} = {}) {
  const previous = task.artifacts.findLast(item => item.task_id === task.task_id &&
    item.type === type && item.variant === variant);
  const entry = {schema_version:1, task_id:task.task_id, type,
    artifact_id:previous?.artifact_id || randomUUID(), version:(previous?.version ?? 0) + 1,
    source, dependencies, confirmation_status:candidate ? 'pending' : 'provided', state:'current',
    ...(candidate && {candidate_id:candidate.candidate_id, stage:candidate.stage, run_id:candidate.run_id}),
    ...(variant !== undefined && {variant}), ...fields};
  entry.sha256 ??= digest(JSON.stringify(entry.content));
  task.artifacts.push(entry);
  return entry;
}

export function addProvidedArtifact(task, type, content, filename) {
  const artifact = addArtifact(task, type, {content:Buffer.isBuffer(content) ? null : content}, {source:'user'});
  if (filename) {
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    artifact.path = `artifacts/${artifact.artifact_id}/${artifact.version}/${filename}`;
    artifact.filename = filename;
    artifact.sha256 = digest(bytes);
    delete artifact.content;
    return {artifact, bytes};
  }
  return {artifact};
}

export function addCandidateArtifacts(task, candidate, previewFiles) {
  const artifact = (type, fields, options) => addArtifact(task, type, fields, {candidate, ...options});
  const snapshot = file => ({filename:file.path, path:`candidates/${candidate.candidate_id}/${file.sha256}`, sha256:file.sha256});
  const withFile = (type, file, options) => artifact(type, snapshot(file), options);
  const files = candidate.artifacts;
  const stage = candidate.stage;
  if (stage === 1) {
    for (const [index,file] of files.entries()) {
      const type = /(?:^|\/)course-transcript\.md$/.test(file.path) ? 'transcript' : 'content_summary';
      withFile(type, file, files.length > 1 ? {variant:String(index)} : undefined);
    }
    artifact('course_outline', {content:candidate.content});
  }
  if (stage === 2) artifact('topics', {content:candidate.choices.map((title, index) => ({title,
    ...(candidate.choice_details?.[index] && {detail:candidate.choice_details[index]})}))});
  if (stage === 3) artifact('research_plan', {content:candidate.content});
  if (stage === 4) withFile('narration', files.find(file => file.path === 'narration.md'));
  if (stage === 6 || stage === 7) {
    const voice = (type, file, dependencies) => artifact(type, {
      ...snapshot(file), ...nextVoiceVersion(task, type),
    }, {dependencies});
    const revised = candidate.narration_revision;
    const inputs = task.run_inputs || [];
    let dependencies = inputs;
    if (revised) {
      const draft = files.find(file => file.path === revised.filename);
      const narration = voice('narration', draft, inputs);
      dependencies = [...inputs.filter(ref => !task.artifacts.some(item =>
        item.type === 'narration' && item.artifact_id === ref.artifact_id)), artifactRef(narration)];
    }
    const excerptFile = editsVideoNarration(task) && stage === 6 &&
      files.find(file => file.path === `motion/${candidate.run_id}/excerpt.md`);
    const excerpt = excerptFile && voice('narration_excerpt', excerptFile, dependencies);
    const audioDependencies = excerpt ? [artifactRef(excerpt)] : dependencies;
    const supporting = files.flatMap(file => {
      if (file.path === 'storyboard.json' || path.basename(file.path) === 'storyboard.md')
        return [withFile('storyboard', file, {dependencies, ...(file.path === 'storyboard.json' && {variant:'json'})})];
      const options = {variant:path.basename(file.path), dependencies:audioDependencies};
      if (/\.(wav|flac|mp3|m4a)$/i.test(file.path)) return [withFile('audio', file, options)];
      if (/\.(vtt|srt)$/i.test(file.path)) return [withFile('captions', file, options)];
      if (/(?:^|\/)(?:captions|cue-events)\.json$/.test(file.path))
        return [withFile('timing', file, options)];
      return [];
    });
    for (const {format, ...file} of previewFiles) artifact(stage === 6 ? 'short_preview' : 'editable_project', {
      ...file, format, content:{files:files.map(snapshot)},
    }, {variant:format, dependencies:[...dependencies, ...supporting.map(artifactRef)]});
  }
  if (stage === 8) {
    for (const {format, ...file} of previewFiles) artifact('final_preview', {...file, format},
      {variant:format, source:'workbench'});
  }
  if (stage === 9) for (const format of task.formats) {
    const video = files.find(file => file.path === `video-${format}.mp4`);
    if (video) withFile('video', video, {variant:format, source:'workbench'});
  }
  if (stage === 9 || stage === 10) {
    for (const [name, type] of [['MXStudio.zip','publishing_materials'], ['MXStudio-project.zip','editable_project_archive']]) {
      const file = files.find(item => item.path === name);
      if (file) withFile(type, file, {source:'workbench'});
    }
  }
}

export function acceptArtifacts(task, candidate, confirmationStatus, choice) {
  const artifacts = task.artifacts || [];
  const records = artifacts.filter(artifact => artifact.candidate_id === candidate.candidate_id);
  for (const artifact of records) artifact.confirmation_status = confirmationStatus;
  if (records.some(item => item.type === 'narration')) {
    for (const artifact of artifacts) {
      if (artifact.type === 'narration' && artifact.candidate_id !== candidate.candidate_id) artifact.state = 'stale';
    }
  }
  if (candidate.stage === 2 && choice && records.length) addSelectedTopic(task, candidate, choice);
}

export function addSelectedTopic(task, candidate, choice) {
  const topics = task.artifacts.find(artifact => artifact.candidate_id === candidate.candidate_id && artifact.type === 'topics');
  const detail = topics?.content.find(item => item.title === choice)?.detail;
  addArtifact(task, 'topic', {content:choice, ...(detail && {detail}), confirmation_status:'confirmed'}, {
    candidate, source:'agent', dependencies:topics ? [artifactRef(topics)] : [],
  });
}
