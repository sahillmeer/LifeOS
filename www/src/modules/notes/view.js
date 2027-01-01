/**
 * LifeOS Notes & Daily Journal UI View
 *
 * Separate Notes and Daily Journal workspaces with search, tag filters,
 * sorting, pinning, local-calendar month view, and safe formatted previews.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import {
  addDaysToDateKey,
  formatFullDate,
  formatRelativeDateKey,
  parseLocalDateKey,
  toLocalDateKey,
} from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openConfirmDialog } from '../../shared/ui/dialog.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { showToast } from '../../shared/ui/toast.js';
import { settingsService } from '../settings/service.js';
import { renderFormattedContent } from './formatter.js';
import { openWritingEditor } from './editor.js';
import {
  buildJournalMonthGrid,
  collectNoteTags,
  notesService,
  queryJournalEntries,
  queryNotes,
} from './service.js';

const SORT_OPTIONS = [
  { id: 'updatedAt', label: 'Updated' },
  { id: 'createdAt', label: 'Created' },
  { id: 'title', label: 'A–Z' },
];

/**
 * Strips markdown symbols to build a clean single-line snippet for cards.
 * @param {string} body
 * @returns {string}
 */
function buildSnippet(body) {
  return String(body ?? '')
    .replace(/^[#*-\s]+/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

/**
 * Mounts the Notes & Journal module into `container`.
 */
export async function mountNotesView(container, { pushBackInterceptor, onEvent }) {
  const todayInit = toLocalDateKey();
  const todayDate = parseLocalDateKey(todayInit);

  const state = {
    mode: /** @type {'notes' | 'journal'} */ ('notes'),
    search: '',
    tag: 'all',
    sortBy: /** @type {'updatedAt' | 'createdAt' | 'title'} */ ('updatedAt'),
    selectedDate: todayInit,
    calYear: todayDate.getFullYear(),
    calMonth: todayDate.getMonth(),
  };

  /** @type {import('./service.js').NoteRecord[]} */
  let allRecords = [];
  let weekStartDay = 0;

  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  const modeTabsEl = createEl('div', {
    className: 'segmented',
    style: 'grid-template-columns: repeat(2, minmax(0, 1fr));',
    role: 'tablist',
    'aria-label': 'Notes and Journal modes',
  });

  const contentHost = createEl('div', { className: 'stack-md' });
  root.append(modeTabsEl, contentHost);

  function renderModeTabs() {
    clearEl(modeTabsEl);
    for (const tab of [
      { id: 'notes', label: 'Notes' },
      { id: 'journal', label: 'Daily Journal' },
    ]) {
      const active = state.mode === tab.id;
      modeTabsEl.append(
        createEl('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': active ? 'true' : 'false',
          className: `segmented__btn ${active ? 'is-active' : ''}`,
          text: tab.label,
          onClick: () => {
            state.mode = tab.id;
            renderModeTabs();
            renderContent();
          },
        })
      );
    }
  }

  function openNewNote() {
    openWritingEditor({
      kind: 'note',
      note: null,
      pushBackInterceptor,
      onSaved: refresh,
    });
  }

  function openJournalForDate(dateKey) {
    const existing = queryJournalEntries(allRecords).find((e) => e.date === dateKey) ?? null;
    openWritingEditor({
      kind: 'journal',
      note: existing,
      dateKey,
      pushBackInterceptor,
      onSaved: refresh,
    });
  }

  function renderNotesSection() {
    const searchInput = createEl('input', {
      type: 'search',
      className: 'input',
      placeholder: 'Search titles, text, or tags…',
      value: state.search,
      'aria-label': 'Search notes',
    });

    const addNoteBtn = createEl(
      'button',
      {
        type: 'button',
        className: 'btn btn--secondary',
        onClick: openNewNote,
      },
      [createIcon('plus', 18), 'Note']
    );

    const searchRow = createEl('div', { className: 'row-between' }, [
      createEl('div', { className: 'search-wrap', style: 'flex:1;' }, [
        createEl('span', { className: 'search-wrap__icon' }, [createIcon('search', 18)]),
        searchInput,
      ]),
      addNoteBtn,
    ]);

    const tagStrip = createEl('div', { className: 'chip-row', 'aria-label': 'Filter by tag' });
    const sortRow = createEl('div', { className: 'row-between' });
    const listWrap = createEl('div', { className: 'stack-sm' });

    const drawNotesBody = () => {
      clearEl(tagStrip);
      const tags = ['all', ...collectNoteTags(allRecords)];
      for (const tag of tags) {
        tagStrip.append(
          createEl('button', {
            type: 'button',
            className: `chip ${state.tag === tag ? 'is-active' : ''}`,
            text: tag === 'all' ? 'All tags' : tag,
            onClick: () => {
              state.tag = tag;
              drawNotesBody();
            },
          })
        );
      }

      const visible = queryNotes(allRecords, state);

      clearEl(sortRow);
      sortRow.append(
        createEl('span', {
          className: 't-micro t-num',
          text: formatCount(visible.length, 'note'),
        }),
        createEl(
          'div',
          { className: 'chip-row' },
          SORT_OPTIONS.map((opt) =>
            createEl('button', {
              type: 'button',
              className: `chip ${state.sortBy === opt.id ? 'is-active' : ''}`,
              text: opt.label,
              onClick: () => {
                state.sortBy = opt.id;
                drawNotesBody();
              },
            })
          )
        )
      );

      clearEl(listWrap);

      if (visible.length === 0) {
        const filtered = state.search.trim() !== '' || state.tag !== 'all';
        listWrap.append(
          createEmptyState({
            icon: 'fileText',
            title: filtered ? 'No matching notes' : 'Capture your first note',
            description: filtered
              ? 'Try another keyword or clear your active tag filter.'
              : 'Write offline notes with headings, bold text, bullet lists, and tags.',
            action: filtered
              ? createEl('button', {
                  type: 'button',
                  className: 'btn btn--secondary',
                  text: 'Clear Filters',
                  onClick: () => {
                    state.search = '';
                    state.tag = 'all';
                    searchInput.value = '';
                    drawNotesBody();
                  },
                })
              : createEl('button', {
                  type: 'button',
                  className: 'btn btn--primary',
                  text: 'New Note',
                  onClick: openNewNote,
                }),
          })
        );
        return;
      }

      for (const note of visible) {
        const snippet = buildSnippet(note.body);
        const pinBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': note.pinned ? `Unpin "${note.title}"` : `Pin "${note.title}"`,
            style: note.pinned ? 'color: var(--accent-warning);' : '',
            onClick: async () => {
              await notesService.togglePin(note.id);
              await refresh();
            },
          },
          [createIcon('pin', 18)]
        );

        const delBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': `Delete "${note.title}"`,
            onClick: async () => {
              const ok = await openConfirmDialog({
                title: 'Delete Note?',
                message: `"${note.title}" will be permanently removed.`,
                confirmLabel: 'Delete',
                cancelLabel: 'Cancel',
                danger: true,
                pushBackInterceptor,
              });
              if (!ok) return;
              await notesService.deleteRecord(note.id);
              showToast({ message: 'Note deleted.', variant: 'info' });
              await refresh();
            },
          },
          [createIcon('trash', 18)]
        );

        const metaBadges = [
          note.pinned ? createEl('span', { className: 'badge badge--danger', text: 'Pinned' }) : null,
          ...(note.tags ?? []).map((t) =>
            createEl('span', { className: 'badge badge--neutral', text: t })
          ),
        ].filter(Boolean);

        listWrap.append(
          createEl('article', { className: `card ${note.pinned ? 'card--note-pinned' : 'card--note'} stack-xs` }, [
            createEl('div', { className: 'row-between', style: 'align-items:flex-start;' }, [
              createEl(
                'button',
                {
                  type: 'button',
                  className: 'task-card__body',
                  style: 'padding: 4px 0;',
                  onClick: () =>
                    openWritingEditor({
                      kind: 'note',
                      note,
                      pushBackInterceptor,
                      onSaved: refresh,
                    }),
                },
                [
                  createEl('span', { className: 'task-card__title', text: note.title }),
                  snippet ? createEl('span', { className: 't-caption', text: snippet }) : null,
                ].filter(Boolean)
              ),
              createEl('div', { className: 'row-center', style: 'gap:0;' }, [pinBtn, delBtn]),
            ]),
            metaBadges.length > 0
              ? createEl('div', { className: 'task-card__meta' }, metaBadges)
              : null,
          ])
        );
      }
    };

    searchInput.addEventListener('input', () => {
      state.search = searchInput.value;
      drawNotesBody();
    });

    drawNotesBody();
    contentHost.append(searchRow, tagStrip, sortRow, listWrap);
  }

  function renderJournalSection() {
    const todayKey = toLocalDateKey();
    const entries = queryJournalEntries(allRecords);
    const entryByDate = new Map(entries.map((e) => [e.date, e]));
    const entryDatesSet = new Set(entryByDate.keys());

    const selectDate = (nextDateKey) => {
      state.selectedDate = nextDateKey;
      const d = parseLocalDateKey(nextDateKey);
      state.calYear = d.getFullYear();
      state.calMonth = d.getMonth();
      renderContent();
    };

    // Date navigation bar
    const dateInput = createEl('input', {
      type: 'date',
      className: 'input',
      value: state.selectedDate,
      'aria-label': 'Jump to journal date',
      style: 'min-height: 44px; padding: 6px 10px;',
    });
    dateInput.addEventListener('change', () => {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput.value)) {
        selectDate(dateInput.value);
      }
    });

    const dateNavCard = createEl('section', { className: 'card stack-sm' }, [
      createEl('div', { className: 'row-between' }, [
        createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': 'Previous day',
            onClick: () => selectDate(addDaysToDateKey(state.selectedDate, -1)),
          },
          [createIcon('chevronLeft', 20)]
        ),
        createEl('div', { className: 'stack-xs', style: 'text-align:center;' }, [
          createEl('span', {
            className: 't-heading',
            text: formatRelativeDateKey(state.selectedDate, todayKey),
          }),
          createEl('span', {
            className: 't-micro',
            text: formatFullDate(parseLocalDateKey(state.selectedDate)),
          }),
        ]),
        createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': 'Next day',
            onClick: () => selectDate(addDaysToDateKey(state.selectedDate, 1)),
          },
          [createIcon('chevronRight', 20)]
        ),
      ]),
      createEl('div', { className: 'row-between' }, [
        createEl('div', { style: 'flex:1;' }, [dateInput]),
        createEl('button', {
          type: 'button',
          className: 'btn btn--secondary',
          text: 'Today',
          onClick: () => selectDate(todayKey),
        }),
      ]),
    ]);

    // Month Calendar Card
    const monthGrid = buildJournalMonthGrid(
      state.calYear,
      state.calMonth,
      entryDatesSet,
      state.selectedDate,
      todayKey,
      weekStartDay
    );

    const shiftMonth = (delta) => {
      const shifted = new Date(state.calYear, state.calMonth + delta, 1);
      state.calYear = shifted.getFullYear();
      state.calMonth = shifted.getMonth();
      renderContent();
    };

    const dowHeaders = weekStartDay === 1
      ? ['M', 'T', 'W', 'T', 'F', 'S', 'S']
      : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

    const calGridEl = createEl('div', { className: 'calendar-grid' }, [
      ...dowHeaders.map((d) =>
        createEl('span', { className: 'calendar-dow', text: d })
      ),
      ...monthGrid.cells.map((cell) => {
        if (cell.blank) {
          return createEl('span', { 'aria-hidden': 'true' });
        }
        const classes = ['calendar-day'];
        if (cell.isToday) classes.push('calendar-day--today');
        if (cell.isSelected) classes.push('calendar-day--selected');

        return createEl(
          'button',
          {
            type: 'button',
            className: classes.join(' '),
            'aria-label': `${cell.dateKey}${cell.hasEntry ? ', has journal entry' : ''}`,
            'aria-pressed': cell.isSelected ? 'true' : 'false',
            onClick: () => selectDate(cell.dateKey),
          },
          [
            createEl('span', { text: String(cell.dayNumber) }),
            cell.hasEntry ? createEl('span', { className: 'calendar-day__dot' }) : null,
          ]
        );
      }),
    ]);

    const calendarCard = createEl('section', { className: 'mod-hero mod-hero--notes stack-sm' }, [
      createEl('div', { className: 'row-between' }, [
        createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': 'Previous month',
            onClick: () => shiftMonth(-1),
          },
          [createIcon('chevronLeft', 18)]
        ),
        createEl('span', { className: 't-heading', text: monthGrid.monthLabel }),
        createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': 'Next month',
            onClick: () => shiftMonth(1),
          },
          [createIcon('chevronRight', 18)]
        ),
      ]),
      calGridEl,
    ]);

    // Selected Date Entry Card
    const selectedEntry = entryByDate.get(state.selectedDate) ?? null;
    const entrySection = createEl('section', { className: 'stack-sm' });

    if (selectedEntry) {
      const previewEl = createEl('div', { className: 'md-preview' });
      renderFormattedContent(previewEl, selectedEntry.body);

      entrySection.append(
        createEl('div', { className: 'card card--elevated stack-sm' }, [
          createEl('div', { className: 'row-between' }, [
            createEl('h2', {
              className: 't-heading',
              text: selectedEntry.title || `Journal · ${formatRelativeDateKey(selectedEntry.date, todayKey)}`,
            }),
            createEl('div', { className: 'row-center', style: 'gap:0;' }, [
              createEl(
                'button',
                {
                  type: 'button',
                  className: 'icon-btn',
                  'aria-label': 'Edit journal entry',
                  onClick: () => openJournalForDate(state.selectedDate),
                },
                [createIcon('edit', 18)]
              ),
              createEl(
                'button',
                {
                  type: 'button',
                  className: 'icon-btn',
                  'aria-label': 'Delete journal entry',
                  onClick: async () => {
                    const ok = await openConfirmDialog({
                      title: 'Delete Journal Entry?',
                      message: `Delete your entry for ${selectedEntry.date}?`,
                      confirmLabel: 'Delete',
                      cancelLabel: 'Cancel',
                      danger: true,
                      pushBackInterceptor,
                    });
                    if (!ok) return;
                    await notesService.deleteRecord(selectedEntry.id);
                    showToast({ message: 'Journal entry deleted.', variant: 'info' });
                    await refresh();
                  },
                },
                [createIcon('trash', 18)]
              ),
            ]),
          ]),
          previewEl,
          (selectedEntry.tags ?? []).length > 0
            ? createEl(
                'div',
                { className: 'task-card__meta' },
                selectedEntry.tags.map((t) =>
                  createEl('span', { className: 'badge badge--neutral', text: t })
                )
              )
            : null,
        ].filter(Boolean))
      );
    } else {
      entrySection.append(
        createEmptyState({
          icon: 'calendar',
          title: `No entry for ${formatRelativeDateKey(state.selectedDate, todayKey)}`,
          description: 'Record thoughts, highlights, or reflections for this date.',
          action: createEl('button', {
            type: 'button',
            className: 'btn btn--primary',
            text: 'Write Entry',
            onClick: () => openJournalForDate(state.selectedDate),
          }),
        })
      );
    }

    // Recent Journal Entries list
    const recentSection = createEl('section', { className: 'stack-xs' }, [
      createEl('div', { className: 'row-between' }, [
        createEl('h3', { className: 't-heading', text: 'Past Entries' }),
        createEl('span', { className: 't-micro', text: formatCount(entries.length, 'entry', 'entries') }),
      ]),
    ]);

    if (entries.length === 0) {
      recentSection.append(
        createEl('p', { className: 't-caption', text: 'Your daily entries will appear here.' })
      );
    } else {
      for (const entry of entries.slice(0, 10)) {
        recentSection.append(
          createEl(
            'button',
            {
              type: 'button',
              className: 'list-row',
              onClick: () => selectDate(entry.date),
            },
            [
              createEl('div', { className: 'stack-xs' }, [
                createEl('span', {
                  className: 't-body',
                  text: entry.title || formatRelativeDateKey(entry.date, todayKey),
                }),
                createEl('span', {
                  className: 't-micro',
                  text: `${entry.date} · ${buildSnippet(entry.body) || 'No content'}`,
                }),
              ]),
              createIcon('chevronRight', 18),
            ]
          )
        );
      }
    }

    contentHost.append(dateNavCard, calendarCard, entrySection, recentSection);
  }

  function renderContent() {
    clearEl(contentHost);
    if (state.mode === 'journal') {
      renderJournalSection();
    } else {
      renderNotesSection();
    }
  }

  async function refresh() {
    const [records, prefs] = await Promise.all([
      notesService.listAll(),
      settingsService.getPreferences(),
    ]);
    allRecords = records;
    weekStartDay = prefs.weekStartDay;
    renderModeTabs();
    renderContent();
  }

  await refresh();

  const unsubQuick = onEvent('ui:quick-add-note', () => {
    if (state.mode === 'journal') {
      openJournalForDate(state.selectedDate);
    } else {
      openNewNote();
    }
  });
  const unsubRestore = onEvent('backup:restored', refresh);

  return {
    unmount() {
      unsubQuick();
      unsubRestore();
    },
  };
}
