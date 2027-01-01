/**
 * LifeOS Tasks UI View
 *
 * Mobile-first task management with view tabs, filtering, sorting,
 * bottom-sheet editing, and destructive action confirmations.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { formatRelativeDateKey, toLocalDateKey } from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openBottomSheet } from '../../shared/ui/bottom-sheet.js';
import { openConfirmDialog } from '../../shared/ui/dialog.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { showToast } from '../../shared/ui/toast.js';
import {
  TASK_PRIORITIES,
  collectCategories,
  isTaskOverdue,
  queryTasks,
  taskService,
} from './service.js';

const VIEW_OPTIONS = [
  { id: 'today', label: 'Today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Done' },
  { id: 'all', label: 'All' },
];

const PRIORITY_META = {
  high: { label: 'High', badgeClass: 'badge--danger' },
  medium: { label: 'Medium', badgeClass: 'badge--warning' },
  low: { label: 'Low', badgeClass: 'badge--task' },
};

/**
 * Opens the Create or Edit Task bottom sheet.
 *
 * @param {Object} options
 * @param {import('./service.js').TaskRecord | null} [options.task=null]
 * @param {string[]} options.categories
 * @param {(handler: () => boolean) => () => void} options.pushBackInterceptor
 * @param {() => Promise<void>} options.onSaved
 */
export function openTaskEditorSheet({
  task = null,
  categories,
  pushBackInterceptor,
  onSaved,
}) {
  const isEdit = Boolean(task);
  const todayKey = toLocalDateKey();

  let selectedPriority = task?.priority ?? 'medium';

  const titleInput = createEl('input', {
    type: 'text',
    className: 'input',
    placeholder: 'What needs to be done?',
    value: task?.title ?? '',
    maxlength: 120,
    required: true,
  });

  const descInput = createEl('textarea', {
    className: 'textarea',
    placeholder: 'Optional notes or context…',
    maxlength: 500,
  });
  descInput.value = task?.description ?? '';

  const dueDateInput = createEl('input', {
    type: 'date',
    className: 'input',
    value: task?.dueDate ?? (isEdit ? '' : todayKey),
  });

  const categoryInput = createEl('input', {
    type: 'text',
    className: 'input',
    placeholder: 'e.g. Personal, Work, Study',
    value: task?.category ?? 'Personal',
    maxlength: 32,
  });

  const categoryChipRow = createEl('div', { className: 'chip-row' });
  const renderCatChips = () => {
    clearEl(categoryChipRow);
    for (const cat of categories) {
      const active = categoryInput.value.trim() === cat;
      categoryChipRow.append(
        createEl('button', {
          type: 'button',
          className: `chip ${active ? 'is-active' : ''}`,
          text: cat,
          onClick: () => {
            categoryInput.value = cat;
            renderCatChips();
          },
        })
      );
    }
  };
  categoryInput.addEventListener('input', renderCatChips);
  renderCatChips();

  const priorityRow = createEl('div', { className: 'chip-grid' });
  const renderPriorityChips = () => {
    clearEl(priorityRow);
    for (const level of TASK_PRIORITIES) {
      const meta = PRIORITY_META[level];
      priorityRow.append(
        createEl('button', {
          type: 'button',
          className: `chip ${selectedPriority === level ? 'is-active' : ''}`,
          text: meta.label,
          'aria-pressed': selectedPriority === level ? 'true' : 'false',
          onClick: () => {
            selectedPriority = level;
            renderPriorityChips();
          },
        })
      );
    }
  };
  renderPriorityChips();

  const quickDateRow = createEl('div', { className: 'chip-row' }, [
    createEl('button', {
      type: 'button',
      className: 'chip',
      text: 'Today',
      onClick: () => { dueDateInput.value = todayKey; },
    }),
    createEl('button', {
      type: 'button',
      className: 'chip',
      text: 'Clear date',
      onClick: () => { dueDateInput.value = ''; },
    }),
  ]);

  const form = createEl('form', { className: 'stack-md' }, [
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Title' }),
      titleInput,
    ]),
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Description (optional)' }),
      descInput,
    ]),
    createEl('div', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Due Date' }),
      dueDateInput,
      quickDateRow,
    ]),
    createEl('div', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Priority' }),
      priorityRow,
    ]),
    createEl('div', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Category / Tag' }),
      categoryInput,
      categoryChipRow,
    ]),
    createEl('button', {
      type: 'submit',
      className: 'btn btn--primary btn--block',
      text: isEdit ? 'Save Changes' : 'Create Task',
    }),
  ]);

  let sheet = { close: () => {} };

  if (isEdit && task) {
    const deleteBtn = createEl(
      'button',
      {
        type: 'button',
        className: 'btn btn--danger btn--block',
        onClick: async () => {
          const confirmed = await openConfirmDialog({
            title: 'Delete Task?',
            message: `"${task.title}" will be permanently removed from this device.`,
            confirmLabel: 'Delete Task',
            cancelLabel: 'Cancel',
            danger: true,
            pushBackInterceptor,
          });
          if (!confirmed) return;
          await taskService.deleteTask(task.id);
          sheet.close();
          showToast({ message: 'Task deleted.', variant: 'info' });
          await onSaved();
        },
      },
      [createIcon('trash', 18), 'Delete Task']
    );
    form.append(deleteBtn);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const payload = {
        title: titleInput.value,
        description: descInput.value,
        dueDate: dueDateInput.value,
        priority: selectedPriority,
        category: categoryInput.value,
      };
      if (isEdit && task) {
        await taskService.updateTask(task.id, payload);
        showToast({ message: 'Task updated.', variant: 'success' });
      } else {
        await taskService.createTask(payload);
        showToast({ message: 'Task added.', variant: 'success' });
      }
      sheet.close();
      await onSaved();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Unable to save task.',
        variant: 'error',
      });
      titleInput.focus();
    }
  });

  sheet = openBottomSheet({
    title: isEdit ? 'Edit Task' : 'New Task',
    content: form,
    pushBackInterceptor,
  });

  setTimeout(() => titleInput.focus(), 60);
}

/**
 * Renders the complete Tasks module inside `container`.
 *
 * @param {HTMLElement} container
 * @param {Object} ctx
 * @param {(handler: () => boolean) => () => void} ctx.pushBackInterceptor
 * @param {(event: string, handler: Function) => () => void} ctx.onEvent
 * @returns {Promise<{ unmount: () => void }>}
 */
export async function mountTasksView(container, { pushBackInterceptor, onEvent }) {
  const state = {
    view: /** @type {'today' | 'upcoming' | 'completed' | 'all'} */ ('today'),
    priority: /** @type {'all' | 'low' | 'medium' | 'high'} */ ('all'),
    category: 'all',
    sortBy: /** @type {'dueDate' | 'priority' | 'newest'} */ ('dueDate'),
    search: '',
  };

  /** @type {import('./service.js').TaskRecord[]} */
  let allTasks = [];

  const root = createEl('div', { className: 'stack-md animate-in' });

  // Compact Blue Tasks Summary Hero (Level 1)
  const taskHeroEl = createEl('section', { className: 'mod-hero mod-hero--tasks', 'aria-label': 'Tasks summary' });

  // Segmented view tabs
  const viewTabsEl = createEl('div', { className: 'segmented', role: 'tablist', 'aria-label': 'Task views' });

  // Search + Filter button row
  const searchInput = createEl('input', {
    type: 'search',
    className: 'input',
    placeholder: 'Search tasks…',
    'aria-label': 'Search tasks',
  });
  searchInput.addEventListener('input', () => {
    state.search = searchInput.value;
    renderList();
  });

  const filterBtn = createEl(
    'button',
    {
      type: 'button',
      className: 'btn btn--secondary',
      'aria-label': 'Filter and sort tasks',
    },
    [createIcon('sliders', 18), 'Filter']
  );

  const controlsRow = createEl('div', { className: 'row-between' }, [
    createEl('div', { className: 'search-wrap', style: 'flex: 1;' }, [
      createEl('span', { className: 'search-wrap__icon' }, [createIcon('search', 18)]),
      searchInput,
    ]),
    filterBtn,
  ]);

  const categoryChipStrip = createEl('div', { className: 'chip-row', 'aria-label': 'Category filter' });
  const summaryRow = createEl('div', { className: 'row-between' });
  const listEl = createEl('div', { className: 'stack-sm' });

  root.append(taskHeroEl, viewTabsEl, controlsRow, categoryChipStrip, summaryRow, listEl);
  container.append(root);

  function hasActiveFilters() {
    return state.priority !== 'all' || state.category !== 'all' || state.search.trim() !== '';
  }

  function renderTabs() {
    clearEl(viewTabsEl);
    for (const opt of VIEW_OPTIONS) {
      const active = state.view === opt.id;
      viewTabsEl.append(
        createEl('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': active ? 'true' : 'false',
          className: `segmented__btn ${active ? 'is-active' : ''}`,
          text: opt.label,
          onClick: () => {
            state.view = opt.id;
            renderTabs();
            renderList();
          },
        })
      );
    }
  }

  function renderCategoryChips() {
    clearEl(categoryChipStrip);
    const categories = ['all', ...collectCategories(allTasks)];
    for (const cat of categories) {
      const active = state.category === cat;
      categoryChipStrip.append(
        createEl('button', {
          type: 'button',
          className: `chip ${active ? 'is-active' : ''}`,
          text: cat === 'all' ? 'All tags' : cat,
          onClick: () => {
            state.category = cat;
            renderCategoryChips();
            renderList();
          },
        })
      );
    }
  }

  function openFilterSheet() {
    let tempPriority = state.priority;
    let tempSort = state.sortBy;
    let sheet = { close: () => {} };

    const priorityChips = createEl('div', { className: 'chip-grid' });
    const sortChips = createEl('div', { className: 'chip-grid' });

    const drawSheetChips = () => {
      clearEl(priorityChips);
      for (const opt of ['all', ...TASK_PRIORITIES]) {
        const label = opt === 'all' ? 'Any' : PRIORITY_META[opt].label;
        priorityChips.append(
          createEl('button', {
            type: 'button',
            className: `chip ${tempPriority === opt ? 'is-active' : ''}`,
            text: label,
            onClick: () => {
              tempPriority = opt;
              drawSheetChips();
            },
          })
        );
      }

      clearEl(sortChips);
      for (const opt of [
        { id: 'dueDate', label: 'Due date' },
        { id: 'priority', label: 'Priority' },
        { id: 'newest', label: 'Newest' },
      ]) {
        sortChips.append(
          createEl('button', {
            type: 'button',
            className: `chip ${tempSort === opt.id ? 'is-active' : ''}`,
            text: opt.label,
            onClick: () => {
              tempSort = opt.id;
              drawSheetChips();
            },
          })
        );
      }
    };
    drawSheetChips();

    const content = createEl('div', { className: 'stack-md' }, [
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Priority' }),
        priorityChips,
      ]),
      createEl('div', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Sort by' }),
        sortChips,
      ]),
      createEl('div', { className: 'grid-2' }, [
        createEl('button', {
          type: 'button',
          className: 'btn btn--ghost',
          text: 'Reset',
          onClick: () => {
            state.priority = 'all';
            state.category = 'all';
            state.sortBy = 'dueDate';
            state.search = '';
            searchInput.value = '';
            sheet.close();
            renderCategoryChips();
            renderList();
          },
        }),
        createEl('button', {
          type: 'button',
          className: 'btn btn--primary',
          text: 'Apply',
          onClick: () => {
            state.priority = tempPriority;
            state.sortBy = tempSort;
            sheet.close();
            renderList();
          },
        }),
      ]),
    ]);

    sheet = openBottomSheet({
      title: 'Filter & Sort',
      content,
      pushBackInterceptor,
    });
  }

  filterBtn.addEventListener('click', openFilterSheet);

  function openNewTask() {
    openTaskEditorSheet({
      task: null,
      categories: collectCategories(allTasks),
      pushBackInterceptor,
      onSaved: refresh,
    });
  }

  function renderList() {
    const todayKey = toLocalDateKey();
    const visible = queryTasks(allTasks, { ...state, todayKey });
    const categories = collectCategories(allTasks);

    clearEl(summaryRow);
    summaryRow.append(
      createEl('span', {
        className: 't-micro t-num',
        text: formatCount(visible.length, 'task'),
      }),
      createEl('span', {
        className: 't-micro',
        text: `Sorted by ${state.sortBy === 'dueDate' ? 'due date' : state.sortBy}`,
      })
    );

    clearEl(listEl);

    if (visible.length === 0) {
      const filteredOut = hasActiveFilters();
      const emptyMessages = {
        today: {
          title: 'Clear for today',
          description: 'No pending or overdue tasks due today. Add a task to plan your focus.',
        },
        upcoming: {
          title: 'No upcoming tasks',
          description: 'Schedule a future due date on any task to see it queued here.',
        },
        completed: {
          title: 'No completed tasks yet',
          description: 'Finished tasks will appear here so you can review or restore them.',
        },
        all: {
          title: 'Your task list is empty',
          description: 'Capture your next priority with due dates, tags, and priority levels.',
        },
      };
      const meta = filteredOut
        ? {
            title: 'No matching tasks',
            description: 'Try clearing your active search, priority, or tag filters.',
          }
        : emptyMessages[state.view];

      const actionBtn = filteredOut
        ? createEl('button', {
            type: 'button',
            className: 'btn btn--secondary',
            text: 'Clear Filters',
            onClick: () => {
              state.priority = 'all';
              state.category = 'all';
              state.search = '';
              searchInput.value = '';
              renderCategoryChips();
              renderList();
            },
          })
        : createEl('button', {
            type: 'button',
            className: 'btn btn--primary',
            text: 'New Task',
            onClick: openNewTask,
          });

      listEl.append(
        createEmptyState({
          icon: 'checkSquare',
          title: meta.title,
          description: meta.description,
          action: actionBtn,
        })
      );
      return;
    }

    for (const task of visible) {
      const isDone = task.status === 'done';
      const overdue = isTaskOverdue(task, todayKey);
      const priorityMeta = PRIORITY_META[task.priority] ?? PRIORITY_META.medium;

      const checkBtn = createEl(
        'button',
        {
          type: 'button',
          className: `check-btn ${isDone ? 'is-checked' : ''}`,
          'aria-pressed': isDone ? 'true' : 'false',
          'aria-label': isDone ? `Mark "${task.title}" incomplete` : `Complete "${task.title}"`,
          onClick: async () => {
            await taskService.toggleTaskComplete(task.id);
            await refresh();
          },
        },
        [createEl('span', { className: 'check-btn__box' }, [isDone ? createIcon('check', 15) : null])]
      );

      const metaBadges = [
        createEl('span', { className: `badge ${priorityMeta.badgeClass}`, text: priorityMeta.label }),
        createEl('span', { className: 'badge badge--neutral', text: task.category || 'Personal' }),
      ];

      if (task.dueDate) {
        const dateLabel = overdue
          ? `Overdue · ${formatRelativeDateKey(task.dueDate, todayKey)}`
          : formatRelativeDateKey(task.dueDate, todayKey);
        metaBadges.push(
          createEl('span', {
            className: `badge ${overdue ? 'badge--danger' : task.dueDate === todayKey ? 'badge--primary' : 'badge--neutral'}`,
            text: dateLabel,
          })
        );
      }

      const bodyBtn = createEl(
        'button',
        {
          type: 'button',
          className: 'task-card__body',
          onClick: () =>
            openTaskEditorSheet({
              task,
              categories,
              pushBackInterceptor,
              onSaved: refresh,
            }),
        },
        [
          createEl('span', { className: 'task-card__title', text: task.title }),
          task.description
            ? createEl('span', { className: 't-caption', text: task.description })
            : null,
          createEl('div', { className: 'task-card__meta' }, metaBadges),
        ]
      );

      const deleteBtn = createEl(
        'button',
        {
          type: 'button',
          className: 'icon-btn',
          'aria-label': `Delete "${task.title}"`,
          onClick: async () => {
            const confirmed = await openConfirmDialog({
              title: 'Delete Task?',
              message: `"${task.title}" will be permanently removed.`,
              confirmLabel: 'Delete',
              cancelLabel: 'Cancel',
              danger: true,
              pushBackInterceptor,
            });
            if (!confirmed) return;
            await taskService.deleteTask(task.id);
            showToast({ message: 'Task deleted.', variant: 'info' });
            await refresh();
          },
        },
        [createIcon('trash', 18)]
      );

      listEl.append(
        createEl(
          'article',
          {
            className: `task-card task-card--p-${task.priority || 'medium'} ${isDone ? 'task-card--done' : ''} ${overdue ? 'task-card--overdue' : ''}`,
          },
          [checkBtn, bodyBtn, deleteBtn]
        )
      );
    }
  }

  function renderTaskHero() {
    const todayKey = toLocalDateKey();
    const doneCount = allTasks.filter((t) => t.status === 'done').length;
    const pendingCount = allTasks.filter((t) => t.status !== 'done').length;
    const overdueCount = allTasks.filter((t) => isTaskOverdue(t, todayKey)).length;

    clearEl(taskHeroEl);
    taskHeroEl.append(
      createEl('div', { className: 'mod-card-head' }, [
        createEl('div', { className: 'mod-card-head__left' }, [
          createEl('span', { className: 'mod-icon-box mod-icon-box--task', 'aria-hidden': 'true' }, [
            createIcon('checkSquare', 17),
          ]),
          createEl('div', { className: 'mod-card-head__text' }, [
            createEl('span', { className: 'mod-card-head__title', text: 'Tasks Overview' }),
            createEl('span', {
              className: 'mod-card-head__sub',
              style: 'color: var(--accent-task-strong);',
              text: overdueCount > 0 ? `${overdueCount} overdue · stay on top` : 'Everything on schedule',
            }),
          ]),
        ]),
      ]),
      createEl('div', { className: 'stat-grid' }, [
        createEl('div', { className: 'mod-stat mod-stat--task' }, [
          createEl('span', { className: 'stat-tile__val', text: String(doneCount) }),
          createEl('span', { className: 't-micro', text: 'Done' }),
        ]),
        createEl('div', { className: 'mod-stat mod-stat--task' }, [
          createEl('span', { className: 'stat-tile__val', text: String(pendingCount) }),
          createEl('span', { className: 't-micro', text: 'Pending' }),
        ]),
        createEl('div', { className: `mod-stat ${overdueCount > 0 ? 'mod-stat--danger' : 'mod-stat--task'}` }, [
          createEl('span', { className: 'stat-tile__val', text: String(overdueCount) }),
          createEl('span', { className: 't-micro', text: 'Overdue' }),
        ]),
      ])
    );
  }

  async function refresh() {
    allTasks = await taskService.listTasks();
    renderTaskHero();
    renderCategoryChips();
    renderList();
  }

  renderTabs();
  await refresh();

  const unsubQuick = onEvent('ui:quick-add-task', openNewTask);
  const unsubRestore = onEvent('backup:restored', refresh);

  return {
    unmount() {
      unsubQuick();
      unsubRestore();
    },
  };
}
