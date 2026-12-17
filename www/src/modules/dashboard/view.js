/**
 * LifeOS Dashboard UI View
 *
 * Personal daily overview aggregating live Tasks and Habits data
 * and refreshing automatically when records change elsewhere.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { formatRelativeDateKey } from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createIcon } from '../../shared/ui/icon.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { showToast } from '../../shared/ui/toast.js';
import { isTaskOverdue, taskService } from '../tasks/service.js';
import { habitService } from '../habits/service.js';
import { goalService } from '../goals/service.js';
import { settingsService } from '../settings/service.js';
import { buildDashboardSnapshot } from './service.js';

/**
 * Mounts the real Dashboard view into `container`.
 *
 * @param {HTMLElement} container
 * @param {Object} ctx
 * @param {(route: string) => void} ctx.navigate
 * @param {(event: string, handler: Function) => () => void} ctx.onEvent
 * @returns {Promise<{ unmount: () => void }>}
 */
export async function mountDashboardView(container, { navigate, onEvent }) {
  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  let isDisposed = false;

  async function render() {
    const [tasks, habits, habitLogs, goals, goalMilestones, prefs] = await Promise.all([
      taskService.listTasks(),
      habitService.listHabits({ includeArchived: false }),
      habitService.listAllLogs(),
      goalService.listGoals(),
      goalService.listAllMilestones(),
      settingsService.getPreferences(),
    ]);

    if (isDisposed) return;

    const snap = buildDashboardSnapshot({ tasks, habits, habitLogs, goals, goalMilestones });
    const sections = prefs.dashboardSections;
    clearEl(root);

    // 1. Hero Date & Daily Summary Card
    const heroBadges = [
      createEl('span', { className: 'badge badge--primary', text: snap.formattedDate }),
      snap.tasks.overdueCount > 0
        ? createEl('span', {
            className: 'badge badge--danger',
            text: `${snap.tasks.overdueCount} overdue`,
          })
        : createEl('span', { className: 'badge badge--success', text: 'On track' }),
    ];

    const summaryStats = createEl('div', { className: 'stat-grid' }, [
      createEl('div', { className: 'stat-tile' }, [
        createEl('span', {
          className: 'stat-tile__val',
          text: `${snap.tasks.completedTodayCount}`,
        }),
        createEl('span', { className: 't-micro', text: 'Done today' }),
      ]),
      createEl('div', { className: 'stat-tile' }, [
        createEl('span', {
          className: 'stat-tile__val',
          text: `${snap.tasks.pendingCount}`,
        }),
        createEl('span', { className: 't-micro', text: 'Pending tasks' }),
      ]),
      createEl('div', { className: 'stat-tile' }, [
        createEl('span', {
          className: 'stat-tile__val',
          text: `${snap.habits.doneTodayCount}/${snap.habits.scheduledTodayCount}`,
        }),
        createEl('span', { className: 't-micro', text: 'Habits today' }),
      ]),
    ]);

    const heroCard = createEl('section', { className: 'card card--elevated stack-sm' }, [
      createEl('div', { className: 'row-between' }, heroBadges),
      createEl('h1', { className: 't-display', text: snap.greeting }),
      summaryStats,
    ]);
    root.append(heroCard);

    // 2. Today's Habit Checklist & Progress
    const habitSectionHeader = createEl('div', { className: 'row-between' }, [
      createEl('h2', { className: 't-heading', text: "Today's Habits" }),
      createEl('button', {
        type: 'button',
        className: 'text-link',
        text: 'All habits',
        onClick: () => navigate('/habits'),
      }),
    ]);

    const habitSection = createEl('section', { className: 'stack-sm' }, [habitSectionHeader]);

    if (snap.habits.todayHabits.length === 0) {
      habitSection.append(
        createEmptyState({
          icon: 'repeat',
          title: snap.habits.activeCount === 0 ? 'No active habits yet' : 'No habits scheduled today',
          description:
            snap.habits.activeCount === 0
              ? 'Create a daily or weekday habit to start tracking streaks.'
              : 'Enjoy your scheduled rest day, or check your full habit schedule.',
          action: createEl('button', {
            type: 'button',
            className: 'btn btn--secondary',
            text: snap.habits.activeCount === 0 ? 'Create Habit' : 'View Habits',
            onClick: () => navigate('/habits'),
          }),
        })
      );
    } else {
      const progressCard = createEl('div', { className: 'card stack-xs' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('span', {
            className: 't-caption',
            text: `${snap.habits.doneTodayCount} of ${snap.habits.scheduledTodayCount} completed`,
          }),
          createEl('span', {
            className: 't-caption t-num',
            text: `${snap.habits.progressPct}%`,
          }),
        ]),
        createEl('div', { className: 'progress-track', 'aria-hidden': 'true' }, [
          createEl('div', {
            className: 'progress-fill',
            style: `width: ${snap.habits.progressPct}%`,
          }),
        ]),
      ]);
      habitSection.append(progressCard);

      const habitList = createEl('div', { className: 'stack-xs' });
      for (const { habit, stats } of snap.habits.todayHabits) {
        const done = stats.completedToday;
        const checkBtn = createEl(
          'button',
          {
            type: 'button',
            className: `check-btn ${done ? 'is-checked' : ''}`,
            'aria-pressed': done ? 'true' : 'false',
            'aria-label': done ? `Undo "${habit.name}"` : `Complete "${habit.name}"`,
            onClick: async () => {
              const checked = await habitService.toggleCheckIn(habit.id, snap.todayKey);
              showToast({
                message: checked ? `Checked in "${habit.name}".` : `Undid "${habit.name}".`,
                variant: checked ? 'success' : 'info',
                duration: 1800,
              });
            },
          },
          [createEl('span', { className: 'check-btn__box' }, [done ? createIcon('check', 15) : null])]
        );

        habitList.append(
          createEl('div', { className: `task-card ${done ? 'task-card--done' : ''}` }, [
            checkBtn,
            createEl('div', { className: 'task-card__body' }, [
              createEl('div', { className: 'row-between' }, [
                createEl('span', { className: 'task-card__title', text: habit.name }),
                createEl('span', {
                  className: `badge ${stats.currentStreak > 0 ? 'badge--warning' : 'badge--neutral'}`,
                  text: `${stats.currentStreak}d`,
                }),
              ]),
            ]),
          ])
        );
      }
      habitSection.append(habitList);
    }

    if (snap.habits.streakHighlights.length > 0) {
      habitSection.append(
        createEl(
          'div',
          { className: 'chip-row', 'aria-label': 'Streak highlights' },
          snap.habits.streakHighlights.map((item) =>
            createEl('span', { className: 'badge badge--warning' }, [
              createIcon('flame', 14),
              `${item.name}: ${item.currentStreak}d`,
            ])
          )
        )
      );
    }

    if (sections.habits) {
      root.append(habitSection);
    }

    // 3. Pending & Overdue Tasks Section
    const taskSectionHeader = createEl('div', { className: 'row-between' }, [
      createEl('h2', { className: 't-heading', text: 'Pending & Overdue' }),
      createEl('button', {
        type: 'button',
        className: 'text-link',
        text: 'All tasks',
        onClick: () => navigate('/tasks'),
      }),
    ]);

    const taskSection = createEl('section', { className: 'stack-sm' }, [taskSectionHeader]);

    if (snap.tasks.focusTasks.length === 0) {
      taskSection.append(
        createEmptyState({
          icon: 'checkSquare',
          title: 'No pending tasks',
          description: 'You are caught up. Add a task whenever something new comes up.',
          action: createEl('button', {
            type: 'button',
            className: 'btn btn--secondary',
            text: 'Go to Tasks',
            onClick: () => navigate('/tasks'),
          }),
        })
      );
    } else {
      const taskList = createEl('div', { className: 'stack-xs' });
      for (const task of snap.tasks.focusTasks) {
        const overdue = isTaskOverdue(task, snap.todayKey);
        const checkBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'check-btn',
            'aria-pressed': 'false',
            'aria-label': `Complete "${task.title}"`,
            onClick: async () => {
              await taskService.toggleTaskComplete(task.id);
              showToast({ message: `Completed "${task.title}".`, variant: 'success', duration: 1800 });
            },
          },
          [createEl('span', { className: 'check-btn__box' })]
        );

        taskList.append(
          createEl('div', { className: `task-card ${overdue ? 'task-card--overdue' : ''}` }, [
            checkBtn,
            createEl(
              'button',
              {
                type: 'button',
                className: 'task-card__body',
                onClick: () => navigate('/tasks'),
              },
              [
                createEl('span', { className: 'task-card__title', text: task.title }),
                createEl('div', { className: 'task-card__meta' }, [
                  overdue
                    ? createEl('span', {
                        className: 'badge badge--danger',
                        text: `Overdue · ${formatRelativeDateKey(task.dueDate, snap.todayKey)}`,
                      })
                    : task.dueDate
                      ? createEl('span', {
                          className: 'badge badge--primary',
                          text: formatRelativeDateKey(task.dueDate, snap.todayKey),
                        })
                      : null,
                  createEl('span', {
                    className: 'badge badge--neutral',
                    text: task.category || 'Personal',
                  }),
                ]),
              ]
            ),
          ])
        );
      }
      taskSection.append(taskList);
    }

    if (sections.tasks) {
      root.append(taskSection);
    }

    // 4. Compact Active Goals Summary
    const goalsHeader = createEl('div', { className: 'row-between' }, [
      createEl('h2', { className: 't-heading', text: 'Active Goals' }),
      createEl('button', {
        type: 'button',
        className: 'text-link',
        text: 'All goals',
        onClick: () => navigate('/goals'),
      }),
    ]);

    const goalsCard = createEl('section', { className: 'card stack-sm' }, [goalsHeader]);

    if (snap.goals.activeCount === 0) {
      goalsCard.append(
        createEl('div', { className: 'row-between' }, [
          createEl('span', { className: 't-caption', text: 'No active goals yet.' }),
          createEl('button', {
            type: 'button',
            className: 'btn btn--secondary',
            text: 'Add Goal',
            onClick: () => navigate('/goals'),
          }),
        ])
      );
    } else {
      goalsCard.append(
        createEl('span', {
          className: 't-micro',
          text: `${formatCount(snap.goals.activeCount, 'active goal')} · ${snap.goals.averageProgressPct}% avg progress`,
        }),
        ...snap.goals.topActiveGoals.map((g) =>
          createEl(
            'button',
            {
              type: 'button',
              className: 'stack-xs',
              style: 'width:100%;text-align:left;padding:6px 0;',
              onClick: () => navigate('/goals'),
            },
            [
              createEl('div', { className: 'row-between' }, [
                createEl('span', { className: 't-body', text: g.title }),
                createEl('span', {
                  className: `badge ${g.overdue ? 'badge--danger' : 'badge--primary'}`,
                  text: g.overdue ? `Overdue · ${g.percentage}%` : `${g.percentage}%`,
                }),
              ]),
              createEl('div', { className: 'progress-track' }, [
                createEl('div', {
                  className: 'progress-fill',
                  style: `width: ${g.percentage}%`,
                }),
              ]),
            ]
          )
        )
      );
    }

    if (sections.goals) {
      root.append(goalsCard);
    }

    // 5. Weekly Productivity Overview
    const weekChart = createEl(
      'div',
      {
        className: 'week-chart',
        role: 'img',
        'aria-label': `Weekly productivity overview showing ${formatCount(snap.weeklyTotalCompletions, 'completion')} over the last 7 days`,
      },
      snap.weeklyOverview.map((day) =>
        createEl('div', { className: 'week-chart__col' }, [
          createEl('span', {
            className: 't-micro t-num',
            text: day.totalCompletions > 0 ? String(day.totalCompletions) : '',
          }),
          createEl('div', { className: 'week-chart__bar-wrap' }, [
            createEl('div', {
              className: `week-chart__bar ${day.isToday ? 'week-chart__bar--today' : ''}`,
              style: `height: ${day.barPct}%`,
              title: `${day.dateKey}: ${day.tasksCompleted} tasks, ${day.habitsCompleted} habits`,
            }),
          ]),
          createEl('span', {
            className: 't-micro',
            text: day.dayLabel,
          }),
        ])
      )
    );

    const weekCard = createEl('section', { className: 'card stack-sm' }, [
      createEl('div', { className: 'row-between' }, [
        createEl('h2', { className: 't-heading', text: 'Weekly Overview' }),
        createEl('span', {
          className: 't-micro t-num',
          text: formatCount(snap.weeklyTotalCompletions, 'completion'),
        }),
      ]),
      weekChart,
    ]);

    if (sections.weeklyOverview) {
      root.append(weekCard);
    }

    if (!sections.habits && !sections.tasks && !sections.goals && !sections.weeklyOverview) {
      root.append(
        createEmptyState({
          icon: 'sliders',
          title: 'Dashboard sections hidden',
          description: 'Enable sections in Settings → Personalisation to customize your daily overview.',
          action: createEl('button', {
            type: 'button',
            className: 'btn btn--secondary',
            text: 'Open Settings',
            onClick: () => navigate('/settings'),
          }),
        })
      );
    }
  }

  await render();

  const unsubTasks = onEvent('tasks:changed', render);
  const unsubHabits = onEvent('habits:changed', render);
  const unsubGoals = onEvent('goals:changed', render);
  const unsubSettings = onEvent('settings:changed', render);
  const unsubRestore = onEvent('backup:restored', render);

  return {
    unmount() {
      isDisposed = true;
      unsubTasks();
      unsubHabits();
      unsubGoals();
      unsubSettings();
      unsubRestore();
    },
  };
}
