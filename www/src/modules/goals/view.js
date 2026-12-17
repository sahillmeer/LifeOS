/**
 * LifeOS Goals & Milestones UI View
 *
 * Manages active, completed, and archived goals, milestone checklists,
 * manual vs. milestone-based progress, and goal detail bottom sheets.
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
  GOAL_CATEGORIES,
  computeGoalProgress,
  goalService,
  groupMilestonesByGoal,
  isGoalOverdue,
  queryGoals,
} from './service.js';

const VIEW_TABS = [
  { id: 'active', label: 'Active' },
  { id: 'completed', label: 'Completed' },
  { id: 'archived', label: 'Archived' },
];

const SORT_OPTIONS = [
  { id: 'updatedAt', label: 'Recent' },
  { id: 'targetDate', label: 'Target date' },
  { id: 'progress', label: 'Progress' },
];

/**
 * Opens the Create or Edit Goal bottom sheet.
 */
export function openGoalEditorSheet({ goal = null, pushBackInterceptor, onSaved }) {
  const isEdit = Boolean(goal);
  const todayKey = toLocalDateKey();
  let selectedCategory = goal?.category ?? 'Study';

  const titleInput = createEl('input', {
    type: 'text',
    className: 'input',
    placeholder: 'e.g. Complete Algorithms Course',
    value: goal?.title ?? '',
    maxlength: 100,
    required: true,
  });

  const descInput = createEl('textarea', {
    className: 'textarea',
    placeholder: 'Why does this goal matter?',
    maxlength: 500,
  });
  descInput.value = goal?.description ?? '';

  const startDateInput = createEl('input', {
    type: 'date',
    className: 'input',
    value: goal?.startDate ?? todayKey,
    required: true,
  });

  const targetDateInput = createEl('input', {
    type: 'date',
    className: 'input',
    value: goal?.targetDate ?? '',
  });

  const categoryChips = createEl('div', { className: 'chip-grid' });
  const renderCatChips = () => {
    clearEl(categoryChips);
    for (const cat of GOAL_CATEGORIES) {
      categoryChips.append(
        createEl('button', {
          type: 'button',
          className: `chip ${selectedCategory === cat ? 'is-active' : ''}`,
          text: cat,
          onClick: () => {
            selectedCategory = cat;
            renderCatChips();
          },
        })
      );
    }
  };
  renderCatChips();

  const manualInput = createEl('input', {
    type: 'number',
    className: 'input',
    min: '0',
    max: '100',
    value: String(goal?.manualProgress ?? 0),
  });

  const form = createEl('form', { className: 'stack-md' }, [
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Goal Title' }),
      titleInput,
    ]),
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Description (optional)' }),
      descInput,
    ]),
    createEl('div', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Category' }),
      categoryChips,
    ]),
    createEl('div', { className: 'grid-2' }, [
      createEl('label', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Start Date' }),
        startDateInput,
      ]),
      createEl('label', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Target Date' }),
        targetDateInput,
      ]),
    ]),
    !isEdit
      ? createEl('label', { className: 'field' }, [
          createEl('span', { className: 'field__label', text: 'Initial Progress (0–100%)' }),
          manualInput,
        ])
      : null,
    createEl('button', {
      type: 'submit',
      className: 'btn btn--primary btn--block',
      text: isEdit ? 'Save Goal' : 'Create Goal',
    }),
  ].filter(Boolean));

  let sheet = { close: () => {} };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const payload = {
        title: titleInput.value,
        description: descInput.value,
        category: selectedCategory,
        startDate: startDateInput.value,
        targetDate: targetDateInput.value,
        ...(isEdit ? {} : { manualProgress: manualInput.value }),
      };

      if (isEdit && goal) {
        await goalService.updateGoal(goal.id, payload);
        showToast({ message: 'Goal updated.', variant: 'success' });
      } else {
        await goalService.createGoal(payload);
        showToast({ message: 'Goal created.', variant: 'success' });
      }
      sheet.close();
      await onSaved();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Unable to save goal.',
        variant: 'error',
      });
    }
  });

  sheet = openBottomSheet({
    title: isEdit ? 'Edit Goal' : 'New Goal',
    content: form,
    pushBackInterceptor,
  });

  setTimeout(() => titleInput.focus(), 60);
}

/**
 * Opens the Goal Detail & Milestones bottom sheet.
 */
function openGoalDetailSheet({ goalId, pushBackInterceptor, onChanged }) {
  const container = createEl('div', { className: 'stack-md' });
  let sheet = { close: () => {} };

  async function renderDetail() {
    const detail = await goalService.getGoalDetail(goalId);
    if (!detail) {
      sheet.close();
      return;
    }

    const { goal, milestones, progress } = detail;
    const todayKey = toLocalDateKey();
    const overdue = isGoalOverdue(goal, todayKey);

    clearEl(container);

    // Header & status badges
    const badges = [
      createEl('span', { className: 'badge badge--neutral', text: goal.category }),
      createEl('span', {
        className: `badge ${
          goal.status === 'completed'
            ? 'badge--success'
            : overdue
              ? 'badge--danger'
              : goal.status === 'archived'
                ? 'badge--neutral'
                : 'badge--primary'
        }`,
        text: overdue
          ? `Overdue · ${formatRelativeDateKey(goal.targetDate, todayKey)}`
          : goal.status.charAt(0).toUpperCase() + goal.status.slice(1),
      }),
    ];

    const dateLine = goal.targetDate
      ? `Started ${formatRelativeDateKey(goal.startDate, todayKey)} · Target ${formatRelativeDateKey(goal.targetDate, todayKey)}`
      : `Started ${formatRelativeDateKey(goal.startDate, todayKey)} · No target date`;

    const summaryCard = createEl('div', { className: 'card card--elevated stack-sm' }, [
      createEl('div', { className: 'row-between' }, badges),
      goal.description
        ? createEl('p', { className: 't-caption', text: goal.description })
        : null,
      createEl('span', { className: 't-micro', text: dateLine }),
      createEl('div', { className: 'stack-xs' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('span', {
            className: 't-caption',
            text:
              progress.mode === 'milestones'
                ? `${progress.completedMilestones} completed · ${progress.remainingMilestones} remaining`
                : 'Manual progress',
          }),
          createEl('span', { className: 't-heading t-num', text: `${progress.percentage}%` }),
        ]),
        createEl('div', { className: 'progress-track' }, [
          createEl('div', { className: 'progress-fill', style: `width: ${progress.percentage}%` }),
        ]),
      ]),
    ].filter(Boolean));

    container.append(summaryCard);

    // Manual progress controls (only active when no milestones exist)
    if (progress.mode === 'manual') {
      const rangeInput = createEl('input', {
        type: 'range',
        min: '0',
        max: '100',
        value: String(progress.percentage),
        'aria-label': 'Manual goal progress slider',
        style: 'width: 100%; accent-color: var(--accent-primary);',
      });
      const numInput = createEl('input', {
        type: 'number',
        className: 'input',
        min: '0',
        max: '100',
        value: String(progress.percentage),
        'aria-label': 'Manual progress percentage',
      });

      rangeInput.addEventListener('input', () => {
        numInput.value = rangeInput.value;
      });
      numInput.addEventListener('input', () => {
        const val = Number(numInput.value);
        if (Number.isFinite(val) && val >= 0 && val <= 100) {
          rangeInput.value = String(Math.round(val));
        }
      });

      const manualForm = createEl('form', { className: 'card stack-sm' }, [
        createEl('span', { className: 'field__label', text: 'Update Manual Progress (0–100%)' }),
        rangeInput,
        createEl('div', { className: 'row-center' }, [
          createEl('div', { style: 'flex:1;' }, [numInput]),
          createEl('button', {
            type: 'submit',
            className: 'btn btn--primary',
            text: 'Save %',
          }),
        ]),
      ]);

      manualForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await goalService.updateGoal(goal.id, { manualProgress: numInput.value });
          showToast({ message: 'Goal progress updated.', variant: 'success' });
          await renderDetail();
          await onChanged();
        } catch (err) {
          showToast({
            message: err instanceof Error ? err.message : 'Invalid progress value.',
            variant: 'error',
          });
        }
      });

      container.append(manualForm);
    }

    // Milestones section (works in both modes; adding the 1st switches to milestone mode)
    const msInput = createEl('input', {
      type: 'text',
      className: 'input',
      placeholder: 'Add milestone step…',
      maxlength: 100,
    });
    const addMsForm = createEl('form', { className: 'row-center' }, [
      createEl('div', { style: 'flex:1;' }, [msInput]),
      createEl('button', { type: 'submit', className: 'btn btn--secondary', text: 'Add' }),
    ]);

    addMsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await goalService.addMilestone(goal.id, msInput.value);
        msInput.value = '';
        await renderDetail();
        await onChanged();
      } catch (err) {
        showToast({
          message: err instanceof Error ? err.message : 'Unable to add milestone.',
          variant: 'error',
        });
      }
    });

    const msSection = createEl('div', { className: 'stack-sm' }, [
      createEl('div', { className: 'row-between' }, [
        createEl('span', { className: 't-heading', text: 'Milestones' }),
        createEl('span', {
          className: 't-micro',
          text: milestones.length > 0 ? formatCount(milestones.length, 'step') : 'Optional',
        }),
      ]),
      addMsForm,
    ]);

    if (milestones.length === 0) {
      msSection.append(
        createEl('p', {
          className: 't-micro',
          text: 'Add milestones to calculate progress automatically, or keep using manual percentage.',
        })
      );
    } else {
      const msList = createEl('div', { className: 'stack-xs' });
      milestones.forEach((ms, index) => {
        const checkBtn = createEl(
          'button',
          {
            type: 'button',
            className: `check-btn ${ms.completed ? 'is-checked' : ''}`,
            'aria-pressed': ms.completed ? 'true' : 'false',
            'aria-label': ms.completed ? `Reopen "${ms.title}"` : `Complete "${ms.title}"`,
            onClick: async () => {
              await goalService.toggleMilestone(ms.id);
              await renderDetail();
              await onChanged();
            },
          },
          [createEl('span', { className: 'check-btn__box' }, [ms.completed ? createIcon('check', 15) : null])]
        );

        const editBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'task-card__body',
            onClick: () => openMilestoneRenameDialog(ms),
          },
          [createEl('span', { className: 'task-card__title', text: ms.title })]
        );

        const upBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            disabled: index === 0,
            'aria-label': `Move "${ms.title}" up`,
            onClick: async () => {
              await goalService.reorderMilestone(goal.id, ms.id, 'up');
              await renderDetail();
              await onChanged();
            },
          },
          [createIcon('arrowUp', 16)]
        );

        const downBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            disabled: index === milestones.length - 1,
            'aria-label': `Move "${ms.title}" down`,
            onClick: async () => {
              await goalService.reorderMilestone(goal.id, ms.id, 'down');
              await renderDetail();
              await onChanged();
            },
          },
          [createIcon('arrowDown', 16)]
        );

        const delBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'icon-btn',
            'aria-label': `Delete milestone "${ms.title}"`,
            onClick: async () => {
              await goalService.deleteMilestone(ms.id);
              await renderDetail();
              await onChanged();
            },
          },
          [createIcon('trash', 16)]
        );

        msList.append(
          createEl('div', { className: `task-card ${ms.completed ? 'task-card--done' : ''}` }, [
            checkBtn,
            editBtn,
            createEl('div', { className: 'row-center', style: 'gap:0;' }, [upBtn, downBtn, delBtn]),
          ])
        );
      });
      msSection.append(msList);
    }

    container.append(msSection);

    // Goal Lifecycle Actions
    const actionStack = createEl('div', { className: 'stack-sm' }, [
      createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary btn--block',
          onClick: () => {
            sheet.close();
            openGoalEditorSheet({
              goal,
              pushBackInterceptor,
              onSaved: onChanged,
            });
          },
        },
        [createIcon('edit', 18), 'Edit Goal Details']
      ),
    ]);

    if (goal.status === 'active') {
      actionStack.append(
        createEl(
          'button',
          {
            type: 'button',
            className: 'btn btn--primary btn--block',
            onClick: async () => {
              await goalService.setGoalStatus(goal.id, 'completed');
              showToast({ message: 'Goal marked completed.', variant: 'success' });
              await renderDetail();
              await onChanged();
            },
          },
          [createIcon('check', 18), 'Mark Completed']
        )
      );
    } else if (goal.status === 'completed') {
      actionStack.append(
        createEl(
          'button',
          {
            type: 'button',
            className: 'btn btn--secondary btn--block',
            onClick: async () => {
              await goalService.setGoalStatus(goal.id, 'active');
              showToast({ message: 'Goal reopened.', variant: 'info' });
              await renderDetail();
              await onChanged();
            },
          },
          [createIcon('rotateCcw', 18), 'Reopen Goal']
        )
      );
    }

    if (goal.status === 'archived') {
      actionStack.append(
        createEl(
          'button',
          {
            type: 'button',
            className: 'btn btn--primary btn--block',
            onClick: async () => {
              await goalService.restoreGoal(goal.id);
              showToast({ message: 'Goal restored.', variant: 'success' });
              await renderDetail();
              await onChanged();
            },
          },
          [createIcon('rotateCcw', 18), 'Restore Goal']
        )
      );
    } else {
      actionStack.append(
        createEl(
          'button',
          {
            type: 'button',
            className: 'btn btn--secondary btn--block',
            onClick: async () => {
              await goalService.setGoalStatus(goal.id, 'archived');
              showToast({ message: 'Goal archived.', variant: 'info' });
              await renderDetail();
              await onChanged();
            },
          },
          [createIcon('archive', 18), 'Archive Goal']
        )
      );
    }

    actionStack.append(
      createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--danger btn--block',
          onClick: async () => {
            const ok = await openConfirmDialog({
              title: 'Delete Goal?',
              message: `Permanently delete "${goal.title}" and its milestones? This cannot be undone.`,
              confirmLabel: 'Delete Goal',
              cancelLabel: 'Cancel',
              danger: true,
              pushBackInterceptor,
            });
            if (!ok) return;
            await goalService.deleteGoal(goal.id);
            sheet.close();
            showToast({ message: 'Goal deleted.', variant: 'info' });
            await onChanged();
          },
        },
        [createIcon('trash', 18), 'Delete Goal']
      )
    );

    container.append(createEl('hr', { className: 'divider' }), actionStack);
  }

  function openMilestoneRenameDialog(milestone) {
    let renameSheet = { close: () => {} };
    const input = createEl('input', {
      type: 'text',
      className: 'input',
      value: milestone.title,
      maxlength: 100,
      required: true,
    });
    const form = createEl('form', { className: 'stack-md' }, [
      createEl('label', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Milestone Title' }),
        input,
      ]),
      createEl('button', { type: 'submit', className: 'btn btn--primary btn--block', text: 'Save' }),
    ]);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await goalService.updateMilestone(milestone.id, { title: input.value });
        renameSheet.close();
        await renderDetail();
        await onChanged();
      } catch (err) {
        showToast({
          message: err instanceof Error ? err.message : 'Unable to rename milestone.',
          variant: 'error',
        });
      }
    });

    renameSheet = openBottomSheet({
      title: 'Edit Milestone',
      content: form,
      pushBackInterceptor,
    });
    setTimeout(() => input.focus(), 60);
  }

  const initialTitle = 'Goal Details';
  sheet = openBottomSheet({
    title: initialTitle,
    content: container,
    pushBackInterceptor,
  });

  renderDetail().then(() => {
    goalService.getGoalDetail(goalId).then((d) => {
      const heading = container.closest('.bottom-sheet')?.querySelector('h2');
      if (d?.goal?.title && heading) heading.textContent = d.goal.title;
    });
  });
}

/**
 * Mounts the Goals module into `container`.
 */
export async function mountGoalsView(container, { pushBackInterceptor, onEvent }) {
  const state = {
    view: /** @type {'active' | 'completed' | 'archived'} */ ('active'),
    category: 'all',
    sortBy: /** @type {'updatedAt' | 'targetDate' | 'progress'} */ ('updatedAt'),
  };

  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  const openNewGoal = () =>
    openGoalEditorSheet({
      goal: null,
      pushBackInterceptor,
      onSaved: render,
    });

  async function render() {
    const todayKey = toLocalDateKey();
    const [goals, milestones] = await Promise.all([
      goalService.listGoals(),
      goalService.listAllMilestones(),
    ]);
    const msByGoal = groupMilestonesByGoal(milestones);
    const items = queryGoals(goals, msByGoal, { ...state, todayKey });

    clearEl(root);

    // Status segmented tabs (3 columns)
    const tabsEl = createEl(
      'div',
      {
        className: 'segmented',
        style: 'grid-template-columns: repeat(3, minmax(0, 1fr));',
        role: 'tablist',
        'aria-label': 'Goal status views',
      },
      VIEW_TABS.map((tab) => {
        const count = goals.filter((g) => g.status === tab.id).length;
        const active = state.view === tab.id;
        return createEl('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': active ? 'true' : 'false',
          className: `segmented__btn ${active ? 'is-active' : ''}`,
          text: `${tab.label} (${count})`,
          onClick: () => {
            state.view = tab.id;
            render();
          },
        });
      })
    );

    // Category filter chips
    const catRow = createEl(
      'div',
      { className: 'chip-row', 'aria-label': 'Goal category filter' },
      ['all', ...GOAL_CATEGORIES].map((cat) =>
        createEl('button', {
          type: 'button',
          className: `chip ${state.category === cat ? 'is-active' : ''}`,
          text: cat === 'all' ? 'All categories' : cat,
          onClick: () => {
            state.category = cat;
            render();
          },
        })
      )
    );

    // Sort row + Add button
    const sortRow = createEl('div', { className: 'row-between' }, [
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
              render();
            },
          })
        )
      ),
      createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary',
          onClick: openNewGoal,
        },
        [createIcon('plus', 18), 'Goal']
      ),
    ]);

    root.append(tabsEl, catRow, sortRow);

    if (items.length === 0) {
      const emptyMeta = {
        active: {
          title: 'No active goals',
          description: 'Set a clear target with milestones or manual percentage tracking.',
        },
        completed: {
          title: 'No completed goals yet',
          description: 'Goals you finish will stay celebrated here.',
        },
        archived: {
          title: 'No archived goals',
          description: 'Archived goals are kept safely and can be restored anytime.',
        },
      }[state.view];

      root.append(
        createEmptyState({
          icon: 'target',
          title: state.category !== 'all' ? `No ${state.category} goals` : emptyMeta.title,
          description: emptyMeta.description,
          action:
            state.view === 'active'
              ? createEl('button', {
                  type: 'button',
                  className: 'btn btn--primary',
                  text: 'Create Goal',
                  onClick: openNewGoal,
                })
              : null,
        })
      );
      return;
    }

    const listEl = createEl('div', { className: 'stack-sm' });
    for (const { goal, progress, overdue } of items) {
      const card = createEl(
        'button',
        {
          type: 'button',
          className: `card card--interactive stack-sm ${overdue ? 'task-card--overdue' : ''}`,
          onClick: () =>
            openGoalDetailSheet({
              goalId: goal.id,
              pushBackInterceptor,
              onChanged: render,
            }),
        },
        [
          createEl('div', { className: 'row-between' }, [
            createEl('span', { className: 'task-card__title', text: goal.title }),
            createEl('span', {
              className: 't-heading t-num',
              text: `${progress.percentage}%`,
            }),
          ]),
          goal.description
            ? createEl('span', { className: 't-caption', text: goal.description })
            : null,
          createEl('div', { className: 'progress-track' }, [
            createEl('div', {
              className: 'progress-fill',
              style: `width: ${progress.percentage}%`,
            }),
          ]),
          createEl('div', { className: 'task-card__meta' }, [
            createEl('span', { className: 'badge badge--neutral', text: goal.category }),
            createEl('span', {
              className: 'badge badge--primary',
              text:
                progress.mode === 'milestones'
                  ? `${progress.completedMilestones}/${progress.totalMilestones} milestones`
                  : 'Manual progress',
            }),
            overdue
              ? createEl('span', {
                  className: 'badge badge--danger',
                  text: `Overdue · ${formatRelativeDateKey(goal.targetDate, todayKey)}`,
                })
              : goal.targetDate
                ? createEl('span', {
                    className: 'badge badge--neutral',
                    text: `Target · ${formatRelativeDateKey(goal.targetDate, todayKey)}`,
                  })
                : null,
          ]),
        ].filter(Boolean)
      );
      listEl.append(card);
    }

    root.append(listEl);
  }

  await render();

  const unsubQuick = onEvent('ui:quick-add-goal', openNewGoal);
  const unsubRestore = onEvent('backup:restored', render);

  return {
    unmount() {
      unsubQuick();
      unsubRestore();
    },
  };
}
