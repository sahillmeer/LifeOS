/**
 * LifeOS Plan Today Selection & Action Sheets
 *
 * Reusable bottom sheets consistent with LifeOS UI patterns for choosing,
 * replacing, and removing today's top priorities.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { toLocalDateKey } from '../../shared/utils/date.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openBottomSheet } from '../../shared/ui/bottom-sheet.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { showToast } from '../../shared/ui/toast.js';
import { buildPlanCandidateList } from './plan-service.js';

const TYPE_FILTERS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'task', label: 'Tasks' },
  { id: 'habit', label: 'Habits' },
  { id: 'goal', label: 'Goals' },
]);

/**
 * Returns a restrained type pill node for `task | habit | goal`.
 * @param {'task' | 'habit' | 'goal'} type
 * @param {string} label
 */
export function createTypePill(type, label) {
  return createEl('span', { className: `type-pill type-pill--${type}` }, [
    createEl('span', { className: `type-dot type-dot--${type}`, 'aria-hidden': 'true' }),
    label,
  ]);
}

/**
 * Opens the bottom sheet for adding or replacing a Plan Today priority.
 *
 * @param {Object} options
 * @param {string} options.dateKey
 * @param {number | null} [options.replaceIndex=null]
 * @param {import('./plan-service.js').DailyPlanRecord | null} options.todayPlan
 * @param {import('../tasks/service.js').TaskRecord[]} options.tasks
 * @param {import('../habits/service.js').HabitRecord[]} options.habits
 * @param {import('../habits/service.js').HabitLogRecord[]} options.habitLogs
 * @param {import('../goals/service.js').GoalRecord[]} options.goals
 * @param {import('../goals/service.js').GoalMilestoneRecord[]} options.goalMilestones
 * @param {import('../goals/link-service.js').GoalLinkRecord[]} [options.goalLinks=[]]
 * @param {import('../study/service.js').StudySession[]} [options.studySessions=[]]
 * @param {(selection: { type: 'task' | 'habit' | 'goal', itemId: string }) => Promise<void>} options.onSelect
 * @param {() => void} [options.onDateRolledOver]
 * @param {(route: string) => void} [options.navigate]
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 * @returns {{ close: () => void }}
 */
export function openPlanSelectionSheet({
  dateKey,
  replaceIndex = null,
  todayPlan,
  tasks,
  habits,
  habitLogs,
  goals,
  goalMilestones,
  goalLinks = [],
  studySessions = [],
  onSelect,
  onDateRolledOver,
  navigate,
  pushBackInterceptor,
}) {
  let typeFilter = /** @type {'all' | 'task' | 'habit' | 'goal'} */ ('all');
  let search = '';
  let sheetControl = { close: () => {} };
  let isPicking = false;

  const isReplacing = replaceIndex !== null;

  const searchInput = createEl('input', {
    type: 'search',
    className: 'input',
    placeholder: 'Search tasks, habits, or goals…',
    'aria-label': 'Search tasks, habits, or goals',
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
    'aria-label': 'Filter by item type',
  });

  const listEl = createEl('div', { className: 'picker-list' });

  const introText = createEl('p', {
    className: 't-caption',
    text: isReplacing
      ? 'Pick a replacement item. The original item stays untouched.'
      : 'Choose up to 3 existing priorities to focus on today.',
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
            typeFilter = /** @type {'all' | 'task' | 'habit' | 'goal'} */ (opt.id);
            renderFilters();
            renderList();
          },
        })
      );
    }
  }

  function renderList() {
    clearEl(listEl);
    const items = buildPlanCandidateList({
      tasks,
      habits,
      habitLogs,
      goals,
      goalMilestones,
      goalLinks,
      studySessions,
      todayPlan,
      todayKey: dateKey,
      replaceIndex,
      typeFilter,
      search,
    });

    if (items.length === 0) {
      const emptyLabel =
        search.trim().length > 0
          ? 'No matching items'
          : typeFilter === 'task'
            ? 'No tasks yet'
            : typeFilter === 'habit'
              ? 'No active habits yet'
              : typeFilter === 'goal'
                ? 'No active goals yet'
                : 'Nothing to plan yet';

      const emptyDesc =
        search.trim().length > 0
          ? 'Try a different search term or switch type filters.'
          : 'Create a task, habit, or goal first, then add it to Plan Today.';

      const targetRoute =
        typeFilter === 'habit' ? '/habits' : typeFilter === 'goal' ? '/goals' : '/tasks';

      listEl.append(
        createEmptyState({
          icon: typeFilter === 'habit' ? 'repeat' : typeFilter === 'goal' ? 'target' : 'checkSquare',
          title: emptyLabel,
          description: emptyDesc,
          action:
            search.trim().length === 0 && typeof navigate === 'function'
              ? createEl('button', {
                  type: 'button',
                  className: 'btn btn--secondary',
                  text:
                    typeFilter === 'habit'
                      ? 'Go to Habits'
                      : typeFilter === 'goal'
                        ? 'Go to Goals'
                        : 'Go to Tasks',
                  onClick: () => {
                    sheetControl.close();
                    navigate(targetRoute);
                  },
                })
              : null,
        })
      );
      return;
    }

    for (const item of items) {
      const disabled = item.isAlreadySelected;
      const statusClass = item.isAlreadySelected
        ? 'picker-item__status--selected'
        : item.isCurrentSlot
          ? 'picker-item__status--selected'
          : item.completed
            ? 'picker-item__status--done'
            : item.overdue
              ? 'picker-item__status--overdue'
              : '';
      const statusText = item.isAlreadySelected
        ? 'Added'
        : item.isCurrentSlot
          ? 'Current'
          : item.statusLabel;

      const btn = createEl(
        'button',
        {
          type: 'button',
          className: `picker-item ${item.isCurrentSlot ? 'picker-item--current' : ''} ${disabled ? 'picker-item--disabled' : ''}`,
          disabled,
          'aria-label': disabled
            ? `${item.typeLabel}: ${item.title} (already in Plan Today)`
            : `${isReplacing ? 'Replace with' : 'Add'} ${item.typeLabel}: ${item.title}, ${item.statusLabel}`,
          onClick: async () => {
            if (disabled || isPicking) return;
            if (toLocalDateKey() !== dateKey) {
              sheetControl.close();
              showToast({
                message: 'New day started — Plan Today refreshed.',
                variant: 'info',
                duration: 2400,
              });
              onDateRolledOver?.();
              return;
            }
            if (item.isCurrentSlot) {
              sheetControl.close();
              return;
            }
            isPicking = true;
            try {
              await onSelect({ type: item.type, itemId: item.itemId });
              sheetControl.close();
            } catch (err) {
              isPicking = false;
              showToast({
                message: err instanceof Error ? err.message : 'Could not update Plan Today.',
                variant: 'error',
              });
            }
          },
        },
        [
          createEl('div', { className: 'picker-item__body' }, [
            createEl('span', { className: 'picker-item__title', text: item.title }),
            createEl('div', { className: 'picker-item__meta' }, [
              createTypePill(item.type, item.typeLabel),
              item.subtitle ? createEl('span', { text: item.subtitle }) : null,
            ]),
          ]),
          createEl('span', {
            className: `picker-item__status ${statusClass}`,
            text: statusText,
          }),
        ]
      );

      listEl.append(btn);
    }
  }

  searchInput.addEventListener('input', () => {
    search = searchInput.value;
    renderList();
  });

  renderFilters();
  renderList();

  sheetControl = openBottomSheet({
    title: isReplacing ? 'Replace Priority' : 'Add to Plan Today',
    content: [introText, searchWrap, filterRow, listEl],
    pushBackInterceptor,
  });

  return sheetControl;
}

/**
 * Opens a compact action sheet for an existing Plan Today priority slot.
 *
 * @param {Object} options
 * @param {{ type: 'task' | 'habit' | 'goal', typeLabel: string, title: string, state: string, route: string }} options.item
 * @param {() => void} options.onReplace
 * @param {() => Promise<void>} options.onRemove
 * @param {(route: string) => void} options.navigate
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 * @returns {{ close: () => void }}
 */
export function openPlanItemActionsSheet({
  item,
  onReplace,
  onRemove,
  navigate,
  pushBackInterceptor,
}) {
  let sheetControl = { close: () => {} };

  const moduleLabel =
    item.type === 'habit' ? 'Habits' : item.type === 'goal' ? 'Goals' : 'Tasks';

  const content = createEl('div', { className: 'stack-xs' }, [
    createEl('div', { className: 'row-center', style: 'padding: 0 4px 8px;' }, [
      createTypePill(item.type, item.typeLabel),
      createEl('span', { className: 't-caption', text: item.title }),
    ]),
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: () => {
          sheetControl.close();
          onReplace();
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge' }, [createIcon('repeat', 18)]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'Replace priority' }),
            createEl('span', { className: 't-micro', text: 'Swap in another task, habit, or goal' }),
          ]),
        ]),
        createIcon('chevronRight', 18),
      ]
    ),
    item.state !== 'missing' && item.state !== 'invalid'
      ? createEl(
          'button',
          {
            type: 'button',
            className: 'list-row',
            onClick: () => {
              sheetControl.close();
              navigate(item.route);
            },
          },
          [
            createEl('div', { className: 'row-center' }, [
              createEl('div', { className: 'icon-badge icon-badge--cyan' }, [
                createIcon('chevronRight', 18),
              ]),
              createEl('div', { className: 'stack-xs' }, [
                createEl('span', { className: 't-body', text: `Open in ${moduleLabel}` }),
                createEl('span', { className: 't-micro', text: 'View or edit the original item' }),
              ]),
            ]),
            createIcon('chevronRight', 18),
          ]
        )
      : null,
    createEl(
      'button',
      {
        type: 'button',
        className: 'list-row',
        onClick: async () => {
          sheetControl.close();
          await onRemove();
        },
      },
      [
        createEl('div', { className: 'row-center' }, [
          createEl('div', { className: 'icon-badge', style: 'background: var(--accent-danger-soft); color: var(--accent-danger);' }, [
            createIcon('x', 18),
          ]),
          createEl('div', { className: 'stack-xs' }, [
            createEl('span', { className: 't-body', text: 'Remove from Plan Today' }),
            createEl('span', { className: 't-micro', text: 'Does not delete the original item' }),
          ]),
        ]),
      ]
    ),
  ]);

  sheetControl = openBottomSheet({
    title: 'Priority Options',
    content,
    pushBackInterceptor,
  });

  return sheetControl;
}
