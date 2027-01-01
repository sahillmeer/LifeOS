/**
 * LifeOS Goal Link Activity Bottom Sheet
 *
 * Allows linking existing Tasks, Habits, and Study Sessions to a goal
 * using the same calm picker pattern as Plan Today.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { toLocalDateKey } from '../../shared/utils/date.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openBottomSheet } from '../../shared/ui/bottom-sheet.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { showToast } from '../../shared/ui/toast.js';
import { buildLinkCandidateList } from './link-service.js';

const TYPE_FILTERS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'task', label: 'Tasks' },
  { id: 'habit', label: 'Habits' },
  { id: 'study_session', label: 'Study' },
]);

/**
 * Renders a restrained type pill for `task | habit | study_session`.
 * @param {'task' | 'habit' | 'study_session'} itemType
 * @param {string} label
 */
export function createGoalLinkTypePill(itemType, label) {
  const variant = itemType === 'study_session' ? 'study' : itemType;
  return createEl('span', { className: `type-pill type-pill--${variant}` }, [
    createEl('span', { className: `type-dot type-dot--${variant}`, 'aria-hidden': 'true' }),
    label,
  ]);
}

/**
 * Opens the bottom sheet for linking an existing activity to `goal`.
 *
 * @param {Object} options
 * @param {import('./service.js').GoalRecord} options.goal
 * @param {import('./link-service.js').GoalLinkRecord[]} options.allLinks
 * @param {import('../tasks/service.js').TaskRecord[]} options.tasks
 * @param {import('../habits/service.js').HabitRecord[]} options.habits
 * @param {import('../habits/service.js').HabitLogRecord[]} options.habitLogs
 * @param {import('../study/service.js').StudySession[]} options.studySessions
 * @param {(selection: { itemType: 'task' | 'habit' | 'study_session', itemId: string }) => Promise<void>} options.onLink
 * @param {(selection: { itemType: 'task' | 'habit' | 'study_session', itemId: string }) => Promise<void> | void} [options.onAfterLink]
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 */
export function openLinkActivitySheet({
  goal,
  allLinks,
  tasks,
  habits,
  habitLogs,
  studySessions,
  onLink,
  onAfterLink,
  pushBackInterceptor,
}) {
  const todayKey = toLocalDateKey();
  let typeFilter = /** @type {'all' | 'task' | 'habit' | 'study_session'} */ ('all');
  let subjectFilter = 'all';
  let search = '';
  let sheetControl = { close: () => {} };
  let isLinking = false;

  const subjects = [...new Set(studySessions.map((s) => s.subject || 'General Study'))].sort();

  const searchInput = createEl('input', {
    type: 'search',
    className: 'input',
    placeholder: 'Search tasks, habits, or study sessions…',
    'aria-label': 'Search tasks, habits, or study sessions',
  });

  const searchWrap = createEl('div', { className: 'search-wrap' }, [
    createEl('span', { className: 'search-wrap__icon', 'aria-hidden': 'true' }, [
      createIcon('search', 18),
    ]),
    searchInput,
  ]);

  const filterRow = createEl('div', {
    className: 'chip-row',
    role: 'tablist',
    'aria-label': 'Filter by activity type',
  });

  const subjectRow = createEl('div', {
    className: 'chip-row',
    'aria-label': 'Filter study sessions by subject',
  });

  const listEl = createEl('div', { className: 'picker-list' });

  const introText = createEl('p', {
    className: 't-caption',
    text: 'Link existing work to this goal. Unlinking later never deletes the original item.',
  });

  function renderFilters() {
    clearEl(filterRow);
    for (const opt of TYPE_FILTERS) {
      const active = typeFilter === opt.id;
      filterRow.append(
        createEl('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': active ? 'true' : 'false',
          className: `chip ${active ? 'is-active' : ''}`,
          text: opt.label,
          onClick: () => {
            typeFilter = /** @type {'all' | 'task' | 'habit' | 'study_session'} */ (opt.id);
            if (typeFilter !== 'study_session') subjectFilter = 'all';
            renderFilters();
            renderSubjectFilters();
            renderList();
          },
        })
      );
    }
  }

  function renderSubjectFilters() {
    clearEl(subjectRow);
    if (typeFilter !== 'study_session' || subjects.length <= 1) {
      subjectRow.style.display = 'none';
      return;
    }
    subjectRow.style.display = 'flex';
    for (const subj of ['all', ...subjects]) {
      const active = subjectFilter === subj;
      subjectRow.append(
        createEl('button', {
          type: 'button',
          className: `chip ${active ? 'is-active' : ''}`,
          text: subj === 'all' ? 'All subjects' : subj,
          onClick: () => {
            subjectFilter = subj;
            renderSubjectFilters();
            renderList();
          },
        })
      );
    }
  }

  function renderList() {
    clearEl(listEl);
    const items = buildLinkCandidateList({
      goal,
      allLinks,
      tasks,
      habits,
      habitLogs,
      studySessions,
      typeFilter,
      subjectFilter,
      search,
      todayKey,
    });

    if (items.length === 0) {
      listEl.append(
        createEmptyState({
          icon: typeFilter === 'habit' ? 'repeat' : typeFilter === 'study_session' ? 'bookOpen' : 'checkSquare',
          title: search.trim() ? 'No matching activities' : 'Nothing available to link',
          description: search.trim()
            ? 'Try a different search term or switch filters.'
            : 'Create a task, habit, or study session first, then link it here.',
        })
      );
      return;
    }

    for (const item of items) {
      const disabled = item.isAlreadyLinked;
      const statusClass = disabled
        ? 'picker-item__status--selected'
        : item.completed
          ? 'picker-item__status--done'
          : item.overdue || item.isFuture
            ? 'picker-item__status--overdue'
            : '';
      const statusText = disabled ? 'Linked' : item.statusLabel;

      const metaChildren = [
        createGoalLinkTypePill(item.itemType, item.typeLabel),
        item.subtitle ? createEl('span', { text: item.subtitle }) : null,
        item.otherGoalCount > 0
          ? createEl('span', {
              text: `· In ${item.otherGoalCount} other ${item.otherGoalCount === 1 ? 'goal' : 'goals'}`,
            })
          : null,
      ].filter(Boolean);

      listEl.append(
        createEl(
          'button',
          {
            type: 'button',
            className: `picker-item ${disabled ? 'picker-item--disabled' : ''}`,
            disabled,
            'aria-label': disabled
              ? `${item.typeLabel}: ${item.title} (already linked)`
              : `Link ${item.typeLabel}: ${item.title}`,
            onClick: async () => {
              if (disabled || isLinking) return;
              isLinking = true;
              try {
                const selection = { itemType: item.itemType, itemId: item.itemId };
                await onLink(selection);
                sheetControl.close();
                await onAfterLink?.(selection);
              } catch (err) {
                isLinking = false;
                showToast({
                  message: err instanceof Error ? err.message : 'Unable to link activity.',
                  variant: 'error',
                });
              }
            },
          },
          [
            createEl('div', { className: 'picker-item__body' }, [
              createEl('span', { className: 'picker-item__title', text: item.title }),
              createEl('div', { className: 'picker-item__meta' }, metaChildren),
            ]),
            createEl('span', {
              className: `picker-item__status ${statusClass}`,
              text: statusText,
            }),
          ]
        )
      );
    }
  }

  searchInput.addEventListener('input', () => {
    search = searchInput.value;
    renderList();
  });

  renderFilters();
  renderSubjectFilters();
  renderList();

  sheetControl = openBottomSheet({
    title: 'Link Activity',
    content: [introText, searchWrap, filterRow, subjectRow, listEl],
    pushBackInterceptor,
  });

  return sheetControl;
}
