/**
 * LifeOS Lightweight Text Formatter
 *
 * Parses headings (#, ##, ###), bullet lists (-, *), bold (**text**),
 * and italic (*text* / _text_) into safe DOM elements without `innerHTML`.
 */

/**
 * Parses inline bold and italic tokens from a single line of text.
 * @param {string} line
 * @returns {Array<{ type: 'text' | 'bold' | 'italic', value: string }>}
 */
export function tokenizeInline(line) {
  /** @type {Array<{ type: 'text' | 'bold' | 'italic', value: string }>} */
  const tokens = [];
  const pattern = /(\*\*([^*]+)\*\*|\*([^*\n]+)\*|_([^_\n]+)_)/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', value: line.slice(lastIndex, match.index) });
    }
    if (match[2] !== undefined) {
      tokens.push({ type: 'bold', value: match[2] });
    } else if (match[3] !== undefined) {
      tokens.push({ type: 'italic', value: match[3] });
    } else if (match[4] !== undefined) {
      tokens.push({ type: 'italic', value: match[4] });
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: 'text', value: line.slice(lastIndex) });
  }

  return tokens;
}

/**
 * Parses multi-line text into block AST nodes.
 * @param {string} text
 * @returns {Array<{ type: 'h1' | 'h2' | 'h3' | 'p' | 'ul', text?: string, items?: string[] }>}
 */
export function parseFormattedBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  /** @type {Array<{ type: 'h1' | 'h2' | 'h3' | 'p' | 'ul', text?: string, items?: string[] }>} */
  const blocks = [];
  /** @type {string[] | null} */
  let activeList = null;

  const flushList = () => {
    if (activeList && activeList.length > 0) {
      blocks.push({ type: 'ul', items: activeList });
    }
    activeList = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    const listMatch = /^[-*]\s+(.+)$/.exec(trimmed);
    if (listMatch) {
      if (!activeList) activeList = [];
      activeList.push(listMatch[1]);
      continue;
    }

    flushList();

    if (trimmed.startsWith('### ')) {
      blocks.push({ type: 'h3', text: trimmed.slice(4).trim() });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ type: 'h2', text: trimmed.slice(3).trim() });
    } else if (trimmed.startsWith('# ')) {
      blocks.push({ type: 'h1', text: trimmed.slice(2).trim() });
    } else {
      blocks.push({ type: 'p', text: rawLine });
    }
  }

  flushList();
  return blocks;
}

/**
 * Appends inline formatted DOM nodes to `parent`.
 * @param {HTMLElement} parent
 * @param {string} text
 */
function appendInlineNodes(parent, text) {
  for (const tok of tokenizeInline(text)) {
    if (tok.type === 'bold') {
      const strong = document.createElement('strong');
      strong.textContent = tok.value;
      parent.append(strong);
    } else if (tok.type === 'italic') {
      const em = document.createElement('em');
      em.textContent = tok.value;
      parent.append(em);
    } else {
      parent.append(document.createTextNode(tok.value));
    }
  }
}

/**
 * Renders formatted note/journal text safely into `container`.
 * @param {HTMLElement} container
 * @param {string} text
 */
export function renderFormattedContent(container, text) {
  container.replaceChildren();
  const blocks = parseFormattedBlocks(text);

  if (blocks.length === 0) {
    const empty = document.createElement('p');
    empty.className = 't-caption';
    empty.textContent = 'Nothing written yet.';
    container.append(empty);
    return;
  }

  for (const block of blocks) {
    if (block.type === 'ul') {
      const ul = document.createElement('ul');
      ul.className = 'md-list';
      for (const item of block.items ?? []) {
        const li = document.createElement('li');
        appendInlineNodes(li, item);
        ul.append(li);
      }
      container.append(ul);
      continue;
    }

    const tag = block.type === 'h1' ? 'h2' : block.type === 'h2' ? 'h3' : block.type === 'h3' ? 'h4' : 'p';
    const el = document.createElement(tag);
    el.className = `md-${block.type}`;
    appendInlineNodes(el, block.text ?? '');
    container.append(el);
  }
}

/**
 * Applies a lightweight formatting transformation to the current textarea selection.
 * @param {HTMLTextAreaElement} textarea
 * @param {'h1' | 'h2' | 'bold' | 'italic' | 'list'} kind
 */
export function applyToolbarFormat(textarea, kind) {
  const value = textarea.value;
  const start = textarea.selectionStart ?? value.length;
  const end = textarea.selectionEnd ?? value.length;
  const selected = value.slice(start, end);

  if (kind === 'bold' || kind === 'italic') {
    const marker = kind === 'bold' ? '**' : '*';
    const inner = selected || (kind === 'bold' ? 'bold text' : 'italic text');
    const replacement = `${marker}${inner}${marker}`;
    textarea.value = value.slice(0, start) + replacement + value.slice(end);
    textarea.focus();
    textarea.setSelectionRange(start + marker.length, start + marker.length + inner.length);
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }

  // Line-prefix formats ('h1', 'h2', 'list')
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const prefix = kind === 'h1' ? '# ' : kind === 'h2' ? '## ' : '- ';
  const lineEndIdx = value.indexOf('\n', end);
  const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
  const currentLine = value.slice(lineStart, lineEnd);

  const nextLine = currentLine.startsWith(prefix)
    ? currentLine.slice(prefix.length)
    : `${prefix}${currentLine}`;

  textarea.value = value.slice(0, lineStart) + nextLine + value.slice(lineEnd);
  textarea.focus();
  const cursor = lineStart + nextLine.length;
  textarea.setSelectionRange(cursor, cursor);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}
