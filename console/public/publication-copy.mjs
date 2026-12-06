export function publicationRow(label, value, actionLabel) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'publication-row';
  row.setAttribute('aria-label', `${actionLabel}${label}`);
  const title = document.createElement('strong');
  title.textContent = label;
  const text = document.createElement('span');
  text.className = 'publication-value';
  text.textContent = value;
  const labelAction = document.createElement('span');
  labelAction.className = 'publication-action';
  labelAction.textContent = actionLabel;
  row.append(title, text, labelAction);
  return {row, text, labelAction};
}

function copyPublicationRow(label, value, status, scroll = false) {
  const {row, text, labelAction} = publicationRow(label, value, '复制');
  text.id = `publication-value-${label}`;
  text.classList.toggle('publication-text', scroll);
  row.setAttribute('aria-describedby', text.id);
  let resetLabel;
  row.onclick = async () => {
    try {
      await navigator.clipboard.writeText(value);
      if (!row.isConnected) return;
      labelAction.textContent = '已复制';
      status.textContent = `已复制${label}`;
      clearTimeout(resetLabel);
      resetLabel = setTimeout(() => { labelAction.textContent = '复制'; }, 1800);
    } catch {
      if (!row.isConnected) return;
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(text);
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = `已选中${label}，请按复制快捷键。`;
    }
  };
  return row;
}

export function publicationStatus() {
  const status = document.createElement('p');
  status.className = 'publication-status';
  status.setAttribute('role', 'status');
  return status;
}

export function publicationCopyCard({title, content, raw_copy:rawCopy}, status) {
  const card = document.createElement('div');
  card.className = 'publication-copy';
  if (title) card.append(copyPublicationRow('标题', title, status));
  if (content) card.append(copyPublicationRow('正文', content, status, true));
  if ((!title || !content) && rawCopy) card.append(copyPublicationRow('文案原文', rawCopy, status, true));
  return card;
}
