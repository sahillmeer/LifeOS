/**
 * LifeOS Productivity Analytics UI View
 *
 * Renders real-data summaries and mobile-friendly SVG charts across
 * Overview, Study, Habits, Tasks, and Goals with Daily/Weekly/Monthly filters.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { formatRelativeDateKey, toLocalDateKey } from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { taskService } from '../tasks/service.js';
import { habitService } from '../habits/service.js';
import { renderHeatmapElement } from '../habits/view.js';
import { formatDurationHuman, studyService } from '../study/service.js';
import { goalService } from '../goals/service.js';
import { notesService } from '../notes/service.js';
import { createSvgBarChart, createSvgDonutChart } from './charts.js';
import { computeProductivityAnalytics } from './service.js';

const RANGE_OPTIONS = [
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

const SECTION_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'study', label: 'Study' },
  { id: 'habits', label: 'Habits' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'goals', label: 'Goals' },
];

function fmtPct(val) {
  return val === null || val === undefined ? '—' : `${val}%`;
}

/**
 * Mounts the Productivity Analytics module into `container`.
 */
export async function mountAnalyticsView(container, { onEvent }) {
  const state = {
    range: /** @type {'daily' | 'weekly' | 'monthly'} */ ('weekly'),
    section: /** @type {'overview' | 'study' | 'habits' | 'tasks' | 'goals'} */ ('overview'),
  };

  let isDisposed = false;
  let cachedData = null;

  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  const rangeTabsEl = createEl('div', {
    className: 'segmented',
    style: 'grid-template-columns: repeat(3, minmax(0, 1fr));',
    role: 'tablist',
    'aria-label': 'Analytics time range',
  });

  const sectionRowEl = createEl('div', {
    className: 'chip-row',
    role: 'tablist',
    'aria-label': 'Analytics section',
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
            draw();
          },
        })
      );
    }

    clearEl(sectionRowEl);
    for (const tab of SECTION_TABS) {
      const active = state.section === tab.id;
      sectionRowEl.append(
        createEl('button', {
          type: 'button',
          role: 'tab',
          'aria-selected': active ? 'true' : 'false',
          className: `chip ${active ? 'is-active' : ''}`,
          text: tab.label,
          onClick: () => {
            state.section = tab.id;
            draw();
          },
        })
      );
    }
  }

  function renderOverview(data) {
    const ov = data.overview;

    bodyEl.append(
      createEl('section', { className: 'card card--elevated stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Summary' }),
          createEl('span', { className: 'badge badge--primary', text: data.window.label }),
        ]),
        createEl('div', { className: 'grid-2' }, [
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: `${ov.tasksCompletedInRange}` }),
            createEl('span', {
              className: 't-micro',
              text: `Tasks done (${fmtPct(ov.taskCompletionRate)})`,
            }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: fmtPct(ov.habitConsistencyRate) }),
            createEl('span', { className: 't-micro', text: 'Habit consistency' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: formatDurationHuman(ov.studySecondsInRange) }),
            createEl('span', { className: 't-micro', text: 'Study time' }),
          ]),
          createEl('div', { className: 'stat-tile' }, [
            createEl('span', { className: 'stat-tile__val', text: fmtPct(ov.averageGoalProgress) }),
            createEl('span', { className: 't-micro', text: 'Active goal avg' }),
          ]),
        ]),
        createEl('div', { className: 'row-between' }, [
          createEl('span', { className: 't-caption', text: 'Writing & Reflection' }),
          createEl('span', {
            className: 't-micro t-num',
            text: `${formatCount(ov.notesCreatedInRange, 'note')} · ${formatCount(ov.journalDaysInRange, 'journal day')}`,
          }),
        ]),
      ]),
      createEl('section', { className: 'card stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Activity Trend' }),
          createEl('span', { className: 't-micro', text: 'Tasks + Habits' }),
        ]),
        createSvgBarChart({
          buckets: ov.activityTrend,
          ariaLabel: 'Completed tasks and habit check-ins trend chart',
        }),
      ])
    );
  }

  function renderStudy(data) {
    const st = data.study;

    bodyEl.append(
      createEl('section', { className: 'card card--elevated stack-sm' }, [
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
          createEl('div', { className: 'progress-track' }, [
            createEl('div', { className: 'progress-fill', style: `width: ${st.dailyTargetPct}%` }),
          ]),
        ]),
        createEl('div', { className: 'stack-xs' }, [
          createEl('div', { className: 'row-between' }, [
            createEl('span', { className: 't-micro', text: `Weekly target (${st.weeklyTargetMinutes}m)` }),
            createEl('span', { className: 't-micro t-num', text: `${st.weeklyTargetPct}%` }),
          ]),
          createEl('div', { className: 'progress-track' }, [
            createEl('div', { className: 'progress-fill', style: `width: ${st.weeklyTargetPct}%` }),
          ]),
        ]),
      ]),
      createEl('section', { className: 'card stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Minutes Studied' }),
          createEl('span', { className: 't-micro', text: `All-time: ${formatDurationHuman(st.allTimeSeconds)}` }),
        ]),
        createSvgBarChart({
          buckets: st.trendMinutes,
          unitSuffix: 'm',
          accentColor: 'var(--accent-cyan)',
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
                  text: `${s.percentage}%`,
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

  function renderHabits(data) {
    const hb = data.habits;

    bodyEl.append(
      createEl('section', { className: 'card card--elevated stack-sm' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('h2', { className: 't-heading', text: 'Habit Consistency' }),
          createEl('span', { className: 'badge badge--primary', text: data.window.label }),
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
      ])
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
        createEl('h2', { className: 't-heading', text: '12-Week Activity Heatmap' }),
        renderHeatmapElement(hb.heatmapCells, '12-week habit consistency heatmap'),
      ]),
      createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Habit Comparison' }),
        ...hb.comparisons.map((item) =>
          createEl('div', { className: 'stack-xs' }, [
            createEl('div', { className: 'row-between' }, [
              createEl('span', { className: 't-body', text: item.name }),
              createEl('span', {
                className: 't-micro t-num',
                text: `${fmtPct(item.rangeRate)} · ${item.currentStreak}d (best ${item.longestStreak}d)`,
              }),
            ]),
            createEl('div', { className: 'progress-track' }, [
              createEl('div', {
                className: 'progress-fill',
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
      createEl('section', { className: 'card card--elevated stack-sm' }, [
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
            createEl('span', { className: 'stat-tile__val', text: `${tk.overdueCount}` }),
            createEl('span', { className: 't-micro', text: 'Overdue' }),
          ]),
        ]),
        createEl('div', { className: 'row-between' }, [
          createEl('span', { className: 't-caption', text: 'Overall completion rate' }),
          createEl('span', { className: 't-body t-num', text: fmtPct(tk.overallCompletionRate) }),
        ]),
      ]),
      createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Completions Over Time' }),
        createSvgBarChart({
          buckets: tk.trend,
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
              { label: 'Low', value: pr.low.total, color: 'var(--accent-primary)' },
            ],
            centerLabel: `${tk.totalCount}`,
            centerSublabel: 'Total tasks',
            ariaLabel: 'Task priority distribution chart',
          }),
          createEl('div', { className: 'stack-xs', style: 'flex:1;' }, [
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
      createEl('section', { className: 'card card--elevated stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Goals Summary' }),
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
            createEl('span', { className: 'stat-tile__val', text: `${gl.overdueCount}` }),
            createEl('span', { className: 't-micro', text: 'Overdue' }),
          ]),
        ]),
        createEl('div', { className: 'row-between' }, [
          createEl('span', { className: 't-caption', text: 'Average active progress' }),
          createEl('span', { className: 't-body t-num', text: fmtPct(gl.averageProgress) }),
        ]),
        createEl('div', { className: 'row-between' }, [
          createEl('span', { className: 't-caption', text: 'Milestones completed' }),
          createEl('span', {
            className: 't-body t-num',
            text: `${gl.milestonesCompleted}/${gl.milestonesTotal} (${fmtPct(gl.milestoneCompletionRate)})`,
          }),
        ]),
      ])
    );

    if (gl.activeBreakdown.length === 0) {
      bodyEl.append(
        createEmptyState({
          icon: 'target',
          title: 'No active goals',
          description: 'Create goals and milestones to track long-term completion analytics.',
        })
      );
      return;
    }

    bodyEl.append(
      createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Active Goals Progress' }),
        ...gl.activeBreakdown.map((g) =>
          createEl('div', { className: 'stack-xs' }, [
            createEl('div', { className: 'row-between' }, [
              createEl('span', { className: 't-body', text: g.title }),
              createEl('span', {
                className: `badge ${g.overdue ? 'badge--danger' : 'badge--primary'}`,
                text: g.overdue ? `Overdue · ${g.percentage}%` : `${g.percentage}%`,
              }),
            ]),
            createEl('div', { className: 'progress-track' }, [
              createEl('div', { className: 'progress-fill', style: `width: ${g.percentage}%` }),
            ]),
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

    if (state.section === 'study') renderStudy(computed);
    else if (state.section === 'habits') renderHabits(computed);
    else if (state.section === 'tasks') renderTasks(computed);
    else if (state.section === 'goals') renderGoals(computed);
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
