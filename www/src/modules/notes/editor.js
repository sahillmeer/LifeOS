/**
 * LifeOS Notes & Journal Writing Editor
 *
 * Comfortable mobile-first writing surface with lightweight markdown toolbar,
 * live preview, debounced autosave, explicit save, and unsaved-changes guard.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { formatFullDate, parseLocalDateKey } from '../../shared/utils/date.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openConfirmDialog } from '../../shared/ui/dialog.js';
import { showToast } from '../../shared/ui/toast.js';
import { applyToolbarFormat, renderFormattedContent } from './formatter.js';
import { NOTE_DEFAULT_TAGS, normalizeTags, notesService } from './service.js';

/**
 * Opens the comfortable full-height writing editor for a note or journal entry.
 *
 * @param {Object} options
 * @param {'note' | 'journal'} options.kind
 * @param {import('./service.js').NoteRecord | null} [options.note=null]
 * @param {string} [options.dateKey] - Local YYYY-MM-DD for journal entries
 * @param {(handler: () => boolean) => () => void} options.pushBackInterceptor
 * @param {() => Promise<void>} options.onSaved
 * @returns {{ close: () => Promise<void> }}
 */
export function openWritingEditor({
  kind,
  note = null,
  dateKey,
  pushBackInterceptor,
  onSaved,
}) {
  const previousFocus = /** @type {HTMLElement | null} */ (document.activeElement);
  let currentRecord = note;
  let isPinned = Boolean(note?.pinned);
  let isPreview = false;
  let autosaveEnabled = true;
  let isDirty = false;
  let isClosing = false;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let autosaveTimer = null;

  const journalDate = note?.date ?? dateKey;
  const titleInput = createEl('input', {
    type: 'text',
    className: 'editor-title-input',
    placeholder: kind === 'journal' ? 'Entry headline (optional)…' : 'Note title…',
    value: note?.title ?? '',
    maxlength: 140,
    'aria-label': 'Title',
  });

  const tagsInput = createEl('input', {
    type: 'text',
    className: 'input',
    placeholder: 'Tags (comma-separated, e.g. Study, Ideas)',
    value: (note?.tags ?? []).join(', '),
    'aria-label': 'Tags',
  });

  const textarea = createEl('textarea', {
    className: 'editor-textarea',
    placeholder:
      kind === 'journal'
        ? 'Reflect on today… Supports # Headings, **bold**, *italic*, and - lists.'
        : 'Start writing… Supports # Headings, **bold**, *italic*, and - lists.',
    'aria-label': 'Content',
  });
  textarea.value = note?.body ?? '';

  const previewBox = createEl('div', { className: 'md-preview', style: 'display:none;' });

  const statusBadge = createEl('span', {
    className: 'badge badge--neutral',
    text: note ? 'Saved' : 'Draft',
  });

  const autosaveBtn = createEl('button', {
    type: 'button',
    className: 'chip is-active',
    text: 'Autosave: On',
    onClick: () => {
      autosaveEnabled = !autosaveEnabled;
      autosaveBtn.textContent = `Autosave: ${autosaveEnabled ? 'On' : 'Off'}`;
      autosaveBtn.classList.toggle('is-active', autosaveEnabled);
      if (!autosaveEnabled && autosaveTimer) {
        clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
    },
  });

  const saveBtn = createEl('button', {
    type: 'button',
    className: 'btn btn--primary',
    style: 'min-height: 40px; padding: 0 14px;',
    text: 'Save',
  });

  const backBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': 'Close editor',
    },
    [createIcon('chevronLeft', 22)]
  );

  const previewBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': 'Toggle formatted preview',
      'aria-pressed': 'false',
    },
    [createIcon('eye', 20)]
  );

  const pinBtn =
    kind === 'note'
      ? createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': isPinned ? 'Unpin note' : 'Pin note',
            'aria-pressed': isPinned ? 'true' : 'false',
            style: isPinned ? 'color: var(--accent-warning);' : '',
          },
          [createIcon('pin', 20)]
        )
      : null;

  const deleteBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'icon-btn',
      'aria-label': kind === 'journal' ? 'Delete journal entry' : 'Delete note',
      style: currentRecord ? '' : 'display:none;',
    },
    [createIcon('trash', 20)]
  );

  const topbar = createEl('header', { className: 'editor-topbar' }, [
    createEl('div', { className: 'row-center', style: 'gap:4px;' }, [backBtn, statusBadge]),
    createEl('div', { className: 'row-center', style: 'gap:2px;' }, [
      pinBtn,
      previewBtn,
      deleteBtn,
      saveBtn,
    ]),
  ]);

  const toolbar = createEl('div', { className: 'format-toolbar', 'aria-label': 'Formatting tools' }, [
    ...[
      { id: 'h1', label: 'H1' },
      { id: 'h2', label: 'H2' },
      { id: 'bold', label: 'Bold' },
      { id: 'italic', label: 'Italic' },
      { id: 'list', label: '• List' },
    ].map((tool) =>
      createEl('button', {
        type: 'button',
        className: 'format-btn',
        text: tool.label,
        onClick: () => {
          if (isPreview) togglePreview(false);
          applyToolbarFormat(textarea, tool.id);
        },
      })
    ),
    autosaveBtn,
  ]);

  const quickTagRow = createEl('div', { className: 'chip-row' });
  const renderTagChips = () => {
    clearEl(quickTagRow);
    const activeTags = new Set(normalizeTags(tagsInput.value).map((t) => t.toLowerCase()));
    for (const tag of NOTE_DEFAULT_TAGS) {
      const has = activeTags.has(tag.toLowerCase());
      quickTagRow.append(
        createEl('button', {
          type: 'button',
          className: `chip ${has ? 'is-active' : ''}`,
          text: tag,
          onClick: () => {
            const list = normalizeTags(tagsInput.value);
            const idx = list.findIndex((t) => t.toLowerCase() === tag.toLowerCase());
            if (idx >= 0) list.splice(idx, 1);
            else list.push(tag);
            tagsInput.value = list.join(', ');
            renderTagChips();
            markDirty();
          },
        })
      );
    }
  };
  renderTagChips();

  const bodyWrap = createEl('div', { className: 'editor-body' }, [
    kind === 'journal' && journalDate
      ? createEl('span', {
          className: 'badge badge--primary',
          text: formatFullDate(parseLocalDateKey(journalDate)),
        })
      : null,
    titleInput,
    toolbar,
    textarea,
    previewBox,
    createEl('div', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Tags' }),
      tagsInput,
      quickTagRow,
    ]),
  ].filter(Boolean));

  const overlay = createEl(
    'div',
    {
      className: 'editor-overlay',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': kind === 'journal' ? 'Journal Entry Editor' : 'Note Editor',
    },
    [createEl('div', { className: 'editor-shell' }, [topbar, bodyWrap])]
  );

  function setStatus(text, badgeClass = 'badge--neutral') {
    statusBadge.textContent = text;
    statusBadge.className = `badge ${badgeClass}`;
  }

  function togglePreview(forceState) {
    isPreview = typeof forceState === 'boolean' ? forceState : !isPreview;
    previewBtn.setAttribute('aria-pressed', isPreview ? 'true' : 'false');
    previewBtn.style.color = isPreview ? 'var(--accent-primary-strong)' : '';
    if (isPreview) {
      renderFormattedContent(previewBox, textarea.value);
      textarea.style.display = 'none';
      previewBox.style.display = 'flex';
    } else {
      previewBox.style.display = 'none';
      textarea.style.display = 'block';
    }
  }

  async function persist({ explicit = false } = {}) {
    if (autosaveTimer) {
      clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }

    const hasContent = Boolean(titleInput.value.trim() || textarea.value.trim());
    if (!hasContent) {
      if (explicit) {
        showToast({
          message:
            kind === 'journal'
              ? 'Write something in your journal entry before saving.'
              : 'Note title or content is required.',
          variant: 'error',
        });
      }
      return false;
    }

    setStatus('Saving…', 'badge--primary');
    try {
      if (kind === 'journal') {
        currentRecord = await notesService.saveJournalEntry({
          date: journalDate,
          title: titleInput.value,
          body: textarea.value,
          tags: tagsInput.value,
        });
      } else if (currentRecord) {
        currentRecord = await notesService.updateNote(currentRecord.id, {
          title: titleInput.value,
          body: textarea.value,
          tags: tagsInput.value,
          pinned: isPinned,
        });
      } else {
        currentRecord = await notesService.createNote({
          title: titleInput.value,
          body: textarea.value,
          tags: tagsInput.value,
          pinned: isPinned,
        });
      }

      isDirty = false;
      deleteBtn.style.display = 'inline-flex';
      setStatus('Saved', 'badge--success');
      await onSaved();
      if (explicit) {
        showToast({
          message: kind === 'journal' ? 'Journal entry saved.' : 'Note saved.',
          variant: 'success',
          duration: 1800,
        });
      }
      return true;
    } catch (err) {
      setStatus('Error', 'badge--danger');
      if (explicit) {
        showToast({
          message: err instanceof Error ? err.message : 'Unable to save.',
          variant: 'error',
        });
      }
      return false;
    }
  }

  function markDirty() {
    isDirty = true;
    setStatus('Unsaved', 'badge--warning');
    if (autosaveEnabled) {
      if (autosaveTimer) clearTimeout(autosaveTimer);
      autosaveTimer = setTimeout(() => {
        if (!isClosing && isDirty) {
          persist({ explicit: false });
        }
      }, 900);
    }
  }

  titleInput.addEventListener('input', markDirty);
  textarea.addEventListener('input', markDirty);
  tagsInput.addEventListener('input', () => {
    renderTagChips();
    markDirty();
  });

  if (pinBtn) {
    pinBtn.addEventListener('click', () => {
      isPinned = !isPinned;
      pinBtn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
      pinBtn.setAttribute('aria-label', isPinned ? 'Unpin note' : 'Pin note');
      pinBtn.style.color = isPinned ? 'var(--accent-warning)' : '';
      markDirty();
    });
  }

  previewBtn.addEventListener('click', () => togglePreview());
  saveBtn.addEventListener('click', () => persist({ explicit: true }));

  deleteBtn.addEventListener('click', async () => {
    if (!currentRecord) return;
    const confirmed = await openConfirmDialog({
      title: kind === 'journal' ? 'Delete Journal Entry?' : 'Delete Note?',
      message: 'This entry will be permanently removed from this device.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
      pushBackInterceptor,
    });
    if (!confirmed) return;

    isDirty = false;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    await notesService.deleteRecord(currentRecord.id);
    showToast({
      message: kind === 'journal' ? 'Journal entry deleted.' : 'Note deleted.',
      variant: 'info',
    });
    await onSaved();
    forceClose();
  });

  let releaseBack = () => {};
  let scrollTimer = null;

  function isEditableInEditor(el) {
    if (!el || !overlay.contains(el)) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function keepEditorFieldVisible() {
    if (isClosing) return;
    if (!isEditableInEditor(document.activeElement)) return;
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      scrollTimer = null;
      if (!isClosing && isEditableInEditor(document.activeElement)) {
        document.activeElement.scrollIntoView({ block: 'nearest' });
      }
    }, 120);
  }

  function forceClose() {
    if (isClosing) return;
    isClosing = true;
    if (autosaveTimer) clearTimeout(autosaveTimer);
    if (scrollTimer) {
      clearTimeout(scrollTimer);
      scrollTimer = null;
    }
    releaseBack();
    document.removeEventListener('keydown', onKeydown);
    overlay.removeEventListener('focusin', keepEditorFieldVisible);
    if (window.visualViewport) {
      window.visualViewport.removeEventListener('resize', keepEditorFieldVisible);
    }
    overlay.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus();
    }
  }

  async function attemptClose() {
    if (isClosing) return;
    if (!isDirty) {
      forceClose();
      return;
    }

    const discard = await openConfirmDialog({
      title: 'Unsaved Changes',
      message: 'You have unsaved changes. Discard edits and leave?',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep Editing',
      danger: true,
      pushBackInterceptor,
    });
    if (discard) {
      forceClose();
    }
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      attemptClose();
    }
  }

  backBtn.addEventListener('click', () => attemptClose());
  overlay.addEventListener('focusin', keepEditorFieldVisible);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', keepEditorFieldVisible);
  }
  document.addEventListener('keydown', onKeydown);
  releaseBack = pushBackInterceptor(() => {
    attemptClose();
    return true;
  });

  document.body.append(overlay);
  setTimeout(() => {
    if (note) textarea.focus();
    else titleInput.focus();
  }, 50);

  return {
    close: attemptClose,
  };
}
