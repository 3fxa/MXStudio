import { maxSourceBytes, maxSourceFiles, maxTaskRequestLength, taskRequestLimitMessage } from './production-workflow.mjs';

export const taskEntries = {
  1: {source:'course', goal:'topics', title:'资料输入', submit:'整理资料'},
  2: {source:'topic', goal:'topic', title:'选题', submit:'保存选题'},
  3: {source:'topic', goal:'research_plan', title:'研究与计划', submit:'生成研究计划'},
  4: {source:'narration', goal:'narration', title:'口播稿', submit:'保存口播稿'},
  7: {source:'narration', goal:'video', title:'视频制作', submit:'开始制作视频'},
};
const placeholders = {
  course: '例如，做一条 60 秒竖屏视频，给我 3 个选题',
  topic: '例如，面向初学者，用一个具体例子解释这个知识点',
  narration: '例如，关键术语读慢一点，画面用简洁的图示',
};

export function bindOutputSettings(panel) {
  const $ = selector => panel.querySelector(selector);
  let displayed;

  function show(container, target, task) {
    const video = target === 'video';
    const publishing = target === 'publishing_materials';
    panel.hidden = !video && !publishing;
    if (panel.hidden) return false;
    const key = `${task?.task_id ?? 'new'}/${target}`;
    if (panel.parentElement !== container) container.append(panel);
    if (displayed === key) return true;
    displayed = key;
    for (const id of ['format-options', 'audio-options', 'review-options']) $('#'+id).hidden = $('#'+id).disabled = !video;
    $('#platform-options').hidden = $('#platform-options').disabled = !publishing;
    const preferences = {
      formats: task?.formats?.length ? task.formats : ['portrait_3_4'],
      platforms: task?.platforms?.length ? task.platforms : ['xhs'],
      // Before entering video production the saved review points belong to earlier steps.
      review_points: ['short_preview', 'final_preview'],
    };
    for (const option of panel.querySelectorAll('input[type="checkbox"]')) option.checked = preferences[option.name].includes(option.value);
    $('[name="audio_mode"]').value = task?.plan?.audio_mode ?? 'generate';
    return true;
  }

  function read(form, target) {
    const data = new FormData(form);
    if (target === 'video') return {formats:data.getAll('formats'), audio_mode:data.get('audio_mode'), review_points:data.getAll('review_points')};
    if (target === 'publishing_materials') return {platforms:data.getAll('platforms')};
    return {};
  }

  return {show, read};
}

export function bindTaskCreation({form, settings, action, notice, createTask, onCreated}) {
  const $ = selector => form.querySelector(selector);
  const requirements = $('#request'), filename = $('#narration-file-name');
  const fields = {course: $('#course-material'), topic: $('#topic-input'), narration: $('#narration-input')};
  let entry = taskEntries[1];
  let originalNarration;
  const attachments = [];
  function showFiles() {
    $('#source-files-list').replaceChildren(...attachments.map((file, index) => {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'textbtn';
      remove.textContent = file.name + '  ×';
      remove.setAttribute('aria-label', '移除 ' + file.name);
      remove.onclick = () => { attachments.splice(index, 1); showFiles(); };
      return remove;
    }));
  }
  $('#source-files').addEventListener('change', event => {
    const files = [...attachments, ...event.target.files];
    event.target.value = '';
    if (files.some(file => !file.size)) return notice('请选择非空文件。');
    if (files.length > maxSourceFiles || files.reduce((sum, file) => sum + file.size, 0) > maxSourceBytes)
      return notice('最多添加 12 个文件，合计不超过 32 MB。');
    attachments.splice(0, attachments.length, ...files);
    showFiles();
    notice();
  });
  function encodeFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({name:file.name, base64:reader.result.split(',')[1]});
      reader.onerror = () => reject(Error('无法读取 ' + file.name));
      reader.readAsDataURL(file);
    });
  }

  function select(stage) {
    entry = taskEntries[stage];
    const {source, goal, title, submit} = entry;
    $('#entry-heading').textContent = title;
    $('#start-course').textContent = submit;
    for (const panel of form.querySelectorAll('[data-start-input]')) panel.hidden = panel.dataset.startInput !== source;
    requirements.placeholder = placeholders[source];
    settings.show($('#create-options'), goal);
  }

  function validateLength(source, value) {
    if (value.length + requirements.value.length <= maxTaskRequestLength) return;
    throw Error(source === 'course' ? taskRequestLimitMessage : '已有材料与制作要求合计最多 10 万字。');
  }

  async function importFile(event, source) {
    const input = event.currentTarget, file = input.files[0];
    if (!file) return;
    try {
      if (file.size > maxTaskRequestLength * 3 + 3) throw Error(source === 'course' ? taskRequestLimitMessage : '口播稿文件超过 10 万字限制。');
      const content = await file.text();
      if (input.files[0] !== file) return;
      if (!content.trim()) throw Error(source === 'course' ? '文件为空，请选择有内容的原文' : '文件为空，请选择有内容的口播稿。');
      const field = fields[source];
      const value = source === 'course'
        ? [field.value.trim(), file.name + '\n' + content.replace(/\r\n?/g, '\n').trim()].filter(Boolean).join('\n\n')
        : content;
      validateLength(source, value);
      field.value = value;
      if (source === 'narration') {
        originalNarration = content;
        filename.textContent = file.name;
      }
      notice();
    } catch (error) {
      notice(error.message);
    } finally {
      if (input.files[0] === file) input.value = '';
    }
  }

  $('#course-file').addEventListener('change', event => importFile(event, 'course'));
  $('#narration-file').addEventListener('change', event => importFile(event, 'narration'));
  function clearOriginalNarration() {
    originalNarration = undefined;
    filename.textContent = '';
  }
  fields.narration.addEventListener('input', clearOriginalNarration);
  form.addEventListener('submit', event => {
    event.preventDefault();
    void action(async () => {
      const {source, goal} = entry;
      const content = (source === 'narration' ? originalNarration : undefined) ?? fields[source].value;
      if (!content.trim() && (source !== 'course' || (!requirements.value.trim() && !attachments.length))) {
        throw Error({course: '请提供资料或制作要求。', topic: '请输入选题。', narration: '请粘贴或导入口播稿。'}[source]);
      }
      validateLength(source, content);
      const payload = {
        progression:'manual', start_from:source, goal, request:requirements.value,
        ...(source === 'course' ? {course_material: content} : {inputs: [{type: source, content}]}),
        ...settings.read(form, goal),
      };
      if (source === 'course' && attachments.length) payload.source_files = await Promise.all(attachments.map(encodeFile));
      const task = await createTask(payload);
      if (!task) return;
      requirements.value = fields[source].value = '';
      if (source === 'course') { attachments.length = 0; showFiles(); }
      if (source === 'narration') clearOriginalNarration();
      await onCreated(task);
    });
  });
  return {select};
}
