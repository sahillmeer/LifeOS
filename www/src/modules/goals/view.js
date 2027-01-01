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
  goalService,
  groupMilestonesByGoal,
  isGoalOverdue,
  queryGoals,
} from './service.js';
import {
  goalLinkService,
  groupLinksByGoal,
  resolveGoalLinks,
} from './link-service.js';
import { createGoalLinkTypePill, openLinkActivitySheet } from './link-sheet.js';
import { openProgressSettingsSheet } from './progress-sheet.js';
import { taskService } from '../tasks/service.js';
import { habitService } from '../habits/service.js';
import { studyService } from '../study/service.js';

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

const SOURCE_LABELS = Object.freeze({
  manual: 'Manual',
  milestones: 'Milestones',
  tasks: 'Linked Tasks',
  habits: 'Linked Habits',
  study: 'Linked Study Time',
});

function formatGoalPct(progress) {
  if (progress.percentage === null || progress.percentage === undefined) return '—';
  if (progress.mode === 'habits' && !progress.isFiniteGoal) {
    return `${progress.percentage}% consistency`;
  }
  return `${progress.percentage}%`;
}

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
function openGoalDetailSheet({ goalId, pushBackInterceptor, onEvent, onChanged }) {
  const container = createEl('div', { className: 'stack-md' });
  let sheet = { close: () => {} };
  let isClosed = false;
  let renderSeq = 0;

  async function renderDetail() {
    const seq = ++renderSeq;
    const todayKey = toLocalDateKey();
    const [tasks, habits, habitLogs, studySessions, allLinks] = await Promise.all([
      taskService.listTasks(),
      habitService.listHabits({ includeArchived: true }),
      habitService.listAllLogs(),
      studyService.listSessions(),
      goalLinkService.listAllLinks(),
    ]);

    const detail = await goalService.getGoalDetail(goalId, {
      tasks,
      habits,
      habitLogs,
      studySessions,
      todayKey,
    });

    if (isClosed || seq !== renderSeq) return;
    if (!detail) {
      sheet.close();
      return;
    }

    const { goal, milestones, links, progress } = detail;
    const overdue = isGoalOverdue(goal, todayKey);
    const barWidth = progress.barPercentage ?? (progress.percentage ?? 0);
    const pctText = formatGoalPct(progress);
    const showReadyCue =
      goal.status === 'active' &&
      progress.isFiniteGoal &&
      progress.percentage === 100;

    const heading = container.closest('.bottom-sheet')?.querySelector('h2');
    if (heading && goal.title) heading.textContent = goal.title;

    clearEl(container);

    const openProgressSheet = () => {
      openProgressSettingsSheet({
        goal,
        milestones,
        pushBackInterceptor,
        onSave: async (patch) => {
          await goalService.updateGoal(goal.id, patch);
          showToast({ message: 'Progress settings updated.', variant: 'success', duration: 1800 });
          await renderDetail();
          await onChanged();
        },
      });
    };

    const openLinkerSheet = () => {
      const hadLinkedTasks = links.some((l) => l.itemType === 'task');
      const currentMode = progress.mode;
      const currentLabel = SOURCE_LABELS[currentMode] || 'Manual';

      openLinkActivitySheet({
        goal,
        allLinks,
        tasks,
        habits,
        habitLogs,
        studySessions,
        pushBackInterceptor,
        onLink: async ({ itemType, itemId }) => {
          await goalLinkService.linkItem(goal.id, itemType, itemId);
          showToast({ message: 'Activity linked to goal.', variant: 'success', duration: 1800 });
          await renderDetail();
          await onChanged();
        },
        onAfterLink: async ({ itemType }) => {
          if (isClosed || itemType !== 'task' || hadLinkedTasks || currentMode === 'tasks') {
            return;
          }
          const shouldSwitch = await openConfirmDialog({
            title: 'Use Linked Tasks for Progress?',
            message: `This goal currently tracks progress using ${currentLabel}. Switch to Linked Tasks so completing linked tasks updates the goal percentage?`,
            confirmLabel: 'Switch to Linked Tasks',
            cancelLabel: `Keep ${currentLabel}`,
            pushBackInterceptor,
          });
          if (!shouldSwitch || isClosed) return;
          await goalService.updateGoal(goal.id, { progressSource: 'tasks' });
          showToast({ message: 'Progress source set to Linked Tasks.', variant: 'success', duration: 2000 });
          await renderDetail();
          await onChanged();
        },
      });
    };

    const linkedTaskCount = links.filter((l) => l.itemType === 'task').length;

    // Header & status badges
    const badges = [
      createEl('div', { className: 'row-center', style: 'gap:6px;flex-wrap:wrap;' }, [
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
      ]),
    ];

    const dateLine = goal.targetDate
      ? `Started ${formatRelativeDateKey(goal.startDate, todayKey)} · Target ${formatRelativeDateKey(goal.targetDate, todayKey)}`
      : `Started ${formatRelativeDateKey(goal.startDate, todayKey)} · Open-ended`;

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
            text: progress.metricLabel || SOURCE_LABELS[progress.mode],
          }),
          createEl('span', { className: 't-heading t-num', text: pctText }),
        ]),
        createEl('div', { className: 'progress-track' }, [
          createEl('div', { className: 'progress-fill progress-fill--goal', style: `width: ${barWidth}%` }),
        ]),
        showReadyCue
          ? createEl('span', {
              className: 't-micro',
              style: 'color: var(--accent-success); font-weight: 600;',
              text: '100% · Ready to mark complete',
            })
          : null,
      ].filter(Boolean)),
      createEl('div', { className: 'row-between source-bar' }, [
        createEl('div', { className: 'row-center', style: 'gap:6px;min-width:0;' }, [
          createEl('span', { className: 't-micro', text: 'Progress source:' }),
          createEl('span', {
            className: 'badge badge--primary',
            text: SOURCE_LABELS[progress.mode] || 'Manual',
          }),
        ]),
        createEl('button', {
          type: 'button',
          className: 'section-link',
          style: 'min-height:32px;',
          onClick: openProgressSheet,
        }, [createIcon('sliders', 14), 'Change']),
      ]),
    ].filter(Boolean));

    container.append(summaryCard);

    if (linkedTaskCount > 0 && progress.mode !== 'tasks') {
      const currentLabel = SOURCE_LABELS[progress.mode] || 'Manual';
      container.append(
        createEl('div', { className: 'source-hint' }, [
          createEl('span', {
            className: 't-micro',
            text: `${formatCount(linkedTaskCount, 'linked task')} ${linkedTaskCount === 1 ? 'is' : 'are'} context only while ${currentLabel} is active.`,
          }),
          createEl('button', {
            type: 'button',
            className: 'carryover-item__btn',
            text: 'Use Linked Tasks',
            onClick: async () => {
              await goalService.updateGoal(goal.id, { progressSource: 'tasks' });
              showToast({ message: 'Progress source set to Linked Tasks.', variant: 'success', duration: 2000 });
              await renderDetail();
              await onChanged();
            },
          }),
        ])
      );
    }

    // Inline active-source quick control / transparency note
    if (progress.mode === 'manual') {
      const rangeInput = createEl('input', {
        type: 'range',
        min: '0',
        max: '100',
        value: String(progress.percentage ?? 0),
        'aria-label': 'Manual goal progress slider',
        style: 'width: 100%; accent-color: var(--accent-primary);',
      });
      const numInput = createEl('input', {
        type: 'number',
        className: 'input',
        min: '0',
        max: '100',
        value: String(progress.percentage ?? 0),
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
    } else if (progress.mode === 'tasks' || progress.mode === 'habits' || progress.mode === 'study') {
      const notes = [];
      if (progress.mode === 'habits' && progress.isFiniteGoal && progress.scheduledOccurrences > 0) {
        notes.push(`${progress.completedOccurrences}/${progress.scheduledSoFar} scheduled so far`);
      }
      if (progress.mode === 'habits' && !progress.isFiniteGoal) {
        notes.push('Open-ended consistency to date');
      }
      if (progress.mode === 'study' && progress.preGoalExcludedCount > 0) {
        notes.push(`${progress.preGoalExcludedCount} pre-start excluded`);
      }
      if (progress.mode === 'study' && progress.futureExcludedCount > 0) {
        notes.push(`${progress.futureExcludedCount} future excluded`);
      }
      if (progress.excludedCount > 0) {
        notes.push(`${progress.excludedCount} unavailable/archived excluded`);
      }

      if (notes.length > 0 || (progress.mode === 'study' && progress.targetMinutes === null)) {
        container.append(
          createEl('div', { className: 'row-between', style: 'padding:0 2px;' }, [
            createEl('span', {
              className: 't-micro',
              text: notes.join(' · ') || 'Set an explicit study target to calculate percentage.',
            }),
            progress.mode === 'study' && progress.targetMinutes === null
              ? createEl('button', {
                  type: 'button',
                  className: 'section-link',
                  text: 'Set target',
                  onClick: openProgressSheet,
                })
              : null,
          ].filter(Boolean))
        );
      }
    }

    // Milestones section (kept intact; adding 1st milestone on legacy goal still switches to milestone mode)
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
          text:
            milestones.length > 0
              ? `${formatCount(milestones.length, 'step')}${progress.mode !== 'milestones' ? ' · Context' : ''}`
              : 'Optional',
        }),
      ]),
      addMsForm,
    ]);

    if (milestones.length === 0) {
      msSection.append(
        createEl('p', {
          className: 't-micro',
          text:
            progress.mode === 'milestones'
              ? 'Add milestones to calculate completion.'
              : 'Optional steps for this goal. Switch source in Progress to track by milestones.',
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

    // Compact Linked Activities section
    const resolvedLinks = resolveGoalLinks({
      goal,
      links,
      tasks,
      habits,
      habitLogs,
      studySessions,
      activeSource: progress.mode,
      todayKey,
    });

    const linksHeader = createEl('div', { className: 'row-between' }, [
      createEl('div', { className: 'section-head__title-wrap' }, [
        createEl('span', { className: 't-heading', text: 'Linked Activities' }),
        links.length > 0
          ? createEl('span', { className: 'section-head__count', text: String(links.length) })
          : null,
      ]),
      createEl('button', {
        type: 'button',
        className: 'chip',
        style: 'min-height:34px;padding:0 12px;font-size:var(--text-xs);',
        onClick: openLinkerSheet,
      }, [createIcon('plus', 14), 'Link']),
    ]);

    const linksSection = createEl('div', { className: 'stack-xs' }, [linksHeader]);

    if (resolvedLinks.length === 0) {
      linksSection.append(
        createEl('p', {
          className: 't-micro',
          text: 'Link existing tasks, habits, or study sessions as context or to drive progress.',
        })
      );
    } else {
      const linkList = createEl('div', { className: 'stack-xs' });
      for (const item of resolvedLinks) {
        const isUnavailable = item.state === 'missing' || item.state === 'archived';
        const contextOnly = !item.typeMatchesSource && !isUnavailable;
        const statusCls = item.completed
          ? 'picker-item__status--done'
          : item.overdue || item.exclusionReason === 'future'
            ? 'picker-item__status--overdue'
            : '';

        linkList.append(
          createEl(
            'div',
            { className: `linked-row ${isUnavailable ? 'linked-row--unavailable' : ''}` },
            [
              createEl('div', { className: 'picker-item__body' }, [
                createEl('span', {
                  className: `picker-item__title ${item.completed ? 'linked-row__title--done' : ''}`,
                  text: item.title,
                }),
                createEl('div', { className: 'picker-item__meta' }, [
                  createGoalLinkTypePill(item.itemType, item.typeLabel),
                  item.subtitle ? createEl('span', { text: item.subtitle }) : null,
                  contextOnly ? createEl('span', { text: '· Context' }) : null,
                ].filter(Boolean)),
              ]),
              createEl('span', {
                className: `picker-item__status ${statusCls}`,
                text: item.statusLabel,
              }),
              createEl('button', {
                type: 'button',
                className: 'icon-btn linked-row__unlink',
                'aria-label': `Unlink "${item.title}"`,
                onClick: async () => {
                  await goalLinkService.unlinkItem(item.id);
                  showToast({ message: 'Unlinked from goal.', variant: 'info', duration: 1600 });
                  await renderDetail();
                  await onChanged();
                },
              }, [createIcon('x', 16)]),
            ]
          )
        );
      }
      linksSection.append(linkList);
    }

    container.append(createEl('hr', { className: 'divider' }), linksSection);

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

  const detailUnsubs = typeof onEvent === 'function'
    ? [
        onEvent('tasks:changed', renderDetail),
        onEvent('habits:changed', renderDetail),
        onEvent('study:changed', renderDetail),
        onEvent('goals:changed', renderDetail),
        onEvent('goalLinks:changed', renderDetail),
        onEvent('backup:restored', renderDetail),
      ]
    : [];

  sheet = openBottomSheet({
    title: 'Goal Details',
    content: container,
    pushBackInterceptor,
    onClose: () => {
      isClosed = true;
      for (const unsub of detailUnsubs) unsub();
    },
  });

  renderDetail();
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

  let isDisposed = false;
  let renderSeq = 0;

  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  const openNewGoal = () =>
    openGoalEditorSheet({
      goal: null,
      pushBackInterceptor,
      onSaved: render,
    });

  async function render() {
    const seq = ++renderSeq;
    const todayKey = toLocalDateKey();
    const [goals, milestones, links, tasks, habits, habitLogs, studySessions] = await Promise.all([
      goalService.listGoals(),
      goalService.listAllMilestones(),
      goalLinkService.listAllLinks(),
      taskService.listTasks(),
      habitService.listHabits({ includeArchived: true }),
      habitService.listAllLogs(),
      studyService.listSessions(),
    ]);

    if (isDisposed || seq !== renderSeq) return;

    const msByGoal = groupMilestonesByGoal(milestones);
    const linksByGoal = groupLinksByGoal(links);
    const items = queryGoals(goals, msByGoal, {
      ...state,
      todayKey,
      linksByGoal,
      tasks,
      habits,
      habitLogs,
      studySessions,
    });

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

    // Compact Amber Goals Summary Hero (Level 1)
    const activeGoalsList = goals.filter((g) => g.status === 'active');
    const allActiveScored = queryGoals(activeGoalsList, msByGoal, {
      view: 'active',
      todayKey,
      linksByGoal,
      tasks,
      habits,
      habitLogs,
      studySessions,
    });
    const numericActive = allActiveScored.filter((i) => i.progress.percentage !== null);
    const avgPct =
      numericActive.length > 0
        ? Math.round(numericActive.reduce((s, i) => s + i.progress.percentage, 0) / numericActive.length)
        : null;
    const totalLinked = links.length;

    const goalsHero = createEl('section', { className: 'mod-hero mod-hero--goals', 'aria-label': 'Goals summary' }, [
      createEl('div', { className: 'mod-card-head' }, [
        createEl('div', { className: 'mod-card-head__left' }, [
          createEl('span', { className: 'mod-icon-box mod-icon-box--goal', 'aria-hidden': 'true' }, [
            createIcon('target', 17),
          ]),
          createEl('div', { className: 'mod-card-head__text' }, [
            createEl('span', { className: 'mod-card-head__title', text: 'Goals & Progress' }),
            createEl('span', {
              className: 'mod-card-head__sub',
              style: 'color: var(--accent-goal-strong);',
              text: avgPct !== null ? `${avgPct}% average across active goals` : 'Link activities or set targets',
            }),
          ]),
        ]),
      ]),
      createEl('div', { className: 'stat-grid' }, [
        createEl('div', { className: 'mod-stat mod-stat--goal' }, [
          createEl('span', { className: 'stat-tile__val', text: String(activeGoalsList.length) }),
          createEl('span', { className: 't-micro', text: 'Active' }),
        ]),
        createEl('div', { className: 'mod-stat mod-stat--goal' }, [
          createEl('span', { className: 'stat-tile__val', text: avgPct !== null ? `${avgPct}%` : '—' }),
          createEl('span', { className: 't-micro', text: 'Average' }),
        ]),
        createEl('div', { className: 'mod-stat mod-stat--goal' }, [
          createEl('span', { className: 'stat-tile__val', text: String(totalLinked) }),
          createEl('span', { className: 't-micro', text: 'Linked' }),
        ]),
      ]),
    ]);

    root.append(goalsHero, tabsEl, catRow, sortRow);

    if (items.length === 0) {
      const emptyMeta = {
        active: {
          title: 'No active goals',
          description: 'Set a clear target with milestones, manual percentage, or linked activities.',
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
    for (const { goal, links: goalLinks, progress, overdue } of items) {
      const pctText = formatGoalPct(progress);
      const barWidth = progress.barPercentage ?? (progress.percentage ?? 0);
      const card = createEl(
        'button',
        {
          type: 'button',
          className: `card card--interactive card--goal stack-sm ${overdue ? 'task-card--overdue' : ''}`,
          onClick: () =>
            openGoalDetailSheet({
              goalId: goal.id,
              pushBackInterceptor,
              onEvent,
              onChanged: render,
            }),
        },
        [
          createEl('div', { className: 'row-between' }, [
            createEl('span', { className: 'task-card__title', text: goal.title }),
            createEl('span', {
              className: 't-heading t-num',
              style: 'color: var(--accent-goal-strong);',
              text: pctText,
            }),
          ]),
          goal.description
            ? createEl('span', { className: 't-caption', text: goal.description })
            : null,
          createEl('div', { className: 'progress-track' }, [
            createEl('div', {
              className: 'progress-fill progress-fill--goal',
              style: `width: ${barWidth}%`,
            }),
          ]),
          createEl('div', { className: 'task-card__meta' }, [
            createEl('span', { className: 'badge badge--neutral', text: goal.category }),
            createEl('span', {
              className: 'badge badge--goal',
              text: progress.metricLabel || SOURCE_LABELS[progress.mode] || 'Manual progress',
            }),
            goalLinks.length > 0 && (progress.mode === 'manual' || progress.mode === 'milestones')
              ? createEl('span', {
                  className: 'badge badge--neutral',
                  text: `${goalLinks.length} linked`,
                })
              : null,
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
          ].filter(Boolean)),
        ].filter(Boolean)
      );
      listEl.append(card);
    }

    root.append(listEl);
  }

  await render();

  const unsubs = [
    onEvent('ui:quick-add-goal', openNewGoal),
    onEvent('goals:changed', render),
    onEvent('goalLinks:changed', render),
    onEvent('tasks:changed', render),
    onEvent('habits:changed', render),
    onEvent('study:changed', render),
    onEvent('backup:restored', render),
  ];

  return {
    unmount() {
      isDisposed = true;
      for (const unsub of unsubs) unsub();
    },
  };
}
