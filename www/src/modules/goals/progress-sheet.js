/**
 * LifeOS Goal Progress Settings Bottom Sheet
 *
 * Lets users explicitly choose the single progress source for a goal
 * and configure study-time target / pre-goal session inclusion.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openBottomSheet } from '../../shared/ui/bottom-sheet.js';
import { showToast } from '../../shared/ui/toast.js';
import { resolveEffectiveProgressSource } from './link-service.js';

const SOURCE_OPTIONS = Object.freeze([
  {
    id: 'manual',
    title: 'Manual',
    description: 'Set completion percentage yourself (0–100%).',
    typeClass: 'goal',
  },
  {
    id: 'milestones',
    title: 'Milestones',
    description: 'Completed milestones divided by total milestones.',
    typeClass: 'goal',
  },
  {
    id: 'tasks',
    title: 'Linked Tasks',
    description: 'Completed linked tasks divided by available linked tasks.',
    typeClass: 'task',
  },
  {
    id: 'habits',
    title: 'Linked Habits',
    description: 'Scheduled adherence over target window, or consistency to date when open-ended.',
    typeClass: 'habit',
  },
  {
    id: 'study',
    title: 'Linked Study Time',
    description: 'Counted linked study duration divided by your explicit time target.',
    typeClass: 'study',
  },
]);

/**
 * Opens the Progress Settings sheet for `goal`.
 *
 * @param {Object} options
 * @param {import('./service.js').GoalRecord} options.goal
 * @param {import('./service.js').GoalMilestoneRecord[]} options.milestones
 * @param {(patch: Partial<import('./service.js').GoalRecord>) => Promise<void>} options.onSave
 * @param {(handler: () => boolean) => () => void} [options.pushBackInterceptor]
 */
export function openProgressSettingsSheet({ goal, milestones, onSave, pushBackInterceptor }) {
  let selectedSource = resolveEffectiveProgressSource(goal, milestones);
  let includePreGoal = Boolean(goal.includePreGoalStudySessions);

  const initialMins =
    typeof goal.targetStudyMinutes === 'number' && goal.targetStudyMinutes > 0
      ? Math.round(goal.targetStudyMinutes)
      : null;

  const hoursInput = createEl('input', {
    type: 'number',
    className: 'input',
    min: '0',
    max: '999',
    placeholder: '0',
    value: initialMins !== null ? String(Math.floor(initialMins / 60)) : '',
    'aria-label': 'Study target hours',
  });

  const minsInput = createEl('input', {
    type: 'number',
    className: 'input',
    min: '0',
    max: '59',
    placeholder: '0',
    value: initialMins !== null ? String(initialMins % 60) : '',
    'aria-label': 'Study target minutes',
  });

  const optionsList = createEl('div', { className: 'stack-xs', role: 'radiogroup', 'aria-label': 'Progress source' });
  const studyConfigBox = createEl('div', { className: 'card card--elevated stack-sm' });
  let sheetControl = { close: () => {} };

  function renderOptions() {
    clearEl(optionsList);
    for (const opt of SOURCE_OPTIONS) {
      const active = selectedSource === opt.id;
      optionsList.append(
        createEl(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': active ? 'true' : 'false',
            className: `source-option ${active ? 'is-selected' : ''}`,
            onClick: () => {
              selectedSource = /** @type {import('./link-service.js').GoalProgressSource} */ (opt.id);
              renderOptions();
              renderStudyConfig();
            },
          },
          [
            createEl('span', { className: `type-dot type-dot--${opt.typeClass}`, 'aria-hidden': 'true' }),
            createEl('div', { className: 'stack-xs', style: 'gap:2px;flex:1;min-width:0;' }, [
              createEl('span', { className: 't-body', style: 'font-weight:600;', text: opt.title }),
              createEl('span', { className: 't-micro', text: opt.description }),
            ]),
            active
              ? createEl('span', { className: 'badge badge--primary' }, [createIcon('check', 13)])
              : null,
          ].filter(Boolean)
        )
      );
    }
  }

  function renderStudyConfig() {
    clearEl(studyConfigBox);
    if (selectedSource !== 'study') {
      studyConfigBox.style.display = 'none';
      return;
    }
    studyConfigBox.style.display = 'flex';
    studyConfigBox.append(
      createEl('span', { className: 'field__label', text: 'Study Time Target (required for %)' }),
      createEl('div', { className: 'grid-2' }, [
        createEl('label', { className: 'field' }, [
          createEl('span', { className: 't-micro', text: 'Hours' }),
          hoursInput,
        ]),
        createEl('label', { className: 'field' }, [
          createEl('span', { className: 't-micro', text: 'Minutes' }),
          minsInput,
        ]),
      ]),
      createEl('div', { className: 'row-between' }, [
        createEl('div', { className: 'stack-xs', style: 'gap:2px;' }, [
          createEl('span', { className: 't-caption', style: 'color:var(--text-primary);font-weight:500;', text: 'Include sessions before start date' }),
          createEl('span', { className: 't-micro', text: 'Future-dated sessions are never counted.' }),
        ]),
        createEl('button', {
          type: 'button',
          className: `chip ${includePreGoal ? 'is-active' : ''}`,
          'aria-pressed': includePreGoal ? 'true' : 'false',
          text: includePreGoal ? 'On' : 'Off',
          onClick: () => {
            includePreGoal = !includePreGoal;
            renderStudyConfig();
          },
        }),
      ])
    );
  }

  const form = createEl('form', { className: 'stack-md' }, [
    optionsList,
    studyConfigBox,
    createEl('p', {
      className: 't-micro',
      text: 'Only the selected source drives the progress bar. Other linked activities stay visible as context. Deleting or archiving items excludes them from calculations and may change your percentage. Reaching 100% never completes a goal automatically.',
    }),
    createEl('button', {
      type: 'submit',
      className: 'btn btn--primary btn--block',
      text: 'Save Progress Settings',
    }),
  ]);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      /** @type {Partial<import('./service.js').GoalRecord>} */
      const patch = {
        progressSource: selectedSource,
      };

      if (selectedSource === 'study') {
        const rawH = hoursInput.value.trim();
        const rawM = minsInput.value.trim();
        if (rawH === '' && rawM === '') {
          patch.targetStudyMinutes = null;
        } else {
          const hrs = rawH === '' ? 0 : Number(rawH);
          const mins = rawM === '' ? 0 : Number(rawM);
          if (!Number.isFinite(hrs) || !Number.isFinite(mins) || hrs < 0 || mins < 0) {
            throw new Error('Enter a valid non-negative study target.');
          }
          const total = Math.round(hrs * 60 + mins);
          if (total <= 0) {
            throw new Error('Study target must be greater than 0 minutes.');
          }
          patch.targetStudyMinutes = total;
        }
        patch.includePreGoalStudySessions = includePreGoal;
      }

      await onSave(patch);
      sheetControl.close();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Unable to save progress settings.',
        variant: 'error',
      });
    }
  });

  renderOptions();
  renderStudyConfig();

  sheetControl = openBottomSheet({
    title: 'Progress Settings',
    content: form,
    pushBackInterceptor,
  });

  return sheetControl;
}
