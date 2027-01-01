/**
 * LifeOS Dashboard UI View
 *
 * Action-first daily overview anchored around Plan Today (max 3 priorities),
 * with compact sections for habits, urgent tasks, goals, and weekly activity.
 * Automatically stays synchronized with module edits, app resume, and local
 * midnight rollovers.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { formatRelativeDateKey, toLocalDateKey } from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createIcon } from '../../shared/ui/icon.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { openConfirmDialog } from '../../shared/ui/dialog.js';
import { showToast } from '../../shared/ui/toast.js';
import { isTaskOverdue, taskService } from '../tasks/service.js';
import { habitService } from '../habits/service.js';
import { goalService } from '../goals/service.js';
import { goalLinkService } from '../goals/link-service.js';
import { formatDurationHuman, studyService } from '../study/service.js';
import { settingsService } from '../settings/service.js';
import { MAX_DAILY_PLAN_ITEMS, dailyPlanService } from './plan-service.js';
import { createTypePill, openPlanItemActionsSheet, openPlanSelectionSheet } from './plan-sheet.js';
import { buildDashboardSnapshot } from './service.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Computes milliseconds until the next local midnight (with a small buffer).
 * @param {Date} [now=new Date()]
 * @returns {number}
 */
function msUntilNextLocalMidnight(now = new Date()) {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    500
  );
  return Math.max(1000, nextMidnight.getTime() - now.getTime());
}

/**
 * Creates a compact colour-coded SVG ring for the Greeting Hero Daily Pulse strip.
 * @param {number} pct
 * @param {string} colorVar
 * @param {number} [size=30]
 */
function createPulseRing(pct, colorVar, size = 30) {
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  const r = 12;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - safePct / 100);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.flexShrink = '0';

  const track = document.createElementNS(SVG_NS, 'circle');
  track.setAttribute('cx', '16');
  track.setAttribute('cy', '16');
  track.setAttribute('r', String(r));
  track.setAttribute('fill', 'none');
  track.setAttribute('stroke', 'var(--bg-track)');
  track.setAttribute('stroke-width', '3.4');

  const fill = document.createElementNS(SVG_NS, 'circle');
  fill.setAttribute('cx', '16');
  fill.setAttribute('cy', '16');
  fill.setAttribute('r', String(r));
  fill.setAttribute('fill', 'none');
  fill.setAttribute('stroke', colorVar);
  fill.setAttribute('stroke-width', '3.4');
  fill.setAttribute('stroke-linecap', 'round');
  fill.setAttribute('stroke-dasharray', c.toFixed(1));
  fill.setAttribute('stroke-dashoffset', offset.toFixed(1));
  fill.setAttribute('transform', 'rotate(-90 16 16)');
  fill.setAttribute('class', 'pulse-ring__arc');

  const dot = document.createElementNS(SVG_NS, 'circle');
  dot.setAttribute('cx', '16');
  dot.setAttribute('cy', '16');
  dot.setAttribute('r', '2.6');
  dot.setAttribute('fill', colorVar);

  svg.append(track, fill, dot);
  return svg;
}

const GOAL_SOURCE_BADGE_LABELS = {
  manual: 'Manual',
  milestones: 'Milestones',
  tasks: 'Linked Tasks',
  habits: 'Consistency',
  study: 'Study Time',
};

/**
 * Builds a coloured module card header with icon box, subtitle, and optional link.
 */
function createCardHeader({
  icon,
  iconClass = '',
  title,
  subtitle = '',
  subtitleColor = '',
  linkLabel = '',
  onLink,
}) {
  return createEl('div', { className: 'mod-card-head' }, [
    createEl('div', { className: 'mod-card-head__left' }, [
      icon
        ? createEl('span', { className: `mod-icon-box ${iconClass}`.trim(), 'aria-hidden': 'true' }, [
            createIcon(icon, 17),
          ])
        : null,
      createEl('div', { className: 'mod-card-head__text' }, [
        createEl('h2', { className: 'mod-card-head__title', text: title }),
        subtitle
          ? createEl('span', {
              className: 'mod-card-head__sub',
              style: subtitleColor ? `color: ${subtitleColor};` : '',
              text: subtitle,
            })
          : null,
      ]),
    ]),
    linkLabel && typeof onLink === 'function'
      ? createEl(
          'button',
          {
            type: 'button',
            className: 'section-link',
            onClick: onLink,
          },
          [linkLabel, createIcon('chevronRight', 15)]
        )
      : null,
  ]);
}

/**
 * Mounts the Dashboard view into `container`.
 *
 * @param {HTMLElement} container
 * @param {Object} ctx
 * @param {(route: string) => void} ctx.navigate
 * @param {(handler: () => boolean) => () => void} [ctx.pushBackInterceptor]
 * @param {(event: string, handler: Function) => () => void} ctx.onEvent
 * @returns {Promise<{ unmount: () => void }>}
 */
export async function mountDashboardView(container, { navigate, pushBackInterceptor, onEvent }) {
  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  let isDisposed = false;
  let renderSeq = 0;
  let activeDateKey = toLocalDateKey();
  /** @type {ReturnType<typeof setTimeout> | null} */
  let midnightTimer = null;
  /** @type {{ close: () => void } | null} */
  let activeSheet = null;

  function clearMidnightTimer() {
    if (midnightTimer) {
      clearTimeout(midnightTimer);
      midnightTimer = null;
    }
  }

  function scheduleMidnightCheck() {
    clearMidnightTimer();
    if (isDisposed) return;
    midnightTimer = setTimeout(() => {
      midnightTimer = null;
      handleDateCheck({ notifyOnRollover: true });
    }, msUntilNextLocalMidnight());
  }

  function closeActiveSheet() {
    if (activeSheet) {
      activeSheet.close();
      activeSheet = null;
    }
  }

  function handleDateCheck({ notifyOnRollover = false } = {}) {
    if (isDisposed) return false;
    const currentKey = toLocalDateKey();
    if (currentKey !== activeDateKey) {
      closeActiveSheet();
      if (notifyOnRollover) {
        showToast({
          message: 'New day started — Plan Today refreshed.',
          variant: 'info',
          duration: 2400,
        });
      }
      void render();
      return true;
    }
    scheduleMidnightCheck();
    return false;
  }

  function ensureSameDay(renderedDateKey) {
    if (toLocalDateKey() !== renderedDateKey) {
      closeActiveSheet();
      showToast({
        message: 'New day started — Plan Today refreshed.',
        variant: 'info',
        duration: 2400,
      });
      void render();
      return false;
    }
    return true;
  }

  async function render() {
    const seq = ++renderSeq;
    const now = new Date();
    const renderedDateKey = toLocalDateKey(now);

    const [
      tasks,
      habits,
      allHabits,
      habitLogs,
      goals,
      goalMilestones,
      goalLinks,
      studySessions,
      studyTargets,
      dailyPlans,
      dismissedCarryOver,
      prefs,
    ] = await Promise.all([
      taskService.listTasks(),
      habitService.listHabits({ includeArchived: false }),
      habitService.listHabits({ includeArchived: true }),
      habitService.listAllLogs(),
      goalService.listGoals(),
      goalService.listAllMilestones(),
      goalLinkService.listAllLinks(),
      studyService.listSessions(),
      studyService.getTargets(),
      dailyPlanService.listPlans(),
      dailyPlanService.getCarryOverDismissal(),
      settingsService.getPreferences(),
    ]);

    if (isDisposed || seq !== renderSeq) return;

    activeDateKey = renderedDateKey;
    scheduleMidnightCheck();

    const snap = buildDashboardSnapshot({
      tasks,
      habits: allHabits,
      habitLogs,
      goals,
      goalMilestones,
      goalLinks,
      studySessions,
      studyTargets,
      dailyPlans,
      dismissedCarryOver,
      now,
    });
    const todayPlanRecord = dailyPlans.find((p) => p?.date === snap.todayKey) ?? null;
    const sections = prefs.dashboardSections;
    clearEl(root);

    // =========================================================================
    // 1. Compact Greeting Hero + 4-Metric Colour-Coded Daily Pulse
    // =========================================================================
    const headerStatus =
      snap.tasks.overdueCount > 0
        ? createEl('span', {
            className: 'badge badge--danger',
            text: `${snap.tasks.overdueCount} overdue`,
          })
        : createEl('span', { className: 'badge badge--success', text: 'On track' });

    const tasksPulseTotal = snap.tasks.dueTodayTotal;
    const tasksPulseValue =
      tasksPulseTotal > 0
        ? `${snap.tasks.dueTodayDone}/${tasksPulseTotal}`
        : `${snap.tasks.completedTodayCount} done`;
    const tasksPulseDenom = snap.tasks.completedTodayCount + snap.tasks.pendingCount;
    const tasksPulsePct =
      tasksPulseTotal > 0
        ? Math.round((snap.tasks.dueTodayDone / tasksPulseTotal) * 100)
        : tasksPulseDenom > 0
          ? Math.round((snap.tasks.completedTodayCount / tasksPulseDenom) * 100)
          : 0;

    const goalsPulseValue =
      snap.goals.averageProgressPct === null ? '—' : `${snap.goals.averageProgressPct}%`;
    const goalsPulsePct = snap.goals.averageProgressPct ?? 0;

    const pulseTiles = [
      {
        label: 'Tasks',
        value: tasksPulseValue,
        pct: tasksPulsePct,
        color: 'var(--accent-task-strong)',
        cls: 'pulse-tile--task',
        route: '/tasks',
        aria: `Tasks: ${tasksPulseValue}`,
      },
      {
        label: 'Habits',
        value: `${snap.habits.doneTodayCount}/${snap.habits.scheduledTodayCount}`,
        pct: snap.habits.progressPct,
        color: 'var(--accent-habit-strong)',
        cls: 'pulse-tile--habit',
        route: '/habits',
        aria: `Habits: ${snap.habits.doneTodayCount} of ${snap.habits.scheduledTodayCount} complete`,
      },
      {
        label: 'Goals',
        value: goalsPulseValue,
        pct: goalsPulsePct,
        color: 'var(--accent-goal-strong)',
        cls: 'pulse-tile--goal',
        route: '/goals',
        aria: `Goals average progress: ${goalsPulseValue}`,
      },
      {
        label: 'Study',
        value: formatDurationHuman(snap.study.todaySeconds),
        pct: snap.study.dailyPct,
        color: 'var(--accent-study-strong)',
        cls: 'pulse-tile--study',
        route: '/study',
        aria: `Study today: ${formatDurationHuman(snap.study.todaySeconds)}`,
      },
    ];

    const pulseStrip = createEl(
      'div',
      { className: 'pulse-strip', 'aria-label': 'Daily pulse summary' },
      pulseTiles.map((tile) =>
        createEl(
          'button',
          {
            type: 'button',
            className: `pulse-tile ${tile.cls}`,
            'aria-label': tile.aria,
            onClick: () => navigate(tile.route),
          },
          [
            createPulseRing(tile.pct, tile.color, 30),
            createEl('span', { className: 'pulse-tile__val t-num', text: tile.value }),
            createEl('span', { className: 'pulse-tile__label', text: tile.label }),
          ]
        )
      )
    );

    const dashHeader = createEl('header', { className: 'dash-hero' }, [
      createEl('div', { className: 'dash-hero__top' }, [
        createEl('span', { className: 'dash-hero__date', text: snap.formattedDate }),
        headerStatus,
      ]),
      createEl('h1', { className: 'dash-hero__greeting', text: snap.greeting }),
      pulseStrip,
    ]);
    root.append(dashHeader);

    // =========================================================================
    // 2. Plan Today (Primary Level 1 Centerpiece)
    // =========================================================================
    const plan = snap.dailyPlan;
    const planSubtitle =
      plan.count === 0
        ? 'Choose up to 3 priorities for today.'
        : plan.actionableCount > 0 && plan.completedCount === plan.actionableCount
          ? `${plan.completedCount} of ${plan.actionableCount} complete · Nice work.`
          : `${plan.completedCount} of ${plan.actionableCount} complete`;

    const progressPips = createEl(
      'div',
      {
        className: 'plan-progress',
        'aria-label': `${plan.completedCount} of ${plan.maxItems} priorities completed`,
      },
      Array.from({ length: MAX_DAILY_PLAN_ITEMS }, (_, idx) => {
        const entry = plan.items[idx];
        const cls = entry
          ? entry.state === 'ready' && entry.completed
            ? 'plan-progress__pip is-done'
            : 'plan-progress__pip is-filled'
          : 'plan-progress__pip';
        return createEl('span', { className: cls, 'aria-hidden': 'true' });
      })
    );

    const openPicker = (replaceIndex = null) => {
      if (!ensureSameDay(renderedDateKey)) return;
      activeSheet = openPlanSelectionSheet({
        dateKey: renderedDateKey,
        replaceIndex,
        todayPlan: todayPlanRecord,
        tasks,
        habits,
        habitLogs,
        goals,
        goalMilestones,
        goalLinks,
        studySessions,
        pushBackInterceptor,
        navigate,
        onDateRolledOver: () => {
          void render();
        },
        onSelect: async (selection) => {
          if (replaceIndex === null) {
            await dailyPlanService.addItem(renderedDateKey, selection);
            showToast({ message: 'Added to Plan Today.', variant: 'success', duration: 1800 });
          } else {
            await dailyPlanService.replaceItem(renderedDateKey, replaceIndex, selection);
            showToast({ message: 'Priority updated.', variant: 'info', duration: 1800 });
          }
        },
      });
    };

    const planCard = createEl('section', { className: 'plan-card', 'aria-label': 'Plan Today' }, [
      createEl('div', { className: 'plan-card__header' }, [
        createEl('div', { className: 'plan-card__lead' }, [
          createEl('span', { className: 'plan-card__icon', 'aria-hidden': 'true' }, [
            createIcon('target', 16),
          ]),
          createEl('div', {}, [
            createEl('h2', { className: 'plan-card__title', text: 'Plan Today' }),
            createEl('p', { className: 'plan-card__sub', text: planSubtitle }),
          ]),
        ]),
        progressPips,
      ]),
    ]);

    // Optional Carry-Over Banner (only unfinished tasks from previous plan, never auto-added)
    const carry = snap.carryOver;
    if (carry.candidates.length > 0 && !carry.dismissed && carry.remainingSlots > 0) {
      const sourceLabel = formatRelativeDateKey(carry.sourceDate, snap.todayKey);
      const canCarryAll = carry.candidates.length <= carry.remainingSlots;

      const carryList = createEl(
        'div',
        { className: 'carryover-list' },
        carry.candidates.map((cand) =>
          createEl('div', { className: 'carryover-item' }, [
            createEl('div', { className: 'row-center', style: 'min-width:0;gap:8px;' }, [
              createEl('span', { className: 'type-dot type-dot--task', 'aria-hidden': 'true' }),
              createEl('span', { className: 'carryover-item__title', text: cand.title }),
            ]),
            createEl('button', {
              type: 'button',
              className: 'carryover-item__btn',
              'aria-label': `Carry over "${cand.title}"`,
              onClick: async () => {
                if (!ensureSameDay(renderedDateKey)) return;
                try {
                  const res = await dailyPlanService.carryOverTasks(
                    renderedDateKey,
                    carry.sourceDate,
                    [cand.itemId]
                  );
                  if (res.addedCount > 0) {
                    showToast({
                      message: `Carried over "${cand.title}".`,
                      variant: 'success',
                      duration: 1800,
                    });
                  }
                } catch (err) {
                  showToast({
                    message: err instanceof Error ? err.message : 'Unable to carry over task.',
                    variant: 'error',
                  });
                }
              },
            }, [createIcon('plus', 13), 'Add']),
          ])
        )
      );

      planCard.append(
        createEl('div', { className: 'carryover-banner' }, [
          createEl('div', { className: 'carryover-banner__head' }, [
            createEl('div', {}, [
              createEl('div', {
                className: 'carryover-banner__title',
                text: `Unfinished from ${sourceLabel}`,
              }),
              createEl('div', {
                className: 'carryover-banner__sub',
                text:
                  carry.candidates.length > carry.remainingSlots
                    ? `Pick up to ${formatCount(carry.remainingSlots, 'task')} to carry over.`
                    : 'Optionally carry over into today.',
              }),
            ]),
          ]),
          carryList,
          createEl('div', { className: 'carryover-actions' }, [
            createEl('button', {
              type: 'button',
              className: 'carryover-btn carryover-btn--ghost',
              text: 'Dismiss',
              onClick: async () => {
                if (!ensureSameDay(renderedDateKey)) return;
                await dailyPlanService.dismissCarryOver(renderedDateKey, carry.sourceDate);
              },
            }),
            carry.candidates.length > 1 && canCarryAll
              ? createEl('button', {
                  type: 'button',
                  className: 'carryover-btn carryover-btn--primary',
                  text: `Carry over all (${carry.candidates.length})`,
                  onClick: async () => {
                    if (!ensureSameDay(renderedDateKey)) return;
                    const res = await dailyPlanService.carryOverTasks(
                      renderedDateKey,
                      carry.sourceDate,
                      carry.candidates.map((c) => c.itemId)
                    );
                    if (res.addedCount > 0) {
                      showToast({
                        message: `Carried over ${formatCount(res.addedCount, 'task')}.`,
                        variant: 'success',
                        duration: 1800,
                      });
                    }
                  },
                })
              : null,
          ]),
        ])
      );
    }

    const slotsEl = createEl('div', { className: 'plan-slots' });

    for (const item of plan.items) {
      const isReady = item.state === 'ready';
      const done = isReady && item.completed;

      const toggleItem = async () => {
        if (!isReady) return;
        if (!ensureSameDay(renderedDateKey)) return;

        if (item.type === 'task') {
          const updated = await taskService.toggleTaskComplete(item.itemId);
          showToast({
            message: updated.status === 'done' ? `Completed "${item.title}".` : `Reopened "${item.title}".`,
            variant: updated.status === 'done' ? 'success' : 'info',
            duration: 1800,
          });
          return;
        }

        if (item.type === 'habit') {
          const checked = await habitService.toggleCheckIn(item.itemId, renderedDateKey);
          showToast({
            message: checked ? `Checked in "${item.title}".` : `Undid "${item.title}".`,
            variant: checked ? 'success' : 'info',
            duration: 1800,
          });
          return;
        }

        // Goal requires explicit confirmation because it mutates the actual goal status
        const nextStatus = item.completed ? 'active' : 'completed';
        const mode = item.progress?.mode;
        const confirmMessage =
          nextStatus === 'completed'
            ? mode === 'manual'
              ? `Mark "${item.title}" as completed? This updates the actual goal's status to Completed (100% progress) across LifeOS.`
              : mode === 'milestones'
                ? `Mark "${item.title}" as completed? This updates the actual goal's status to Completed across LifeOS while keeping milestone progress as-is.`
                : `Mark "${item.title}" as completed? This updates the actual goal's status to Completed across LifeOS while keeping linked activities as-is.`
            : `Move "${item.title}" back to Active? This updates the actual goal's status across LifeOS.`;
        const confirmed = await openConfirmDialog({
          title: nextStatus === 'completed' ? 'Complete Goal?' : 'Reopen Goal?',
          message: confirmMessage,
          confirmLabel: nextStatus === 'completed' ? 'Complete Goal' : 'Reopen Goal',
          cancelLabel: 'Cancel',
          pushBackInterceptor,
        });
        if (!confirmed || isDisposed) return;
        if (!ensureSameDay(renderedDateKey)) return;
        await goalService.setGoalStatus(item.itemId, nextStatus);
        showToast({
          message: nextStatus === 'completed' ? `Goal "${item.title}" completed.` : `Goal "${item.title}" reopened.`,
          variant: nextStatus === 'completed' ? 'success' : 'info',
          duration: 2000,
        });
      };

      const openActions = () => {
        if (!ensureSameDay(renderedDateKey)) return;
        activeSheet = openPlanItemActionsSheet({
          item,
          navigate,
          pushBackInterceptor,
          onReplace: () => openPicker(item.index),
          onRemove: async () => {
            if (!ensureSameDay(renderedDateKey)) return;
            await dailyPlanService.removeItem(renderedDateKey, item.index);
            showToast({
              message: 'Removed from Plan Today.',
              variant: 'info',
              duration: 1800,
            });
          },
        });
      };

      const checkBtn = createEl(
        'button',
        {
          type: 'button',
          className: `check-btn plan-slot__check--${item.type} ${done ? 'is-checked' : ''}`,
          disabled: !isReady,
          'aria-pressed': done ? 'true' : 'false',
          'aria-label': !isReady
            ? `${item.title} cannot be toggled`
            : done
              ? `Undo "${item.title}"`
              : `Complete "${item.title}"`,
          onClick: toggleItem,
        },
        [createEl('span', { className: 'check-btn__box' }, [done ? createIcon('check', 14) : null])]
      );

      const statusClass = done
        ? 'plan-slot__status--done'
        : item.overdue
          ? 'plan-slot__status--overdue'
          : '';

      const slotClasses = [
        'plan-slot',
        isReady ? `plan-slot--${item.type}` : 'plan-slot--unavailable',
        done ? 'plan-slot--done' : '',
      ]
        .filter(Boolean)
        .join(' ');

      slotsEl.append(
        createEl('div', { className: slotClasses }, [
          checkBtn,
          createEl(
            'button',
            {
              type: 'button',
              className: 'plan-slot__body',
              onClick: () => {
                if (isReady) {
                  navigate(item.route);
                } else {
                  openActions();
                }
              },
            },
            [
              createEl('span', { className: 'plan-slot__title', text: item.title }),
              createEl('div', { className: 'plan-slot__meta' }, [
                createTypePill(item.type, item.typeLabel),
                createEl('span', {
                  className: statusClass,
                  text: item.statusLabel,
                }),
                item.carriedOverFrom && isReady && !done
                  ? createEl('span', { text: '· Carried over' })
                  : null,
              ]),
            ]
          ),
          createEl(
            'button',
            {
              type: 'button',
              className: 'icon-btn plan-slot__more',
              'aria-label': `Options for "${item.title}"`,
              onClick: openActions,
            },
            [createIcon('moreHorizontal', 18)]
          ),
        ])
      );
    }

    for (let slotNum = plan.items.length + 1; slotNum <= MAX_DAILY_PLAN_ITEMS; slotNum += 1) {
      const placeholderText =
        plan.items.length === 0 && slotNum === 1
          ? 'Pick your #1 priority for today'
          : slotNum === 2
            ? 'Add a second priority'
            : 'Add a third priority';

      slotsEl.append(
        createEl(
          'button',
          {
            type: 'button',
            className: 'plan-slot--empty',
            'aria-label': `Add priority ${slotNum} to Plan Today`,
            onClick: () => openPicker(null),
          },
          [
            createEl('span', { className: 'plan-slot__num', text: String(slotNum) }),
            createEl('span', { text: placeholderText }),
            createEl('span', { className: 'plan-slot__add-icon', 'aria-hidden': 'true' }, [
              createIcon('plus', 17),
            ]),
          ]
        )
      );
    }

    planCard.append(slotsEl);
    root.append(planCard);

    // =========================================================================
    // 3. Today's Habits (Emerald Level 2 Card)
    // =========================================================================
    const habitSubtitle =
      snap.habits.scheduledTodayCount > 0
        ? `${snap.habits.doneTodayCount} of ${snap.habits.scheduledTodayCount} complete · ${snap.habits.progressPct}%`
        : snap.habits.activeCount === 0
          ? 'Build daily momentum'
          : 'Rest day · none scheduled';

    const habitCard = createEl('section', { className: 'dash-section-card dash-section-card--habits' }, [
      createCardHeader({
        icon: 'repeat',
        iconClass: 'mod-icon-box--habit',
        title: "Today's Habits",
        subtitle: habitSubtitle,
        subtitleColor: 'var(--accent-habit-strong)',
        linkLabel: 'All',
        onLink: () => navigate('/habits'),
      }),
    ]);

    if (snap.habits.todayHabits.length === 0) {
      habitCard.append(
        createEmptyState({
          icon: 'repeat',
          title: snap.habits.activeCount === 0 ? 'No active habits yet' : 'Rest day',
          description:
            snap.habits.activeCount === 0
              ? 'Create a daily or weekday habit to start tracking streaks.'
              : 'No habits scheduled today.',
          action: createEl('button', {
            type: 'button',
            className: 'btn btn--secondary',
            text: snap.habits.activeCount === 0 ? 'Create Habit' : 'View Habits',
            onClick: () => navigate('/habits'),
          }),
        })
      );
    } else {
      habitCard.append(
        createEl('div', { className: 'progress-track', style: 'height:8px;', 'aria-hidden': 'true' }, [
          createEl('div', {
            className: 'progress-fill progress-fill--habit',
            style: `width: ${snap.habits.progressPct}%`,
          }),
        ])
      );

      const habitRows = createEl('div', { className: 'dash-rows' });
      for (const { habit, stats } of snap.habits.todayHabits) {
        const done = stats.completedToday;
        const checkBtn = createEl(
          'button',
          {
            type: 'button',
            className: `check-btn plan-slot__check--habit ${done ? 'is-checked' : ''}`,
            'aria-pressed': done ? 'true' : 'false',
            'aria-label': done ? `Undo "${habit.name}"` : `Complete "${habit.name}"`,
            onClick: async () => {
              if (!ensureSameDay(renderedDateKey)) return;
              const checked = await habitService.toggleCheckIn(habit.id, renderedDateKey);
              showToast({
                message: checked ? `Checked in "${habit.name}".` : `Undid "${habit.name}".`,
                variant: checked ? 'success' : 'info',
                duration: 1800,
              });
            },
          },
          [createEl('span', { className: 'check-btn__box' }, [done ? createIcon('check', 14) : null])]
        );

        habitRows.append(
          createEl('div', { className: `dash-list-item ${done ? 'dash-list-item--done' : ''}` }, [
            checkBtn,
            createEl('div', { className: 'dash-list-item__body' }, [
              createEl('span', { className: 'dash-list-item__title', text: habit.name }),
            ]),
            createEl('span', {
              className: `badge ${stats.currentStreak > 0 ? 'badge--warning' : 'badge--neutral'}`,
            }, [
              stats.currentStreak > 0 ? createIcon('flame', 11) : null,
              `${stats.currentStreak}d`,
            ].filter(Boolean)),
          ])
        );
      }
      habitCard.append(habitRows);
    }

    if (snap.habits.streakHighlights.length > 0) {
      habitCard.append(
        createEl(
          'div',
          { className: 'chip-row', 'aria-label': 'Streak highlights' },
          snap.habits.streakHighlights.map((item) =>
            createEl('span', { className: 'badge badge--habit-soft' }, [
              createIcon('flame', 12),
              `${item.name}: ${item.currentStreak}d`,
            ])
          )
        )
      );
    }

    if (sections.habits) {
      root.append(habitCard);
    }

    // =========================================================================
    // 4. Tasks & Urgency (Blue Level 2 Card with Rose/Amber/Blue Urgency)
    // =========================================================================
    const highUrgencyCount = snap.tasks.focusTasks.filter(
      (t) => isTaskOverdue(t, snap.todayKey) || t.priority === 'high'
    ).length;
    const taskSubtitle =
      snap.tasks.pendingCount > 0
        ? highUrgencyCount > 0
          ? `${snap.tasks.pendingCount} pending · ${highUrgencyCount} high urgency`
          : `${snap.tasks.pendingCount} pending`
        : 'All caught up';

    const taskCard = createEl('section', { className: 'dash-section-card dash-section-card--tasks' }, [
      createCardHeader({
        icon: 'checkSquare',
        iconClass: 'mod-icon-box--task',
        title: 'Tasks & Urgency',
        subtitle: taskSubtitle,
        subtitleColor: 'var(--accent-task-strong)',
        linkLabel: 'All',
        onLink: () => navigate('/tasks'),
      }),
    ]);

    if (snap.tasks.focusTasks.length === 0) {
      taskCard.append(
        createEmptyState({
          icon: 'checkSquare',
          title: 'All caught up',
          description: 'No pending tasks right now.',
          action: createEl('button', {
            type: 'button',
            className: 'btn btn--secondary',
            text: 'Open Tasks',
            onClick: () => navigate('/tasks'),
          }),
        })
      );
    } else {
      const taskRows = createEl('div', { className: 'dash-rows' });
      for (const task of snap.tasks.focusTasks) {
        const overdue = isTaskOverdue(task, snap.todayKey);
        const urgency = overdue || task.priority === 'high'
          ? { cls: 'dash-list-item--urgent-high', badge: 'badge--danger', label: 'High' }
          : task.priority === 'medium'
            ? { cls: 'dash-list-item--urgent-med', badge: 'badge--warning', label: 'Med' }
            : { cls: 'dash-list-item--urgent-low', badge: 'badge--task', label: 'Low' };

        const checkBtn = createEl(
          'button',
          {
            type: 'button',
            className: 'check-btn plan-slot__check--task',
            'aria-pressed': 'false',
            'aria-label': `Complete "${task.title}"`,
            onClick: async () => {
              await taskService.toggleTaskComplete(task.id);
              showToast({ message: `Completed "${task.title}".`, variant: 'success', duration: 1800 });
            },
          },
          [createEl('span', { className: 'check-btn__box' })]
        );

        taskRows.append(
          createEl('div', { className: `dash-list-item ${urgency.cls}` }, [
            checkBtn,
            createEl(
              'button',
              {
                type: 'button',
                className: 'dash-list-item__body',
                onClick: () => navigate('/tasks'),
              },
              [
                createEl('span', { className: 'dash-list-item__title', text: task.title }),
                createEl('div', { className: 'dash-list-item__meta' }, [
                  overdue
                    ? createEl('span', {
                        className: 'plan-slot__status--overdue',
                        text: `Overdue · ${formatRelativeDateKey(task.dueDate, snap.todayKey)}`,
                      })
                    : task.dueDate
                      ? createEl('span', {
                          text: formatRelativeDateKey(task.dueDate, snap.todayKey),
                        })
                      : null,
                  createEl('span', { text: task.category || 'Personal' }),
                ].filter(Boolean)),
              ]
            ),
            createEl('span', { className: `badge ${urgency.badge}`, text: urgency.label }),
          ])
        );
      }
      taskCard.append(taskRows);
    }

    if (sections.tasks) {
      root.append(taskCard);
    }

    // =========================================================================
    // 5. Goals & Progress (Amber Level 2 Card)
    // =========================================================================
    const goalsSubtitle =
      snap.goals.activeCount > 0
        ? snap.goals.averageProgressPct !== null
          ? `${snap.goals.averageProgressPct}% average · ${snap.goals.activeCount} active`
          : `${snap.goals.activeCount} active · needs target`
        : 'Set your next target';

    const goalsCard = createEl('section', { className: 'dash-section-card dash-section-card--goals' }, [
      createCardHeader({
        icon: 'target',
        iconClass: 'mod-icon-box--goal',
        title: 'Goals & Progress',
        subtitle: goalsSubtitle,
        subtitleColor: 'var(--accent-goal-strong)',
        linkLabel: 'All',
        onLink: () => navigate('/goals'),
      }),
    ]);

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
      const goalRows = createEl('div', { className: 'dash-rows' });
      for (const g of snap.goals.topActiveGoals) {
        const pctLabel =
          g.percentage === null
            ? '—'
            : g.mode === 'habits' && !g.isFiniteGoal
              ? `${g.percentage}%`
              : `${g.percentage}%`;
        const barWidth = g.barPercentage ?? (g.percentage ?? 0);
        const srcBadge =
          g.mode === 'habits' && !g.isFiniteGoal
            ? 'Consistency'
            : GOAL_SOURCE_BADGE_LABELS[g.mode] || 'Manual';
        goalRows.append(
          createEl(
            'button',
            {
              type: 'button',
              className: 'goal-row',
              onClick: () => navigate('/goals'),
            },
            [
              createEl('div', { className: 'row-between', style: 'align-items:center;' }, [
                createEl('div', { className: 'goal-row__info' }, [
                  createEl('span', { className: 'goal-row__title', text: g.title }),
                  createEl('div', { className: 'goal-row__tags' }, [
                    createEl('span', { className: 'badge badge--goal', text: srcBadge }),
                    g.overdue
                      ? createEl('span', { className: 'badge badge--danger', text: 'Overdue' })
                      : null,
                  ].filter(Boolean)),
                ]),
                createEl('span', {
                  className: `goal-row__pct ${g.overdue ? 'goal-row__pct--overdue' : ''}`,
                  text: pctLabel,
                }),
              ]),
              createEl('div', { className: 'progress-track', style: 'height:8px;', 'aria-hidden': 'true' }, [
                createEl('div', {
                  className: 'progress-fill progress-fill--goal',
                  style: `width: ${barWidth}%`,
                }),
              ]),
            ]
          )
        );
      }
      goalsCard.append(goalRows);
    }

    if (sections.goals) {
      root.append(goalsCard);
    }

    // =========================================================================
    // 6. Weekly Overview (Violet & Cyan Level 2 Card)
    // =========================================================================
    const weekChart = createEl(
      'div',
      {
        className: 'week-chart',
        role: 'img',
        'aria-label': `Weekly productivity overview showing ${formatCount(snap.weeklyTotalCompletions, 'completion')} over the last 7 days`,
      },
      snap.weeklyOverview.map((day) => {
        const barClasses = [
          'week-chart__bar',
          day.isToday
            ? 'week-chart__bar--today'
            : day.totalCompletions > 0
              ? 'week-chart__bar--active'
              : '',
        ]
          .filter(Boolean)
          .join(' ');
        return createEl('div', { className: 'week-chart__col' }, [
          createEl('span', {
            className: `week-chart__val t-num ${day.isToday ? 'is-today' : ''}`,
            text: day.totalCompletions > 0 ? String(day.totalCompletions) : '',
          }),
          createEl('div', { className: 'week-chart__bar-wrap' }, [
            createEl('div', {
              className: barClasses,
              style: `height: ${day.barPct}%`,
              title: `${day.dateKey}: ${day.tasksCompleted} tasks, ${day.habitsCompleted} habits`,
            }),
          ]),
          createEl('span', {
            className: `week-chart__day ${day.isToday ? 'is-today' : ''}`,
            text: day.dayLabel,
          }),
        ]);
      })
    );

    const weekCard = createEl('section', { className: 'dash-section-card dash-section-card--weekly' }, [
      createCardHeader({
        icon: 'barChart',
        iconClass: 'mod-icon-box--weekly',
        title: 'Weekly Overview',
        subtitle: `${formatCount(snap.weeklyTotalCompletions, 'completion')} · last 7 days`,
        subtitleColor: 'var(--accent-cyan-strong)',
      }),
      weekChart,
    ]);

    if (sections.weeklyOverview) {
      root.append(weekCard);
    }
  }

  await render();

  const onVisibilityOrFocus = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    handleDateCheck({ notifyOnRollover: true });
  };

  const unsubTasks = onEvent('tasks:changed', render);
  const unsubHabits = onEvent('habits:changed', render);
  const unsubGoals = onEvent('goals:changed', render);
  const unsubGoalLinks = onEvent('goalLinks:changed', render);
  const unsubStudy = onEvent('study:changed', render);
  const unsubDailyPlan = onEvent('dailyPlan:changed', render);
  const unsubSettings = onEvent('settings:changed', render);
  const unsubRestore = onEvent('backup:restored', render);
  const unsubResumed = onEvent('app:resumed', () => {
    handleDateCheck({ notifyOnRollover: true });
  });

  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('focus', onVisibilityOrFocus);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener?.('visibilitychange', onVisibilityOrFocus);
  }

  return {
    unmount() {
      isDisposed = true;
      clearMidnightTimer();
      closeActiveSheet();
      unsubTasks();
      unsubHabits();
      unsubGoals();
      unsubGoalLinks();
      unsubStudy();
      unsubDailyPlan();
      unsubSettings();
      unsubRestore();
      unsubResumed();
      if (typeof globalThis.removeEventListener === 'function') {
        globalThis.removeEventListener('focus', onVisibilityOrFocus);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener?.('visibilitychange', onVisibilityOrFocus);
      }
    },
  };
}
