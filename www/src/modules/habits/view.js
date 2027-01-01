/**
 * LifeOS Habits UI View
 *
 * Daily check-ins, undo support, schedule configuration, streak highlights,
 * weekly/monthly percentages, and GitHub-style activity heatmap.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import {
  getRecentDateKeys,
  getWeekdayFromDateKey,
  getWeekdayLabel,
  toLocalDateKey,
} from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openBottomSheet } from '../../shared/ui/bottom-sheet.js';
import { openConfirmDialog } from '../../shared/ui/dialog.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { showToast } from '../../shared/ui/toast.js';
import { settingsService } from '../settings/service.js';
import {
  buildHeatmapCells,
  calculateHabitStats,
  formatScheduleLabel,
  groupLogsByHabit,
  habitService,
  isHabitScheduledOnDate,
} from './service.js';

/**
 * Renders a reusable GitHub-style heatmap grid element.
 * @param {ReturnType<typeof buildHeatmapCells>} cells
 * @param {string} ariaLabel
 * @returns {HTMLElement}
 */
export function renderHeatmapElement(cells, ariaLabel) {
  const grid = createEl('div', {
    className: 'heatmap-grid',
    role: 'img',
    'aria-label': ariaLabel,
  });

  for (const cell of cells) {
    let levelClass = '';
    if (cell.isFuture) {
      levelClass = 'heatmap-cell--future';
    } else if (cell.scheduled === 0) {
      levelClass = 'heatmap-cell--unscheduled';
    } else if (cell.level > 0) {
      levelClass = `heatmap-cell--l${cell.level}`;
    }

    grid.append(
      createEl('span', {
        className: `heatmap-cell ${levelClass} ${cell.isToday ? 'heatmap-cell--today' : ''}`,
        title: cell.isFuture
          ? cell.dateKey
          : `${cell.dateKey}: ${cell.completed}/${cell.scheduled} completed`,
      })
    );
  }

  return createEl('div', { className: 'stack-xs' }, [
    createEl('div', { className: 'heatmap-scroll' }, [grid]),
    createEl('div', { className: 'heatmap-legend' }, [
      createEl('span', { className: 't-micro', text: 'Less' }),
      createEl('span', { className: 'heatmap-cell' }),
      createEl('span', { className: 'heatmap-cell heatmap-cell--l1' }),
      createEl('span', { className: 'heatmap-cell heatmap-cell--l2' }),
      createEl('span', { className: 'heatmap-cell heatmap-cell--l3' }),
      createEl('span', { className: 'heatmap-cell heatmap-cell--l4' }),
      createEl('span', { className: 't-micro', text: 'More' }),
    ]),
  ]);
}

/**
 * Opens Create / Edit Habit bottom sheet.
 *
 * @param {Object} options
 * @param {import('./service.js').HabitRecord | null} [options.habit=null]
 * @param {(handler: () => boolean) => () => void} options.pushBackInterceptor
 * @param {() => Promise<void>} options.onSaved
 */
export function openHabitEditorSheet({ habit = null, pushBackInterceptor, onSaved }) {
  const isEdit = Boolean(habit);
  let scheduleType = habit?.scheduleType ?? 'daily';
  const selectedDays = new Set(
    habit?.scheduleType === 'weekdays' ? habit.weekdays : [1, 2, 3, 4, 5]
  );

  const nameInput = createEl('input', {
    type: 'text',
    className: 'input',
    placeholder: 'e.g. Read 20 pages, Morning walk',
    value: habit?.name ?? '',
    maxlength: 80,
    required: true,
  });

  const descInput = createEl('textarea', {
    className: 'textarea',
    placeholder: 'Optional cue or target…',
    maxlength: 300,
  });
  descInput.value = habit?.description ?? '';

  const scheduleChips = createEl('div', { className: 'chip-grid' });
  const weekdayWrap = createEl('div', { className: 'field' });
  const weekdayGrid = createEl('div', { className: 'weekday-grid' });

  weekdayWrap.append(
    createEl('span', { className: 'field__label', text: 'Repeat on' }),
    weekdayGrid
  );

  const drawScheduleControls = () => {
    clearEl(scheduleChips);
    for (const opt of [
      { id: 'daily', label: 'Daily' },
      { id: 'weekdays', label: 'Selected days' },
    ]) {
      scheduleChips.append(
        createEl('button', {
          type: 'button',
          className: `chip ${scheduleType === opt.id ? 'is-active' : ''}`,
          text: opt.label,
          onClick: () => {
            scheduleType = opt.id;
            drawScheduleControls();
          },
        })
      );
    }

    weekdayWrap.style.display = scheduleType === 'weekdays' ? 'flex' : 'none';
    clearEl(weekdayGrid);
    for (let day = 0; day < 7; day += 1) {
      const selected = selectedDays.has(day);
      weekdayGrid.append(
        createEl('button', {
          type: 'button',
          className: `weekday-pill ${selected ? 'is-selected' : ''}`,
          'aria-pressed': selected ? 'true' : 'false',
          'aria-label': getWeekdayLabel(day, 'short'),
          text: getWeekdayLabel(day, 'narrow'),
          onClick: () => {
            if (selectedDays.has(day)) {
              selectedDays.delete(day);
            } else {
              selectedDays.add(day);
            }
            drawScheduleControls();
          },
        })
      );
    }
  };
  drawScheduleControls();

  const form = createEl('form', { className: 'stack-md' }, [
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Habit Name' }),
      nameInput,
    ]),
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Description (optional)' }),
      descInput,
    ]),
    createEl('div', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Schedule' }),
      scheduleChips,
    ]),
    weekdayWrap,
    createEl('button', {
      type: 'submit',
      className: 'btn btn--primary btn--block',
      text: isEdit ? 'Save Habit' : 'Create Habit',
    }),
  ]);

  let sheet = { close: () => {} };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const payload = {
        name: nameInput.value,
        description: descInput.value,
        scheduleType,
        weekdays: Array.from(selectedDays),
      };
      if (isEdit && habit) {
        await habitService.updateHabit(habit.id, payload);
        showToast({ message: 'Habit updated.', variant: 'success' });
      } else {
        await habitService.createHabit(payload);
        showToast({ message: 'Habit created.', variant: 'success' });
      }
      sheet.close();
      await onSaved();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Unable to save habit.',
        variant: 'error',
      });
    }
  });

  sheet = openBottomSheet({
    title: isEdit ? 'Edit Habit' : 'New Habit',
    content: form,
    pushBackInterceptor,
  });

  setTimeout(() => nameInput.focus(), 60);
}

/**
 * Opens a habit detail & 12-week history bottom sheet with archive & delete controls.
 */
function openHabitDetailSheet({ habit, logSet, todayKey, pushBackInterceptor, onChanged }) {
  const stats = calculateHabitStats(habit, logSet, todayKey);
  const cells = buildHeatmapCells({
    habits: [habit],
    logsByHabitId: new Map([[habit.id, logSet]]),
    todayKey,
    weeks: 12,
  });

  let sheet = { close: () => {} };

  const statGrid = createEl('div', { className: 'stat-grid' }, [
    createEl('div', { className: 'stat-tile' }, [
      createEl('span', { className: 'stat-tile__val', text: `${stats.currentStreak}d` }),
      createEl('span', { className: 't-micro', text: 'Current streak' }),
    ]),
    createEl('div', { className: 'stat-tile' }, [
      createEl('span', { className: 'stat-tile__val', text: `${stats.longestStreak}d` }),
      createEl('span', { className: 't-micro', text: 'Best streak' }),
    ]),
    createEl('div', { className: 'stat-tile' }, [
      createEl('span', { className: 'stat-tile__val', text: `${stats.completionRate}%` }),
      createEl('span', { className: 't-micro', text: 'All-time rate' }),
    ]),
  ]);

  const periodCard = createEl('div', { className: 'card stack-xs' }, [
    createEl('div', { className: 'row-between' }, [
      createEl('span', { className: 't-caption', text: 'Last 7 days' }),
      createEl('span', {
        className: 't-body t-num',
        text: `${stats.weeklyCompleted}/${stats.weeklyScheduled} (${stats.weeklyRate}%)`,
      }),
    ]),
    createEl('div', { className: 'row-between' }, [
      createEl('span', { className: 't-caption', text: 'Last 30 days' }),
      createEl('span', {
        className: 't-body t-num',
        text: `${stats.monthlyCompleted}/${stats.monthlyScheduled} (${stats.monthlyRate}%)`,
      }),
    ]),
  ]);

  const heatmapCard = createEl('div', { className: 'card stack-sm' }, [
    createEl('div', { className: 'row-between' }, [
      createEl('span', { className: 't-heading', text: '12-Week Activity' }),
      createEl('span', { className: 't-micro', text: formatScheduleLabel(habit) }),
    ]),
    renderHeatmapElement(cells, `${habit.name} 12-week activity heatmap`),
  ]);

  const actions = createEl('div', { className: 'stack-sm' }, [
    createEl(
      'button',
      {
        type: 'button',
        className: 'btn btn--secondary btn--block',
        onClick: () => {
          sheet.close();
          openHabitEditorSheet({ habit, pushBackInterceptor, onSaved: onChanged });
        },
      },
      [createIcon('edit', 18), 'Edit Habit']
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'btn btn--secondary btn--block',
        onClick: async () => {
          const nextArchived = !habit.archived;
          await habitService.setHabitArchived(habit.id, nextArchived);
          sheet.close();
          showToast({
            message: nextArchived ? 'Habit archived.' : 'Habit restored.',
            variant: 'info',
          });
          await onChanged();
        },
      },
      [
        createIcon(habit.archived ? 'rotateCcw' : 'archive', 18),
        habit.archived ? 'Unarchive Habit' : 'Archive Habit',
      ]
    ),
    createEl(
      'button',
      {
        type: 'button',
        className: 'btn btn--danger btn--block',
        onClick: async () => {
          const confirmed = await openConfirmDialog({
            title: 'Delete Habit?',
            message: `Delete "${habit.name}" and all check-in history? This cannot be undone.`,
            confirmLabel: 'Delete Habit',
            cancelLabel: 'Cancel',
            danger: true,
            pushBackInterceptor,
          });
          if (!confirmed) return;
          await habitService.deleteHabit(habit.id);
          sheet.close();
          showToast({ message: 'Habit deleted.', variant: 'info' });
          await onChanged();
        },
      },
      [createIcon('trash', 18), 'Delete Habit']
    ),
  ]);

  sheet = openBottomSheet({
    title: habit.name,
    pushBackInterceptor,
    content: [
      habit.description ? createEl('p', { className: 't-caption', text: habit.description }) : null,
      statGrid,
      periodCard,
      heatmapCard,
      actions,
    ].filter(Boolean),
  });
}

/**
 * Renders the complete Habits module inside `container`.
 *
 * @param {HTMLElement} container
 * @param {Object} ctx
 * @param {(handler: () => boolean) => () => void} ctx.pushBackInterceptor
 * @param {(event: string, handler: Function) => () => void} ctx.onEvent
 */
export async function mountHabitsView(container, { pushBackInterceptor, onEvent }) {
  let showArchived = false;
  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  const openNewHabit = () =>
    openHabitEditorSheet({
      habit: null,
      pushBackInterceptor,
      onSaved: render,
    });

  async function render() {
    const todayKey = toLocalDateKey();
    const [allHabits, allLogs, prefs] = await Promise.all([
      habitService.listHabits({ includeArchived: true }),
      habitService.listAllLogs(),
      settingsService.getPreferences(),
    ]);

    const logsByHabit = groupLogsByHabit(allLogs);
    const activeHabits = allHabits.filter((h) => !h.archived);
    const archivedHabits = allHabits.filter((h) => h.archived);
    const visibleHabits = showArchived ? archivedHabits : activeHabits;

    clearEl(root);

    // Filter tabs: Active vs Archived
    const topFilterRow = createEl('div', { className: 'row-between' }, [
      createEl('div', { className: 'chip-row' }, [
        createEl('button', {
          type: 'button',
          className: `chip ${!showArchived ? 'is-active' : ''}`,
          text: `Active (${activeHabits.length})`,
          onClick: () => {
            showArchived = false;
            render();
          },
        }),
        createEl('button', {
          type: 'button',
          className: `chip ${showArchived ? 'is-active' : ''}`,
          text: `Archived (${archivedHabits.length})`,
          onClick: () => {
            showArchived = true;
            render();
          },
        }),
      ]),
      createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary',
          onClick: openNewHabit,
        },
        [createIcon('plus', 18), 'Add']
      ),
    ]);

    root.append(topFilterRow);

    // Overview heatmap & summary when active habits exist
    if (!showArchived && activeHabits.length > 0) {
      let scheduledTodayCount = 0;
      let completedTodayCount = 0;
      let bestCurrentStreak = 0;
      let weeklyDoneSum = 0;
      let weeklySchedSum = 0;

      for (const h of activeHabits) {
        const set = logsByHabit.get(h.id) ?? new Set();
        const st = calculateHabitStats(h, set, todayKey);
        if (st.scheduledToday) {
          scheduledTodayCount += 1;
          if (st.completedToday) completedTodayCount += 1;
        }
        if (st.currentStreak > bestCurrentStreak) bestCurrentStreak = st.currentStreak;
        weeklyDoneSum += st.weeklyCompleted;
        weeklySchedSum += st.weeklyScheduled;
      }

      const weeklyPct = weeklySchedSum > 0 ? Math.round((weeklyDoneSum / weeklySchedSum) * 100) : 0;
      const cells = buildHeatmapCells({
        habits: activeHabits,
        logsByHabitId: logsByHabit,
        todayKey,
        weeks: 12,
        weekStartDay: prefs.weekStartDay,
      });

      const overviewCard = createEl('section', { className: 'mod-hero mod-hero--habits stack-sm' }, [
        createEl('div', { className: 'mod-card-head' }, [
          createEl('div', { className: 'mod-card-head__left' }, [
            createEl('span', { className: 'mod-icon-box mod-icon-box--habit', 'aria-hidden': 'true' }, [
              createIcon('repeat', 17),
            ]),
            createEl('div', { className: 'mod-card-head__text' }, [
              createEl('span', { className: 'mod-card-head__title', text: 'Consistency Heatmap' }),
              createEl('span', {
                className: 'mod-card-head__sub',
                style: 'color: var(--accent-habit-strong);',
                text: `${completedTodayCount}/${scheduledTodayCount} due today · ${weeklyPct}% 7-day rate`,
              }),
            ]),
          ]),
          createEl('span', { className: 'badge badge--warning' }, [
            createIcon('flame', 14),
            `${bestCurrentStreak}d best`,
          ]),
        ]),
        renderHeatmapElement(cells, '12-week habit consistency heatmap'),
      ]);

      root.append(overviewCard);
    }

    if (visibleHabits.length === 0) {
      root.append(
        createEmptyState({
          icon: 'repeat',
          title: showArchived ? 'No archived habits' : 'Build your first habit',
          description: showArchived
            ? 'Habits you archive keep their history and appear here.'
            : 'Track daily routines or specific weekdays with schedule-aware streaks.',
          action: showArchived
            ? null
            : createEl('button', {
                type: 'button',
                className: 'btn btn--primary',
                text: 'Create Habit',
                onClick: openNewHabit,
              }),
        })
      );
      return;
    }

    const recent7 = getRecentDateKeys(7, todayKey);
    const listWrap = createEl('div', { className: 'stack-sm' });

    for (const habit of visibleHabits) {
      const logSet = logsByHabit.get(habit.id) ?? new Set();
      const stats = calculateHabitStats(habit, logSet, todayKey);

      const checkBtn = createEl(
        'button',
        {
          type: 'button',
          className: `check-btn ${stats.completedToday ? 'is-checked' : ''}`,
          'aria-pressed': stats.completedToday ? 'true' : 'false',
          'aria-label': stats.completedToday
            ? `Undo today check-in for "${habit.name}"`
            : `Check in "${habit.name}" for today`,
          onClick: async () => {
            const checkedIn = await habitService.toggleCheckIn(habit.id, todayKey);
            showToast({
              message: checkedIn ? `Checked in "${habit.name}".` : `Check-in undone for "${habit.name}".`,
              variant: checkedIn ? 'success' : 'info',
              duration: 2000,
            });
            await render();
          },
        },
        [
          createEl('span', { className: 'check-btn__box' }, [
            stats.completedToday ? createIcon('check', 15) : null,
          ]),
        ]
      );

      const stripEl = createEl(
        'div',
        { className: 'habit-strip', 'aria-label': 'Last 7 days activity' },
        recent7.map((dKey) => {
          const scheduled = isHabitScheduledOnDate(habit, dKey) && dKey >= stats.effectiveStart;
          const done = logSet.has(dKey);
          const isToday = dKey === todayKey;
          let dotClass = 'habit-day__dot';
          if (done) dotClass += ' habit-day__dot--done';
          else if (!scheduled) dotClass += ' habit-day__dot--unscheduled';
          else if (!isToday) dotClass += ' habit-day__dot--missed';
          if (isToday) dotClass += ' habit-day__dot--today';

          return createEl('div', { className: 'habit-day' }, [
            createEl('span', { className: dotClass, title: dKey }),
            createEl('span', {
              className: 't-micro',
              text: getWeekdayLabel(getWeekdayFromDateKey(dKey), 'narrow'),
            }),
          ]);
        })
      );

      const headerBtn = createEl(
        'button',
        {
          type: 'button',
          className: 'task-card__body',
          onClick: () =>
            openHabitDetailSheet({
              habit,
              logSet,
              todayKey,
              pushBackInterceptor,
              onChanged: render,
            }),
        },
        [
          createEl('div', { className: 'row-between' }, [
            createEl('span', { className: 'task-card__title', text: habit.name }),
            createEl('span', {
              className: `badge ${stats.currentStreak > 0 ? 'badge--warning' : 'badge--neutral'}`,
              text: `${stats.currentStreak}d streak`,
            }),
          ]),
          habit.description
            ? createEl('span', { className: 't-caption', text: habit.description })
            : null,
          createEl('div', { className: 'task-card__meta' }, [
            createEl('span', { className: 'badge badge--neutral', text: formatScheduleLabel(habit) }),
            createEl('span', {
              className: 'badge badge--primary',
              text: `${stats.completionRate}% rate`,
            }),
            !stats.scheduledToday
              ? createEl('span', { className: 'badge badge--neutral', text: 'Rest day' })
              : null,
          ]),
        ]
      );

      listWrap.append(
        createEl('article', { className: 'card card--habit stack-sm' }, [
          createEl('div', { className: 'row-between', style: 'align-items: flex-start;' }, [
            checkBtn,
            headerBtn,
          ]),
          stripEl,
        ])
      );
    }

    root.append(
      createEl('div', { className: 'row-between' }, [
        createEl('span', { className: 't-heading', text: showArchived ? 'Archived Habits' : 'Habits' }),
        createEl('span', { className: 't-micro', text: formatCount(visibleHabits.length, 'habit') }),
      ]),
      listWrap
    );
  }

  await render();

  const unsubQuick = onEvent('ui:quick-add-habit', openNewHabit);
  const unsubRestore = onEvent('backup:restored', render);

  return {
    unmount() {
      unsubQuick();
      unsubRestore();
    },
  };
}
