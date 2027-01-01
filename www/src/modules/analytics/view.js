/**
 * LifeOS Insights Dashboard UI View
 *
 * Calm, real-data analytics across Overview, Habits, Tasks, Goals, and Study.
 * Uses local calendar dates, interactive weekly/monthly activity heatmaps,
 * honest previous-period deltas, and zero-dependency SVG visualizations.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import {
  formatRelativeDateKey,
  getWeekdayFromDateKey,
  getWeekdayLabel,
  toLocalDateKey,
} from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { createIcon } from '../../shared/ui/icon.js';
import { taskService } from '../tasks/service.js';
import { habitService } from '../habits/service.js';
import { renderHeatmapElement } from '../habits/view.js';
import { formatDurationHuman, studyService } from '../study/service.js';
import { goalService } from '../goals/service.js';
import { goalLinkService } from '../goals/link-service.js';
import { notesService } from '../notes/service.js';
import {
  createSvgBarChart,
  createSvgDonutChart,
  createSvgProgressRing,
} from './charts.js';
import { computeProductivityAnalytics } from './service.js';

const RANGE_OPTIONS = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

const SECTION_TABS = [
  { id: 'overview', label: 'Overview', dot: 'var(--accent-primary)' },
  { id: 'habits', label: 'Habits', dot: 'var(--accent-habit)' },
  { id: 'tasks', label: 'Tasks', dot: 'var(--accent-task)' },
  { id: 'goals', label: 'Goals', dot: 'var(--accent-goal)' },
  { id: 'study', label: 'Study', dot: 'var(--accent-study)' },
];

const GOAL_MODE_LABELS = {
  manual: 'Manual',
  milestones: 'Milestones',
  tasks: 'Linked Tasks',
  habits: 'Linked Habits',
  study: 'Study Time',
};

function fmtPct(val) {
  return val === null || val === undefined ? '—' : `${val}%`;
}

function fmtDelta(value, unit = '') {
  if (value === null || value === undefined || value === 0) return null;
  const sign = value > 0 ? '+' : '−';
  const abs = Math.abs(value);
  return {
    text: `${sign}${abs}${unit}`,
    positive: value > 0,
  };
}

function fmtStudyDelta(seconds) {
  if (seconds === null || seconds === undefined || Math.abs(seconds) < 60) return null;
  const sign = seconds > 0 ? '+' : '−';
  return {
    text: `${sign}${formatDurationHuman(Math.abs(seconds))}`,
    positive: seconds > 0,
  };
}

function makeDeltaPill(delta) {
  if (!delta) return null;
  return createEl('span', {
    className: `insight-delta ${delta.positive ? 'insight-delta--up' : 'insight-delta--down'}`,
    text: `${delta.text} vs prev`,
  });
}

function formatDayBreakdown(cell) {
  const parts = [];
  if (cell.tasksDone > 0) parts.push(formatCount(cell.tasksDone, 'task'));
  if (cell.habitsDone > 0) parts.push(formatCount(cell.habitsDone, 'habit'));
  if (cell.studySeconds > 0) parts.push(`${formatDurationHuman(cell.studySeconds)} study`);
  if (cell.journalCount > 0) parts.push('journal');

  const dayName = `${cell.dayLabel} · ${cell.dateKey.slice(5)}`;
  if (parts.length === 0) {
    return `${dayName} — No activity logged`;
  }
  return `${dayName} — ${parts.join(' · ')}`;
}

/**
 * Mounts the Insights module into `container`.
 */
export async function mountAnalyticsView(container, { onEvent }) {
  const state = {
    range: /** @type {'daily' | 'weekly' | 'monthly'} */ ('weekly'),
    section: /** @type {'overview' | 'habits' | 'tasks' | 'goals' | 'study'} */ ('overview'),
    heatmapMode: /** @type {'weekly' | 'monthly'} */ ('weekly'),
    selectedHeatKey: /** @type {string | null} */ (null),
  };

  let isDisposed = false;
  let cachedData = null;

  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  const rangeTabsEl = createEl('div', {
    className: 'segmented',
    style: 'grid-template-columns: repeat(3, minmax(0, 1fr));',
    role: 'tablist',
    'aria-label': 'Insights time range',
  });

  const sectionRowEl = createEl('div', {
    className: 'chip-row',
    role: 'tablist',
    'aria-label': 'Insights section',
  });

  const bodyEl = createEl('div', { className: 'stack-md' });
  root.append(rangeTabsEl, sectionRowEl, bodyEl);

  function renderControls() {
    clearEl(rangeTabsEl);
    for (const opt of RANGE_OPTIONS) {
      const active = state.range === opt.id;
      rangeTabsEl.append(
        createEl('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': active ? 'true' : 'false',
          className: `segmented__btn ${active ? 'is-active' : ''}`,
          text: opt.label,
          onClick: () => {
            state.range = opt.id;
            state.heatmapMode = opt.id === 'monthly' ? 'monthly' : 'weekly';
            state.selectedHeatKey = null;
            draw();
          },
        })
      );
    }

    clearEl(sectionRowEl);
    for (const tab of SECTION_TABS) {
      const active = state.section === tab.id;
      sectionRowEl.append(
        createEl(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': active ? 'true' : 'false',
            className: `chip ${active ? 'is-active' : ''}`,
            onClick: () => {
              state.section = tab.id;
              draw();
            },
          },
          [
            createEl('span', {
              className: 'insight-tab-dot',
              style: `background:${tab.dot};`,
              'aria-hidden': 'true',
            }),
            tab.label,
          ]
        )
      );
    }
  }

  function buildCombinedHeatmapCard(ov) {
    const isMonthly = state.heatmapMode === 'monthly';
    const cells = isMonthly ? ov.activityHeatmapMonthly : ov.activityHeatmapWeekly;
    const selectedCell =
      cells.find((c) => c.dateKey === state.selectedHeatKey) ??
      cells[cells.length - 1] ??
      null;

    const captionEl = createEl('span', {
      className: 'insight-heat-caption t-micro t-num',
      text: selectedCell ? formatDayBreakdown(selectedCell) : 'Tap any day to inspect activity',
    });

    const toggleEl = createEl('div', { className: 'insight-mini-toggle', role: 'group', 'aria-label': 'Heatmap window' }, [
      createEl('button', {
        type: 'button',
        className: `insight-mini-btn ${!isMonthly ? 'is-active' : ''}`,
        text: '7D',
        'aria-pressed': !isMonthly ? 'true' : 'false',
        onClick: () => {
          state.heatmapMode = 'weekly';
          state.selectedHeatKey = null;
          draw();
        },
      }),
      createEl('button', {
        type: 'button',
        className: `insight-mini-btn ${isMonthly ? 'is-active' : ''}`,
        text: '30D',
        'aria-pressed': isMonthly ? 'true' : 'false',
        onClick: () => {
          state.heatmapMode = 'monthly';
          state.selectedHeatKey = null;
          draw();
        },
      }),
    ]);

    const gridEl = createEl('div', {
      className: isMonthly ? 'insight-heat-month' : 'insight-heat-week',
      role: 'group',
      'aria-label': isMonthly ? '30-day activity heatmap' : '7-day activity heatmap',
    });

    if (isMonthly && cells.length > 0) {
      // Align first cell to its real local weekday column (Sun=0..Sat=6)
      const firstDow = getWeekdayFromDateKey(cells[0].dateKey);
      for (let d = 0; d < 7; d += 1) {
        gridEl.append(
          createEl('span', {
            className: 'insight-heat-dow',
            text: getWeekdayLabel(d, 'narrow'),
            'aria-hidden': 'true',
          })
        );
      }
      for (let pad = 0; pad < firstDow; pad += 1) {
        gridEl.append(createEl('span', { className: 'insight-heat-pad', 'aria-hidden': 'true' }));
      }
    }

    for (const cell of cells) {
      const isSelected = selectedCell?.dateKey === cell.dateKey;
      const levelClass = cell.level > 0 ? `insight-heat-cell--l${cell.level}` : '';
      const btn = createEl(
        'button',
        {
          type: 'button',
          className: `insight-heat-cell ${levelClass} ${cell.isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''} ${isMonthly ? 'insight-heat-cell--month' : 'insight-heat-cell--week'}`,
          'aria-label': formatDayBreakdown(cell),
          'aria-pressed': isSelected ? 'true' : 'false',
          onClick: () => {
            state.selectedHeatKey = cell.dateKey;
            for (const other of gridEl.querySelectorAll('.insight-heat-cell')) {
              other.classList.remove('is-selected');
              other.setAttribute('aria-pressed', 'false');
            }
            btn.classList.add('is-selected');
            btn.setAttribute('aria-pressed', 'true');
            captionEl.textContent = formatDayBreakdown(cell);
          },
        },
        isMonthly
          ? [createEl('span', { className: 'insight-heat-num', text: String(Number(cell.dateKey.slice(8))) })]
          : [
              createEl('span', { className: 'insight-heat-label', text: cell.narrowLabel }),
              createEl('span', {
                className: 'insight-heat-score',
                text: cell.score > 0 ? String(cell.score) : '·',
              }),
            ]
      );
      gridEl.append(btn);
    }

    return createEl('section', { className: 'card stack-sm' }, [
      createEl('div', { className: 'row-between' }, [
        createEl('div', { className: 'stack-xs', style: 'gap:2px;' }, [
          createEl('h2', { className: 't-heading', text: 'Activity Heatmap' }),
          createEl('span', {
            className: 't-micro',
            text: isMonthly ? 'Last 30 days · tap a day' : 'Last 7 days · tap a day',
          }),
        ]),
        toggleEl,
      ]),
      gridEl,
      createEl('div', { className: 'insight-heat-foot' }, [
        captionEl,
        createEl('div', { className: 'heatmap-legend', style: 'flex-shrink:0;' }, [
          createEl('span', { className: 't-micro', text: 'Less' }),
          createEl('span', { className: 'insight-legend-dot' }),
          createEl('span', { className: 'insight-legend-dot insight-heat-cell--l1' }),
          createEl('span', { className: 'insight-legend-dot insight-heat-cell--l2' }),
          createEl('span', { className: 'insight-legend-dot insight-heat-cell--l3' }),
          createEl('span', { className: 'insight-legend-dot insight-heat-cell--l4' }),
          createEl('span', { className: 't-micro', text: 'More' }),
        ]),
      ]),
    ]);
  }

  function renderOverview(data) {
    const ov = data.overview;
    const hb = data.habits;
    const gl = data.goals;

    if (!data.hasAnyData) {
      bodyEl.append(
        createEmptyState({
          icon: 'barChart',
          title: 'Your Insights will grow here',
          description:
            'Complete tasks, check in on habits, track goals, or log study time to unlock real trends and heatmaps.',
        })
      );
      return;
    }

    const activeDayLabel =
      ov.daysInRange === 1
        ? ov.activeDaysInRange > 0
          ? 'Active today'
          : 'No activity yet today'
        : `${ov.activeDaysInRange}/${ov.daysInRange} active days`;

    const kpiTintClass = {
      'var(--accent-task)': 'insight-kpi--task',
      'var(--accent-habit)': 'insight-kpi--habit',
      'var(--accent-study)': 'insight-kpi--study',
      'var(--accent-goal)': 'insight-kpi--goal',
    };

    const kpiTile = (label, value, sub, colorVar, delta) =>
      createEl('div', { className: `insight-kpi ${kpiTintClass[colorVar] || ''}` }, [
        createEl('div', { className: 'insight-kpi__head' }, [
          createEl('span', { className: 'insight-tab-dot', style: `background:${colorVar};`, 'aria-hidden': 'true' }),
          createEl('span', { className: 't-micro', text: label }),
        ]),
        createEl('span', { className: 'insight-kpi__val t-num', text: value }),
        createEl('div', { className: 'insight-kpi__foot' }, [
          createEl('span', { className: 't-micro', text: sub }),
          makeDeltaPill(delta),
        ].filter(Boolean)),
      ]);

    const heroCard = createEl('section', { className: 'mod-hero mod-hero--insights insight-hero stack-sm' }, [
      createEl('div', { className: 'mod-card-head' }, [
        createEl('div', { className: 'mod-card-head__left' }, [
          createEl('span', { className: 'mod-icon-box mod-icon-box--weekly', 'aria-hidden': 'true' }, [
            createIcon('barChart', 17),
          ]),
          createEl('div', { className: 'mod-card-head__text' }, [
            createEl('h2', { className: 'mod-card-head__title', text: 'Overview' }),
            createEl('span', {
              className: 'mod-card-head__sub t-num',
              style: 'color: var(--accent-cyan-strong);',
              text: activeDayLabel,
            }),
          ]),
        ]),
        createEl('span', { className: 'badge badge--primary', text: data.window.label }),
      ]),
      createEl('div', { className: 'grid-2' }, [
        kpiTile(
          'Tasks done',
          `${ov.tasksCompletedInRange}`,
          ov.taskCompletionRate !== null ? `${ov.taskCompletionRate}% of due` : 'No tasks due',
          'var(--accent-task)',
          fmtDelta(ov.deltas.tasksCompleted)
        ),
        kpiTile(
          'Habit rate',
          fmtPct(ov.habitConsistencyRate),
          hb.scheduledInRange > 0 ? `${hb.completedInRange}/${hb.scheduledInRange} logged` : 'No scheduled',
          'var(--accent-habit)',
          fmtDelta(ov.deltas.habitRate, 'pt')
        ),
        kpiTile(
          'Study time',
          formatDurationHuman(ov.studySecondsInRange),
          data.study.sessionCountInRange > 0
            ? formatCount(data.study.sessionCountInRange, 'session')
            : 'No sessions',
          'var(--accent-study)',
          fmtStudyDelta(ov.deltas.studySeconds)
        ),
        kpiTile(
          'Goal avg',
          fmtPct(ov.averageGoalProgress),
          gl.numericActiveCount > 0
            ? `${gl.numericActiveCount} tracked`
            : gl.activeCount > 0
              ? 'Needs target'
              : 'No active goals',
          'var(--accent-goal)',
          null
        ),
      ]),
      createEl('div', { className: 'insight-meta-strip' }, [
        createEl('span', { className: 't-micro', text: 'Writing & Reflection' }),
        createEl('span', {
          className: 't-micro t-num',
          style: 'color:var(--accent-note);font-weight:600;',
          text: `${formatCount(ov.notesCreatedInRange, 'note')} · ${formatCount(ov.journalDaysInRange, 'journal day')}`,
        }),
      ]),
    ]);

    bodyEl.append(heroCard);

    if (!ov.deltas.hasPreviousHistory) {
      bodyEl.append(
        createEl('div', { className: 'insight-note' }, [
          createEl('span', {
            className: 't-micro',
            text: `Comparisons against the previous ${data.window.daysCount === 1 ? 'day' : `${data.window.daysCount} days`} appear automatically once prior history exists.`,
          }),
        ])
      );
    }

    bodyEl.append(buildCombinedHeatmapCard(ov));

    // Compact dual progress ring focus row (tap to drill into Habits / Goals)
    bodyEl.append(
      createEl('div', { className: 'grid-2' }, [
        createEl(
          'button',
          {
            type: 'button',
            className: 'card card--interactive insight-ring-card',
            onClick: () => {
              state.section = 'habits';
              draw();
            },
          },
          [
            createSvgProgressRing({
              percent: hb.rangeConsistency,
              color: 'var(--accent-habit)',
              ariaLabel: `Habit consistency ${fmtPct(hb.rangeConsistency)}`,
            }),
            createEl('div', { className: 'stack-xs', style: 'gap:2px;min-width:0;text-align:left;' }, [
              createEl('span', { className: 't-caption', style: 'color:var(--text-primary);font-weight:600;', text: 'Habits' }),
              createEl('span', {
                className: 't-micro',
                text: hb.bestCurrentStreak > 0 ? `${hb.bestCurrentStreak}d top streak` : 'View heatmap',
              }),
            ]),
          ]
        ),
        createEl(
          'button',
          {
            type: 'button',
            className: 'card card--interactive insight-ring-card',
            onClick: () => {
              state.section = 'goals';
              draw();
            },
          },
          [
            createSvgProgressRing({
              percent: gl.averageProgress,
              color: 'var(--accent-goal)',
              ariaLabel: `Average goal progress ${fmtPct(gl.averageProgress)}`,
            }),
            createEl('div', { className: 'stack-xs', style: 'gap:2px;min-width:0;text-align:left;' }, [
              createEl('span', { className: 't-caption', style: 'color:var(--text-primary);font-weight:600;', text: 'Goals' }),
              createEl('span', {
                className: 't-micro',
                text: `${formatCount(gl.activeCount, 'active')} · ${gl.completedCount} done`,
              }),
            ]),
          ]
        ),
      ])
    );

    // Momentum bar chart
    bodyEl.append(
      createEl('section', { className: 'card stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('div', { className: 'stack-xs', style: 'gap:2px;' }, [
            createEl('h2', { className: 't-heading', text: 'Activity Momentum' }),
            createEl('span', { className: 't-micro', text: 'Tasks completed + habit check-ins' }),
          ]),
          createEl('span', {
            className: 't-micro',
            text: data.window.range === 'monthly' ? '5-day totals' : 'Daily',
          }),
        ]),
        createSvgBarChart({
          buckets: ov.activityTrend,
          accentColor: 'var(--accent-primary)',
          currentColor: 'var(--accent-primary-strong)',
          ariaLabel: 'Completed tasks and habit check-ins trend chart',
        }),
      ])
    );
  }

  function renderHabits(data) {
    const hb = data.habits;

    bodyEl.append(
      createEl('section', { className: 'card card--elevated insight-hero stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Habit Consistency' }),
          createEl('span', { className: 'badge badge--success', text: data.window.label }),
        ]),
        createEl('div', { className: 'stat-grid' }, [
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: fmtPct(hb.rangeConsistency) }),
            createEl('span', { className: 't-micro', text: data.window.label }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: fmtPct(hb.weeklyConsistency) }),
            createEl('span', { className: 't-micro', text: '7-day rate' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: fmtPct(hb.monthlyConsistency) }),
            createEl('span', { className: 't-micro', text: '30-day rate' }),
          ]),
        ]),
        hb.bestCurrentStreak > 0
          ? createEl('div', { className: 'insight-meta-strip' }, [
              createEl('span', { className: 'row-center', style: 'gap:6px;' }, [
                createEl('span', { style: 'color:var(--accent-habit);' }, [createIcon('flame', 15)]),
                createEl('span', { className: 't-caption', text: hb.bestHabitName }),
              ]),
              createEl('span', {
                className: 't-micro t-num',
                style: 'color:var(--accent-habit);font-weight:700;',
                text: `${hb.bestCurrentStreak}-day streak`,
              }),
            ])
          : null,
      ].filter(Boolean))
    );

    if (hb.activeCount === 0) {
      bodyEl.append(
        createEmptyState({
          icon: 'repeat',
          title: 'No active habits',
          description: 'Create habits and log check-ins to track consistency and streaks.',
        })
      );
      return;
    }

    bodyEl.append(
      createEl('section', { className: 'card stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: '12-Week Habit Heatmap' }),
          createEl('span', {
            className: 't-micro t-num',
            text: hb.scheduledInRange > 0 ? `${hb.completedInRange}/${hb.scheduledInRange} in range` : '',
          }),
        ]),
        renderHeatmapElement(hb.heatmapCells, '12-week habit consistency heatmap'),
      ]),
      createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Consistency Comparison' }),
        ...hb.comparisons.map((item) =>
          createEl('div', { className: 'stack-xs' }, [
            createEl('div', { className: 'row-between' }, [
              createEl('div', { className: 'stack-xs', style: 'gap:1px;min-width:0;' }, [
                createEl('span', {
                  className: 't-body',
                  text: item.name,
                  style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
                }),
                createEl('span', { className: 't-micro', text: item.scheduleLabel }),
              ]),
              createEl('span', {
                className: 't-micro t-num',
                style: 'flex-shrink:0;',
                text: `${fmtPct(item.rangeRate)} · ${item.currentStreak}d (best ${item.longestStreak}d)`,
              }),
            ]),
            createEl('div', { className: 'progress-track' }, [
              createEl('div', {
                className: 'progress-fill progress-fill--habit',
                style: `width: ${item.rangeRate ?? 0}%`,
              }),
            ]),
          ])
        ),
      ])
    );
  }

  function renderTasks(data) {
    const tk = data.tasks;

    bodyEl.append(
      createEl('section', { className: 'card card--elevated insight-hero stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Task Performance' }),
          createEl('span', { className: 'badge badge--primary', text: data.window.label }),
        ]),
        createEl('div', { className: 'stat-grid' }, [
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: `${tk.completedInRange}` }),
            createEl('span', { className: 't-micro', text: 'Completed' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: `${tk.pendingCount}` }),
            createEl('span', { className: 't-micro', text: 'Pending' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', {
              className: 'stat-tile__val',
              style: tk.overdueCount > 0 ? 'color:var(--accent-danger);' : '',
              text: `${tk.overdueCount}`,
            }),
            createEl('span', { className: 't-micro', text: 'Overdue' }),
          ]),
        ]),
        createEl('div', { className: 'stack-xs' }, [
          createEl('div', { className: 'row-between' }, [
            createEl('span', { className: 't-micro', text: 'Overall completion rate' }),
            createEl('span', { className: 't-micro t-num', text: fmtPct(tk.overallCompletionRate) }),
          ]),
          createEl('div', { className: 'progress-track', style: 'height:6px;' }, [
            createEl('div', {
              className: 'progress-fill progress-fill--task',
              style: `width: ${tk.overallCompletionRate ?? 0}%`,
            }),
          ]),
        ]),
      ]),
      createEl('section', { className: 'card stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Completions Over Time' }),
          createEl('span', {
            className: 't-micro',
            text: data.window.range === 'monthly' ? '5-day totals' : 'Daily',
          }),
        ]),
        createSvgBarChart({
          buckets: tk.trend,
          accentColor: 'var(--accent-task)',
          currentColor: 'var(--accent-primary-strong)',
          ariaLabel: 'Tasks completed over time chart',
        }),
      ])
    );

    if (tk.totalCount === 0) {
      bodyEl.append(
        createEmptyState({
          icon: 'checkSquare',
          title: 'No tasks recorded yet',
          description: 'Add and complete tasks to see priority breakdowns and trends.',
        })
      );
      return;
    }

    const pr = tk.priorityDistribution;
    bodyEl.append(
      createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Priority Distribution' }),
        createEl('div', { className: 'row-center', style: 'justify-content: space-between;' }, [
          createSvgDonutChart({
            segments: [
              { label: 'High', value: pr.high.total, color: 'var(--accent-danger)' },
              { label: 'Medium', value: pr.medium.total, color: 'var(--accent-warning)' },
              { label: 'Low', value: pr.low.total, color: 'var(--accent-task)' },
            ],
            centerLabel: `${tk.totalCount}`,
            centerSublabel: 'Total tasks',
            ariaLabel: 'Task priority distribution chart',
          }),
          createEl('div', { className: 'stack-xs', style: 'flex:1;min-width:0;' }, [
            createEl('div', { className: 'row-between' }, [
              createEl('span', { className: 'badge badge--danger', text: 'High' }),
              createEl('span', { className: 't-micro t-num', text: `${pr.high.done}/${pr.high.total} done` }),
            ]),
            createEl('div', { className: 'row-between' }, [
              createEl('span', { className: 'badge badge--warning', text: 'Medium' }),
              createEl('span', { className: 't-micro t-num', text: `${pr.medium.done}/${pr.medium.total} done` }),
            ]),
            createEl('div', { className: 'row-between' }, [
              createEl('span', { className: 'badge badge--primary', text: 'Low' }),
              createEl('span', { className: 't-micro t-num', text: `${pr.low.done}/${pr.low.total} done` }),
            ]),
          ]),
        ]),
      ])
    );
  }

  function renderGoals(data) {
    const gl = data.goals;

    bodyEl.append(
      createEl('section', { className: 'card card--elevated insight-hero stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Goals Summary' }),
          createSvgProgressRing({
            percent: gl.averageProgress,
            color: 'var(--accent-goal)',
            size: 48,
            ariaLabel: `Average goal progress ${fmtPct(gl.averageProgress)}`,
          }),
        ]),
        createEl('div', { className: 'stat-grid' }, [
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: `${gl.activeCount}` }),
            createEl('span', { className: 't-micro', text: 'Active' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: `${gl.completedCount}` }),
            createEl('span', { className: 't-micro', text: 'Completed' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', {
              className: 'stat-tile__val',
              style: gl.overdueCount > 0 ? 'color:var(--accent-danger);' : '',
              text: `${gl.overdueCount}`,
            }),
            createEl('span', { className: 't-micro', text: 'Overdue' }),
          ]),
        ]),
        createEl('div', { className: 'insight-meta-strip' }, [
          createEl('span', { className: 't-micro', text: 'Milestones completed' }),
          createEl('span', {
            className: 't-micro t-num',
            style: 'color:var(--text-primary);font-weight:600;',
            text: `${gl.milestonesCompleted}/${gl.milestonesTotal} (${fmtPct(gl.milestoneCompletionRate)})`,
          }),
        ]),
        gl.activeCount > 0
          ? createEl('span', {
              className: 't-micro',
              text: `${formatCount(gl.linkedGoalsCount, 'linked goal')} · avg uses ${gl.numericActiveCount} of ${gl.activeCount} active goals with valid progress`,
            })
          : null,
      ].filter(Boolean))
    );

    if (gl.activeBreakdown.length === 0) {
      bodyEl.append(
        createEmptyState({
          icon: 'target',
          title: 'No active goals',
          description: 'Create goals and link tasks, habits, or study time to track completion insights.',
        })
      );
      return;
    }

    bodyEl.append(
      createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Active Goals Progress' }),
        ...gl.activeBreakdown.map((g) => {
          const pctLabel =
            g.percentage === null
              ? '—'
              : g.mode === 'habits' && !g.isFiniteGoal
                ? `${g.percentage}% consistency`
                : `${g.percentage}%`;
          const barWidth = g.barPercentage ?? (g.percentage ?? 0);
          return createEl('div', { className: 'stack-xs' }, [
            createEl('div', { className: 'row-between' }, [
              createEl('div', { className: 'stack-xs', style: 'gap:1px;min-width:0;' }, [
                createEl('span', {
                  className: 't-body',
                  text: g.title,
                  style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
                }),
                createEl('span', {
                  className: 't-micro',
                  text: `${GOAL_MODE_LABELS[g.mode] || 'Manual'}${g.category ? ` · ${g.category}` : ''}`,
                }),
              ]),
              createEl('span', {
                className: `badge ${g.overdue ? 'badge--danger' : g.percentage === null ? 'badge--neutral' : 'badge--warning'}`,
                text: g.overdue ? `Overdue · ${pctLabel}` : pctLabel,
              }),
            ]),
            createEl('div', { className: 'progress-track' }, [
              createEl('div', {
                className: 'progress-fill progress-fill--goal',
                style: `width: ${barWidth}%`,
              }),
            ]),
          ]);
        }),
      ])
    );
  }

  function renderStudy(data) {
    const st = data.study;

    bodyEl.append(
      createEl('section', { className: 'card card--elevated insight-hero stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Study Time' }),
          createEl('span', { className: 'badge badge--primary', text: data.window.label }),
        ]),
        createEl('div', { className: 'stat-grid' }, [
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: formatDurationHuman(st.todaySeconds) }),
            createEl('span', { className: 't-micro', text: 'Today' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: formatDurationHuman(st.weekSeconds) }),
            createEl('span', { className: 't-micro', text: '7 days' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: formatDurationHuman(st.monthSeconds) }),
            createEl('span', { className: 't-micro', text: '30 days' }),
          ]),
        ]),
        createEl('div', { className: 'stack-xs' }, [
          createEl('div', { className: 'row-between' }, [
            createEl('span', { className: 't-micro', text: `Daily target (${st.dailyTargetMinutes}m)` }),
            createEl('span', { className: 't-micro t-num', text: `${st.dailyTargetPct}%` }),
          ]),
          createEl('div', { className: 'progress-track', style: 'height:6px;' }, [
            createEl('div', { className: 'progress-fill progress-fill--study', style: `width: ${st.dailyTargetPct}%` }),
          ]),
        ]),
        createEl('div', { className: 'stack-xs' }, [
          createEl('div', { className: 'row-between' }, [
            createEl('span', { className: 't-micro', text: `Weekly target (${st.weeklyTargetMinutes}m)` }),
            createEl('span', { className: 't-micro t-num', text: `${st.weeklyTargetPct}%` }),
          ]),
          createEl('div', { className: 'progress-track', style: 'height:6px;' }, [
            createEl('div', { className: 'progress-fill progress-fill--study', style: `width: ${st.weeklyTargetPct}%` }),
          ]),
        ]),
      ]),
      createEl('section', { className: 'card stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Minutes Studied' }),
          createEl('span', { className: 't-micro t-num', text: `All-time: ${formatDurationHuman(st.allTimeSeconds)}` }),
        ]),
        createSvgBarChart({
          buckets: st.trendMinutes,
          unitSuffix: 'm',
          accentColor: 'var(--accent-study)',
          currentColor: 'var(--accent-primary-strong)',
          ariaLabel: 'Minutes studied trend chart',
        }),
      ])
    );

    if (st.subjectDistribution.length === 0) {
      bodyEl.append(
        createEmptyState({
          icon: 'bookOpen',
          title: 'No study sessions in this range',
          description: 'Log or time a study session to view subject distribution and peak days.',
        })
      );
      return;
    }

    bodyEl.append(
      createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Subject Distribution' }),
        createEl('div', { className: 'row-center', style: 'justify-content: space-between;' }, [
          createSvgDonutChart({
            segments: st.subjectDistribution.map((s) => ({
              label: s.subjectName,
              value: s.totalSeconds,
              color: s.color,
            })),
            centerLabel: formatDurationHuman(st.rangeSeconds),
            centerSublabel: data.window.label,
            ariaLabel: 'Subject time distribution chart',
          }),
          createEl(
            'div',
            { className: 'stack-xs', style: 'flex:1;min-width:0;' },
            st.subjectDistribution.map((s) =>
              createEl('div', { className: 'row-between' }, [
                createEl('div', { className: 'row-center', style: 'min-width:0;gap:8px;' }, [
                  createEl('span', { className: 'color-dot', style: `background:${s.color};` }),
                  createEl('span', {
                    className: 't-caption',
                    text: s.subjectName,
                    style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;',
                  }),
                ]),
                createEl('span', {
                  className: 't-micro t-num',
                  text: `${formatDurationHuman(s.totalSeconds)} · ${s.percentage}%`,
                }),
              ])
            )
          ),
        ]),
      ]),
      createEl('section', { className: 'card stack-xs' }, [
        createEl('h2', { className: 't-heading', text: 'Top Study Days' }),
        ...st.mostProductiveDays.map((day) =>
          createEl('div', { className: 'row-between' }, [
            createEl('span', {
              className: 't-caption',
              text: `${formatRelativeDateKey(day.dateKey)} (${day.dateKey})`,
            }),
            createEl('span', {
              className: 'badge badge--primary',
              text: `${formatDurationHuman(day.totalSeconds)} · ${formatCount(day.sessionCount, 'session')}`,
            }),
          ])
        ),
      ])
    );
  }

  function draw() {
    if (!cachedData) return;
    renderControls();
    clearEl(bodyEl);

    const computed = computeProductivityAnalytics({
      ...cachedData,
      range: state.range,
      todayKey: toLocalDateKey(),
    });

    if (state.section === 'habits') renderHabits(computed);
    else if (state.section === 'tasks') renderTasks(computed);
    else if (state.section === 'goals') renderGoals(computed);
    else if (state.section === 'study') renderStudy(computed);
    else renderOverview(computed);
  }

  async function refresh() {
    const [
      tasks,
      habits,
      habitLogs,
      studySessions,
      studySubjects,
      studyTargets,
      goals,
      goalMilestones,
      goalLinks,
      notes,
    ] = await Promise.all([
      taskService.listTasks(),
      habitService.listHabits({ includeArchived: true }),
      habitService.listAllLogs(),
      studyService.listSessions(),
      studyService.listSubjects({ includeArchived: true }),
      studyService.getTargets(),
      goalService.listGoals(),
      goalService.listAllMilestones(),
      goalLinkService.listAllLinks(),
      notesService.listAll(),
    ]);

    if (isDisposed) return;

    cachedData = {
      tasks,
      habits,
      habitLogs,
      studySessions,
      studySubjects,
      studyTargets,
      goals,
      goalMilestones,
      goalLinks,
      notes,
    };
    draw();
  }

  await refresh();

  const unsubs = [
    onEvent('tasks:changed', refresh),
    onEvent('habits:changed', refresh),
    onEvent('study:changed', refresh),
    onEvent('goals:changed', refresh),
    onEvent('goalLinks:changed', refresh),
    onEvent('notes:changed', refresh),
    onEvent('backup:restored', refresh),
  ];

  return {
    unmount() {
      isDisposed = true;
      for (const unsub of unsubs) unsub();
    },
  };
}
