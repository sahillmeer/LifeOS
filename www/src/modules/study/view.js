/**
 * LifeOS Study Tracker UI View
 *
 * Focus timer with timestamp-based persistence, subject & topic management,
 * manual session logging, targets, distribution bars, and session history.
 */

import { clearEl, createEl } from '../../shared/utils/dom.js';
import { formatRelativeDateKey, toLocalDateKey } from '../../shared/utils/date.js';
import { formatCount } from '../../shared/utils/format.js';
import { createIcon } from '../../shared/ui/icon.js';
import { openBottomSheet } from '../../shared/ui/bottom-sheet.js';
import { openConfirmDialog } from '../../shared/ui/dialog.js';
import { createEmptyState } from '../../shared/ui/empty-state.js';
import { showToast } from '../../shared/ui/toast.js';
import { settingsService } from '../settings/service.js';
import {
  SUBJECT_COLORS,
  computeElapsedMs,
  formatDurationClock,
  formatDurationHuman,
  studyService,
  summarizeStudyProgress,
} from './service.js';

/**
 * Opens Create / Edit Subject + Topics bottom sheet.
 */
export function openSubjectManagerSheet({ subject = null, pushBackInterceptor, onChanged }) {
  const isEdit = Boolean(subject);
  let selectedColor = subject?.color ?? SUBJECT_COLORS[0];
  let currentSubject = subject;
  let sheet = { close: () => {} };

  const nameInput = createEl('input', {
    type: 'text',
    className: 'input',
    placeholder: 'e.g. Computer Science, Biology',
    value: subject?.name ?? '',
    maxlength: 60,
    required: true,
  });

  const colorRow = createEl('div', { className: 'color-swatch-row' });
  const renderSwatches = () => {
    clearEl(colorRow);
    for (const color of SUBJECT_COLORS) {
      colorRow.append(
        createEl('button', {
          type: 'button',
          className: `color-swatch ${selectedColor === color ? 'is-selected' : ''}`,
          style: `background-color: ${color};`,
          'aria-label': `Select color ${color}`,
          'aria-pressed': selectedColor === color ? 'true' : 'false',
          onClick: () => {
            selectedColor = color;
            renderSwatches();
          },
        })
      );
    }
  };
  renderSwatches();

  const form = createEl('form', { className: 'stack-md' }, [
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Subject Name' }),
      nameInput,
    ]),
    createEl('div', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Accent Color' }),
      colorRow,
    ]),
    createEl('button', {
      type: 'submit',
      className: 'btn btn--primary btn--block',
      text: isEdit ? 'Save Subject' : 'Create Subject',
    }),
  ]);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      if (isEdit && currentSubject) {
        currentSubject = await studyService.updateSubject(currentSubject.id, {
          name: nameInput.value,
          color: selectedColor,
        });
        showToast({ message: 'Subject updated.', variant: 'success' });
      } else {
        await studyService.createSubject({
          name: nameInput.value,
          color: selectedColor,
        });
        showToast({ message: 'Subject created.', variant: 'success' });
      }
      sheet.close();
      await onChanged();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Unable to save subject.',
        variant: 'error',
      });
    }
  });

  const sections = [form];

  if (isEdit && currentSubject) {
    const topicInput = createEl('input', {
      type: 'text',
      className: 'input',
      placeholder: 'Add a topic (e.g. Algorithms)',
      maxlength: 60,
    });
    const topicList = createEl('div', { className: 'chip-grid' });

    const renderTopics = () => {
      clearEl(topicList);
      const topics = currentSubject.topics ?? [];
      if (topics.length === 0) {
        topicList.append(
          createEl('span', { className: 't-micro', text: 'No topics added yet.' })
        );
        return;
      }
      for (const topic of topics) {
        topicList.append(
          createEl('span', { className: 'chip is-active' }, [
            createEl('span', { text: topic.name }),
            createEl(
              'button',
              {
                type: 'button',
                'aria-label': `Remove topic ${topic.name}`,
                style: 'display:inline-flex;align-items:center;padding:4px;',
                onClick: async () => {
                  currentSubject = await studyService.removeTopic(currentSubject.id, topic.id);
                  renderTopics();
                  await onChanged();
                },
              },
              [createIcon('x', 14)]
            ),
          ])
        );
      }
    };
    renderTopics();

    const addTopicForm = createEl('form', { className: 'row-center' }, [
      createEl('div', { style: 'flex:1;' }, [topicInput]),
      createEl('button', {
        type: 'submit',
        className: 'btn btn--secondary',
        text: 'Add',
      }),
    ]);

    addTopicForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        currentSubject = await studyService.addTopic(currentSubject.id, topicInput.value);
        topicInput.value = '';
        renderTopics();
        await onChanged();
      } catch (err) {
        showToast({
          message: err instanceof Error ? err.message : 'Unable to add topic.',
          variant: 'error',
        });
      }
    });

    const deleteSubjectBtn = createEl(
      'button',
      {
        type: 'button',
        className: 'btn btn--danger btn--block',
        onClick: async () => {
          const confirmed = await openConfirmDialog({
            title: 'Delete Subject?',
            message: `Delete "${currentSubject.name}"? Past logged study sessions will still remain in your history.`,
            confirmLabel: 'Delete Subject',
            cancelLabel: 'Cancel',
            danger: true,
            pushBackInterceptor,
          });
          if (!confirmed) return;
          await studyService.deleteSubject(currentSubject.id);
          sheet.close();
          showToast({ message: 'Subject deleted.', variant: 'info' });
          await onChanged();
        },
      },
      [createIcon('trash', 18), 'Delete Subject']
    );

    sections.push(
      createEl('hr', { className: 'divider' }),
      createEl('div', { className: 'stack-sm' }, [
        createEl('span', { className: 'field__label', text: 'Topics' }),
        addTopicForm,
        topicList,
      ]),
      createEl('hr', { className: 'divider' }),
      deleteSubjectBtn
    );
  }

  sheet = openBottomSheet({
    title: isEdit ? 'Manage Subject' : 'New Subject',
    content: sections,
    pushBackInterceptor,
  });

  setTimeout(() => nameInput.focus(), 60);
}

/**
 * Opens Manual / Edit Study Session bottom sheet.
 */
export function openSessionEditorSheet({
  session = null,
  subjects,
  pushBackInterceptor,
  onSaved,
}) {
  const isEdit = Boolean(session);
  const todayKey = toLocalDateKey();

  const initialMins = session ? Math.max(1, Math.round(session.durationSeconds / 60)) : 45;
  const hrsInit = Math.floor(initialMins / 60);
  const minsInit = initialMins % 60;

  const subjectSelect = createEl('select', { className: 'select', 'aria-label': 'Subject' });
  const customSubjectInput = createEl('input', {
    type: 'text',
    className: 'input',
    placeholder: 'Subject name',
    value: session?.subject ?? '',
    maxlength: 60,
  });
  const topicSelect = createEl('select', { className: 'select', 'aria-label': 'Topic' });

  const populateSubjects = () => {
    clearEl(subjectSelect);
    for (const s of subjects) {
      subjectSelect.append(createEl('option', { value: s.id, text: s.name }));
    }
    subjectSelect.append(createEl('option', { value: '__custom__', text: 'Custom subject…' }));

    if (session?.subjectId && subjects.some((s) => s.id === session.subjectId)) {
      subjectSelect.value = session.subjectId;
    } else if (!session && subjects.length > 0) {
      subjectSelect.value = subjects[0].id;
    } else {
      subjectSelect.value = '__custom__';
    }
  };

  const syncTopicOptions = () => {
    const chosenId = subjectSelect.value;
    const isCustom = chosenId === '__custom__';
    customSubjectInput.style.display = isCustom ? 'block' : 'none';

    clearEl(topicSelect);
    topicSelect.append(createEl('option', { value: '', text: 'No specific topic' }));

    const subj = subjects.find((s) => s.id === chosenId);
    for (const t of subj?.topics ?? []) {
      topicSelect.append(createEl('option', { value: t.id, text: t.name }));
    }

    if (session?.topicId && subj?.topics?.some((t) => t.id === session.topicId)) {
      topicSelect.value = session.topicId;
    }
  };

  populateSubjects();
  syncTopicOptions();
  subjectSelect.addEventListener('change', syncTopicOptions);

  const dateInput = createEl('input', {
    type: 'date',
    className: 'input',
    value: session?.date ?? todayKey,
    required: true,
  });

  const hoursInput = createEl('input', {
    type: 'number',
    className: 'input',
    min: '0',
    max: '24',
    value: String(hrsInit),
    'aria-label': 'Hours',
  });

  const minsInput = createEl('input', {
    type: 'number',
    className: 'input',
    min: '0',
    max: '59',
    value: String(minsInit),
    'aria-label': 'Minutes',
  });

  const notesInput = createEl('textarea', {
    className: 'textarea',
    placeholder: 'What did you study?',
    maxlength: 400,
  });
  notesInput.value = session?.notes ?? '';

  const form = createEl('form', { className: 'stack-md' }, [
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Subject' }),
      subjectSelect,
    ]),
    customSubjectInput,
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Topic (optional)' }),
      topicSelect,
    ]),
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Date' }),
      dateInput,
    ]),
    createEl('div', { className: 'grid-2' }, [
      createEl('label', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Hours' }),
        hoursInput,
      ]),
      createEl('label', { className: 'field' }, [
        createEl('span', { className: 'field__label', text: 'Minutes' }),
        minsInput,
      ]),
    ]),
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Notes (optional)' }),
      notesInput,
    ]),
    createEl('button', {
      type: 'submit',
      className: 'btn btn--primary btn--block',
      text: isEdit ? 'Save Session' : 'Log Study Session',
    }),
  ]);

  let sheet = { close: () => {} };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const totalSeconds =
        (Math.max(0, Number(hoursInput.value) || 0) * 60 +
          Math.max(0, Number(minsInput.value) || 0)) *
        60;

      const selectedSubj = subjects.find((s) => s.id === subjectSelect.value);
      const selectedTopic = selectedSubj?.topics?.find((t) => t.id === topicSelect.value);

      const payload = {
        subjectId: selectedSubj ? selectedSubj.id : null,
        subject: selectedSubj ? selectedSubj.name : customSubjectInput.value,
        topicId: selectedTopic ? selectedTopic.id : null,
        topic: selectedTopic ? selectedTopic.name : '',
        date: dateInput.value,
        durationSeconds: totalSeconds,
        notes: notesInput.value,
      };

      if (isEdit && session) {
        await studyService.updateSession(session.id, payload);
        showToast({ message: 'Study session updated.', variant: 'success' });
      } else {
        await studyService.createManualSession(payload);
        showToast({ message: 'Study session logged.', variant: 'success' });
      }
      sheet.close();
      await onSaved();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Unable to save study session.',
        variant: 'error',
      });
    }
  });

  sheet = openBottomSheet({
    title: isEdit ? 'Edit Study Session' : 'Log Study Session',
    content: form,
    pushBackInterceptor,
  });
}

/**
 * Opens Study Targets editor bottom sheet.
 */
function openTargetsSheet({ targets, pushBackInterceptor, onSaved }) {
  const dailyInput = createEl('input', {
    type: 'number',
    className: 'input',
    min: '5',
    max: '1440',
    value: String(targets.dailyMinutes),
    required: true,
  });
  const weeklyInput = createEl('input', {
    type: 'number',
    className: 'input',
    min: '5',
    max: '10080',
    value: String(targets.weeklyMinutes),
    required: true,
  });

  let sheet = { close: () => {} };

  const form = createEl('form', { className: 'stack-md' }, [
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Daily Target (minutes)' }),
      dailyInput,
    ]),
    createEl('label', { className: 'field' }, [
      createEl('span', { className: 'field__label', text: 'Weekly Target (minutes)' }),
      weeklyInput,
    ]),
    createEl('button', {
      type: 'submit',
      className: 'btn btn--primary btn--block',
      text: 'Save Targets',
    }),
  ]);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await studyService.updateTargets({
        dailyMinutes: dailyInput.value,
        weeklyMinutes: weeklyInput.value,
      });
      sheet.close();
      showToast({ message: 'Study targets updated.', variant: 'success' });
      await onSaved();
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Invalid target values.',
        variant: 'error',
      });
    }
  });

  sheet = openBottomSheet({
    title: 'Study Targets',
    content: form,
    pushBackInterceptor,
  });
}

/**
 * Mounts the Study Tracker module into `container`.
 */
export async function mountStudyView(container, { pushBackInterceptor, onEvent }) {
  const root = createEl('div', { className: 'stack-md animate-in' });
  container.append(root);

  let selectedSubjectId = '';
  let selectedTopicId = '';
  /** @type {import('./service.js').ActiveStudyTimer | null} */
  let liveTimer = null;
  /** @type {HTMLElement | null} */
  let clockEl = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let tickerId = null;
  let isDisposed = false;

  const updateClockDisplay = () => {
    if (!clockEl) return;
    const elapsedSec = Math.floor(computeElapsedMs(liveTimer, Date.now()) / 1000);
    clockEl.textContent = formatDurationClock(elapsedSec);
  };

  const syncTicker = () => {
    if (tickerId) {
      clearInterval(tickerId);
      tickerId = null;
    }
    if (liveTimer?.status === 'running') {
      tickerId = setInterval(updateClockDisplay, 500);
    }
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      updateClockDisplay();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  let cachedSubjects = [];

  async function render() {
    const [subjects, sessions, targets, timer, prefs] = await Promise.all([
      studyService.listSubjects(),
      studyService.listSessions(),
      studyService.getTargets(),
      studyService.getActiveTimer(),
      settingsService.getPreferences(),
    ]);

    if (isDisposed) return;

    cachedSubjects = subjects;
    liveTimer = timer;
    const todayKey = toLocalDateKey();
    const summary = summarizeStudyProgress({ sessions, subjects, targets, todayKey });

    if (selectedSubjectId && !subjects.some((s) => s.id === selectedSubjectId)) {
      selectedSubjectId = '';
      selectedTopicId = '';
    }
    if (!selectedSubjectId && prefs.defaultStudySubjectId && subjects.some((s) => s.id === prefs.defaultStudySubjectId)) {
      selectedSubjectId = prefs.defaultStudySubjectId;
    }
    if (!selectedSubjectId && subjects.length > 0) {
      selectedSubjectId = subjects[0].id;
    }

    clearEl(root);

    // 1. Focus Timer Card
    clockEl = createEl('div', {
      className: 'timer-clock',
      'aria-live': 'off',
      text: formatDurationClock(Math.floor(computeElapsedMs(liveTimer, Date.now()) / 1000)),
    });

    const timerBadgeText = liveTimer
      ? liveTimer.status === 'running'
        ? 'Focusing'
        : 'Paused'
      : 'Ready';
    const timerBadgeClass = liveTimer
      ? liveTimer.status === 'running'
        ? 'badge--success'
        : 'badge--warning'
      : 'badge--neutral';

    const isRunning = liveTimer?.status === 'running';
    const timerCard = createEl('section', { className: `mod-hero mod-hero--study ${isRunning ? 'is-focusing' : ''} stack-sm` }, [
      createEl('div', { className: 'mod-card-head' }, [
        createEl('div', { className: 'mod-card-head__left' }, [
          createEl('span', { className: 'mod-icon-box mod-icon-box--study', 'aria-hidden': 'true' }, [
            createIcon('bookOpen', 17),
          ]),
          createEl('div', { className: 'mod-card-head__text' }, [
            createEl('span', { className: 'mod-card-head__title', text: 'Focus Timer' }),
            createEl('span', {
              className: 'mod-card-head__sub',
              style: 'color: var(--accent-study-strong);',
              text: isRunning ? 'Deep work session running' : liveTimer ? 'Session paused' : 'Ready when you are',
            }),
          ]),
        ]),
        createEl('span', { className: `badge ${timerBadgeClass}`, text: timerBadgeText }),
      ]),
      clockEl,
    ]);

    if (liveTimer) {
      const activeContextLabel = liveTimer.topicName
        ? `${liveTimer.subjectName} · ${liveTimer.topicName}`
        : liveTimer.subjectName;
      timerCard.append(createEl('span', { className: 't-caption', text: activeContextLabel }));

      const primaryBtn =
        liveTimer.status === 'running'
          ? createEl(
              'button',
              {
                type: 'button',
                className: 'btn btn--secondary',
                onClick: async () => {
                  await studyService.pauseTimer(Date.now());
                  await render();
                },
              },
              [createIcon('pause', 18), 'Pause']
            )
          : createEl(
              'button',
              {
                type: 'button',
                className: 'btn btn--primary',
                onClick: async () => {
                  await studyService.resumeTimer(Date.now());
                  await render();
                },
              },
              [createIcon('play', 18), 'Resume']
            );

      const finishBtn = createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--primary',
          onClick: async () => {
            const saved = await studyService.finishTimer(Date.now());
            showToast({
              message: `Saved ${formatDurationHuman(saved.durationSeconds)} study session.`,
              variant: 'success',
            });
            await render();
          },
        },
        [createIcon('check', 18), 'Finish']
      );

      const discardBtn = createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--danger btn--block',
          onClick: async () => {
            const ok = await openConfirmDialog({
              title: 'Discard Timer?',
              message: 'Current un-saved focus timer progress will be cleared.',
              confirmLabel: 'Discard',
              cancelLabel: 'Keep Timer',
              danger: true,
              pushBackInterceptor,
            });
            if (!ok) return;
            await studyService.discardTimer();
            showToast({ message: 'Timer discarded.', variant: 'info' });
            await render();
          },
        },
        ['Discard Session']
      );

      timerCard.append(createEl('div', { className: 'grid-2' }, [primaryBtn, finishBtn]), discardBtn);
    } else {
      const subjSelect = createEl('select', {
        className: 'select',
        'aria-label': 'Select subject for timer',
      });
      if (subjects.length === 0) {
        subjSelect.append(createEl('option', { value: '', text: 'General Study' }));
      } else {
        for (const s of subjects) {
          subjSelect.append(createEl('option', { value: s.id, text: s.name }));
        }
        subjSelect.value = selectedSubjectId;
      }

      const topicSelect = createEl('select', {
        className: 'select',
        'aria-label': 'Select topic for timer',
      });

      const fillTopics = () => {
        clearEl(topicSelect);
        topicSelect.append(createEl('option', { value: '', text: 'Any topic' }));
        const subj = subjects.find((s) => s.id === subjSelect.value);
        for (const t of subj?.topics ?? []) {
          topicSelect.append(createEl('option', { value: t.id, text: t.name }));
        }
        if (selectedTopicId && subj?.topics?.some((t) => t.id === selectedTopicId)) {
          topicSelect.value = selectedTopicId;
        } else {
          selectedTopicId = '';
        }
      };

      fillTopics();
      subjSelect.addEventListener('change', () => {
        selectedSubjectId = subjSelect.value;
        selectedTopicId = '';
        fillTopics();
      });
      topicSelect.addEventListener('change', () => {
        selectedTopicId = topicSelect.value;
      });

      const startBtn = createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--primary',
          onClick: async () => {
            const subj = subjects.find((s) => s.id === subjSelect.value);
            const topic = subj?.topics?.find((t) => t.id === topicSelect.value);
            await studyService.startTimer(
              {
                subjectId: subj ? subj.id : null,
                subjectName: subj ? subj.name : 'General Study',
                topicId: topic ? topic.id : null,
                topicName: topic ? topic.name : '',
              },
              Date.now()
            );
            await render();
          },
        },
        [createIcon('play', 18), 'Start']
      );

      const manualBtn = createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary',
          onClick: () =>
            openSessionEditorSheet({
              session: null,
              subjects,
              pushBackInterceptor,
              onSaved: render,
            }),
        },
        [createIcon('plus', 18), 'Log Past']
      );

      timerCard.append(
        createEl('div', { className: 'grid-2' }, [subjSelect, topicSelect]),
        createEl('div', { className: 'grid-2' }, [startBtn, manualBtn])
      );
    }

    syncTicker();
    root.append(timerCard);

    // 2. Daily & Weekly Targets Summary
    const targetsCard = createEl('section', { className: 'card card--study stack-sm' }, [
      createEl('div', { className: 'row-between' }, [
        createEl('h2', { className: 't-heading', text: 'Study Progress' }),
        createEl('button', {
          type: 'button',
          className: 'text-link',
          text: 'Edit targets',
          onClick: () =>
            openTargetsSheet({ targets, pushBackInterceptor, onSaved: render }),
        }),
      ]),
      createEl('div', { className: 'stat-grid' }, [
        createEl('div', { className: 'stat-tile' }, [
          createEl('span', { className: 'stat-tile__val', text: formatDurationHuman(summary.todaySeconds) }),
          createEl('span', { className: 't-micro', text: 'Today' }),
        ]),
        createEl('div', { className: 'stat-tile' }, [
          createEl('span', { className: 'stat-tile__val', text: formatDurationHuman(summary.weekSeconds) }),
          createEl('span', { className: 't-micro', text: 'Last 7 days' }),
        ]),
        createEl('div', { className: 'stat-tile' }, [
          createEl('span', { className: 'stat-tile__val', text: formatDurationHuman(summary.totalSeconds) }),
          createEl('span', { className: 't-micro', text: 'Total logged' }),
        ]),
      ]),
      createEl('div', { className: 'stack-xs' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('span', {
            className: 't-micro',
            text: `Daily target (${formatDurationHuman(summary.dailyTargetSeconds)})`,
          }),
          createEl('span', { className: 't-micro t-num', text: `${summary.dailyProgressPct}%` }),
        ]),
        createEl('div', { className: 'progress-track' }, [
          createEl('div', { className: 'progress-fill progress-fill--study', style: `width: ${summary.dailyProgressPct}%` }),
        ]),
      ]),
      createEl('div', { className: 'stack-xs' }, [
        createEl('div', { className: 'row-between' }, [
          createEl('span', {
            className: 't-micro',
            text: `Weekly target (${formatDurationHuman(summary.weeklyTargetSeconds)})`,
          }),
          createEl('span', { className: 't-micro t-num', text: `${summary.weeklyProgressPct}%` }),
        ]),
        createEl('div', { className: 'progress-track' }, [
          createEl('div', { className: 'progress-fill progress-fill--study', style: `width: ${summary.weeklyProgressPct}%` }),
        ]),
      ]),
    ]);
    root.append(targetsCard);

    // 3. Subjects & Topics
    const subjHeader = createEl('div', { className: 'row-between' }, [
      createEl('h2', { className: 't-heading', text: 'Subjects & Topics' }),
      createEl(
        'button',
        {
          type: 'button',
          className: 'btn btn--secondary',
          onClick: () =>
            openSubjectManagerSheet({
              subject: null,
              pushBackInterceptor,
              onChanged: render,
            }),
        },
        [createIcon('plus', 18), 'Subject']
      ),
    ]);

    const subjSection = createEl('section', { className: 'stack-sm' }, [subjHeader]);
    if (subjects.length === 0) {
      subjSection.append(
        createEmptyState({
          icon: 'bookOpen',
          title: 'Add your study subjects',
          description: 'Organize study time by subject and topics like Mathematics or Biology.',
          action: createEl('button', {
            type: 'button',
            className: 'btn btn--primary',
            text: 'Create Subject',
            onClick: () =>
              openSubjectManagerSheet({
                subject: null,
                pushBackInterceptor,
                onChanged: render,
              }),
          }),
        })
      );
    } else {
      const subjList = createEl('div', { className: 'stack-xs' });
      for (const subj of subjects) {
        const dist = summary.subjectDistribution.find((d) => d.subjectId === subj.id);
        subjList.append(
          createEl(
            'button',
            {
              type: 'button',
              className: 'list-row',
              onClick: () =>
                openSubjectManagerSheet({
                  subject: subj,
                  pushBackInterceptor,
                  onChanged: render,
                }),
            },
            [
              createEl('div', { className: 'row-center' }, [
                createEl('span', { className: 'color-dot', style: `background:${subj.color};` }),
                createEl('div', { className: 'stack-xs' }, [
                  createEl('span', { className: 't-body', text: subj.name }),
                  createEl('span', {
                    className: 't-micro',
                    text: `${formatCount(subj.topics?.length ?? 0, 'topic')} · ${formatDurationHuman(dist?.totalSeconds ?? 0)}`,
                  }),
                ]),
              ]),
              createIcon('chevronRight', 18),
            ]
          )
        );
      }
      subjSection.append(subjList);
    }
    root.append(subjSection);

    // 4. Subject Time Distribution
    if (summary.subjectDistribution.length > 0) {
      const distCard = createEl('section', { className: 'card stack-sm' }, [
        createEl('h2', { className: 't-heading', text: 'Subject Distribution' }),
        ...summary.subjectDistribution.map((item) =>
          createEl('div', { className: 'stack-xs' }, [
            createEl('div', { className: 'row-between' }, [
              createEl('div', { className: 'row-center' }, [
                createEl('span', { className: 'color-dot', style: `background:${item.color};` }),
                createEl('span', { className: 't-caption', text: item.subjectName }),
              ]),
              createEl('span', {
                className: 't-micro t-num',
                text: `${formatDurationHuman(item.totalSeconds)} (${item.percentage}%)`,
              }),
            ]),
            createEl('div', { className: 'dist-bar-track' }, [
              createEl('div', {
                className: 'dist-bar-fill',
                style: `width:${item.percentage}%;background:${item.color};`,
              }),
            ]),
          ])
        ),
      ]);
      root.append(distCard);
    }

    // 5. Session History
    const historyHeader = createEl('div', { className: 'row-between' }, [
      createEl('h2', { className: 't-heading', text: 'Session History' }),
      createEl('span', { className: 't-micro', text: formatCount(sessions.length, 'session') }),
    ]);
    const historySection = createEl('section', { className: 'stack-sm' }, [historyHeader]);

    if (sessions.length === 0) {
      historySection.append(
        createEmptyState({
          icon: 'clock',
          title: 'No study sessions yet',
          description: 'Start the focus timer above or log a completed session manually.',
        })
      );
    } else {
      const list = createEl('div', { className: 'stack-xs' });
      for (const session of sessions) {
        const metaBadges = [
          createEl('span', {
            className: 'badge badge--primary',
            text: formatDurationHuman(session.durationSeconds),
          }),
          createEl('span', {
            className: 'badge badge--neutral',
            text: formatRelativeDateKey(session.date, todayKey),
          }),
          createEl('span', {
            className: 'badge badge--neutral',
            text: session.source === 'manual' ? 'Manual' : 'Timer',
          }),
        ];

        list.append(
          createEl('article', { className: 'task-card' }, [
            createEl(
              'button',
              {
                type: 'button',
                className: 'task-card__body',
                style: 'padding-left: var(--space-3);',
                onClick: () =>
                  openSessionEditorSheet({
                    session,
                    subjects,
                    pushBackInterceptor,
                    onSaved: render,
                  }),
              },
              [
                createEl('span', {
                  className: 'task-card__title',
                  text: session.topic ? `${session.subject} · ${session.topic}` : session.subject,
                }),
                session.notes
                  ? createEl('span', { className: 't-caption', text: session.notes })
                  : null,
                createEl('div', { className: 'task-card__meta' }, metaBadges),
              ]
            ),
            createEl(
              'button',
              {
                type: 'button',
                className: 'icon-btn',
                'aria-label': `Delete ${session.subject} session`,
                onClick: async () => {
                  const ok = await openConfirmDialog({
                    title: 'Delete Study Session?',
                    message: `Remove this ${formatDurationHuman(session.durationSeconds)} session for ${session.subject}?`,
                    confirmLabel: 'Delete',
                    cancelLabel: 'Cancel',
                    danger: true,
                    pushBackInterceptor,
                  });
                  if (!ok) return;
                  await studyService.deleteSession(session.id);
                  showToast({ message: 'Study session deleted.', variant: 'info' });
                  await render();
                },
              },
              [createIcon('trash', 18)]
            ),
          ])
        );
      }
      historySection.append(list);
    }

    root.append(historySection);
  }

  await render();

  const unsubQuick = onEvent('ui:quick-add-study', () =>
    openSessionEditorSheet({
      session: null,
      subjects: cachedSubjects,
      pushBackInterceptor,
      onSaved: render,
    })
  );
  const unsubRestore = onEvent('backup:restored', render);

  return {
    unmount() {
      isDisposed = true;
      if (tickerId) clearInterval(tickerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      unsubQuick();
      unsubRestore();
    },
  };
}
