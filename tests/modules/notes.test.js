import test from 'node:test';
import assert from 'node:assert/strict';

import { createDatabaseClient } from '../../www/src/core/db.js';
import { createEventBus } from '../../www/src/core/event-bus.js';
import { parseFormattedBlocks, tokenizeInline } from '../../www/src/modules/notes/formatter.js';
import {
  buildJournalMonthGrid,
  createNotesService,
  getJournalEntryId,
  normalizeJournalInput,
  normalizeNoteInput,
  normalizeTags,
  queryJournalEntries,
  queryNotes,
} from '../../www/src/modules/notes/service.js';
import { createFakeIndexedDB } from '../helpers/fake-idb.js';

test('normalizeTags and normalizeNoteInput validate and deduplicate fields', () => {
  assert.throws(() => normalizeNoteInput({ title: '  ', body: '   ' }), /required/i);
  assert.deepEqual(normalizeTags('Study, ideas, study,  '), ['Study', 'ideas']);

  const note = normalizeNoteInput({
    title: '',
    body: 'Body only note',
    tags: ['Personal', 'personal'],
    pinned: true,
  });
  assert.equal(note.title, 'Untitled Note');
  assert.deepEqual(note.tags, ['Personal']);
  assert.equal(note.pinned, true);
});

test('formatter parses headings, bullet lists, bold, and italic safely', () => {
  const blocks = parseFormattedBlocks('# Main\n## Sub\n- One **bold** item\n* Two *italic* item\nPlain line');
  assert.equal(blocks[0].type, 'h1');
  assert.equal(blocks[1].type, 'h2');
  assert.equal(blocks[2].type, 'ul');
  assert.equal(blocks[2].items?.length, 2);
  assert.equal(blocks[3].type, 'p');

  const inline = tokenizeInline('Hello **world** and *life*');
  assert.deepEqual(inline, [
    { type: 'text', value: 'Hello ' },
    { type: 'bold', value: 'world' },
    { type: 'text', value: ' and ' },
    { type: 'italic', value: 'life' },
  ]);
});

test('notesService supports note CRUD, pinning, search, and sorting', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_notes_crud' });
  const bus = createEventBus();
  const svc = createNotesService(client, bus);

  const a = await svc.createNote({
    title: 'Beta Architecture',
    body: 'IndexedDB schema design',
    tags: ['Work', 'Offline'],
  });
  const b = await svc.createNote({
    title: 'Alpha Ideas',
    body: 'Daily mindfulness prompts',
    tags: ['Ideas'],
  });

  await svc.togglePin(a.id);
  const all = await svc.listAll();

  // Pinned note stays first even when sorting A-Z
  const sortedAlpha = queryNotes(all, { sortBy: 'title' });
  assert.deepEqual(sortedAlpha.map((n) => n.id), [a.id, b.id]);

  // Search across title, body, and tags
  assert.equal(queryNotes(all, { search: 'mindfulness' }).length, 1);
  assert.equal(queryNotes(all, { search: 'offline' }).length, 1);
  assert.equal(queryNotes(all, { search: 'alpha' }).length, 1);

  const updated = await svc.updateNote(b.id, { title: 'Alpha Revised', body: 'Updated body' });
  assert.equal(updated.title, 'Alpha Revised');

  await svc.deleteRecord(a.id);
  assert.equal(queryNotes(await svc.listAll()).length, 1);
});

test('daily journal enforces one entry per local calendar date and builds month calendar', async () => {
  const client = createDatabaseClient({ idb: createFakeIndexedDB(), name: 'test_journal' });
  const svc = createNotesService(client, createEventBus());

  assert.throws(() => normalizeJournalInput({ date: 'invalid', body: 'hi' }), /Invalid local date/i);
  assert.throws(() => normalizeJournalInput({ date: '2026-12-17', body: '  ' }), /Write something/i);

  const first = await svc.saveJournalEntry({
    date: '2026-12-17',
    title: 'Morning',
    body: 'Started Phase 3 Stage 3.',
    tags: ['Personal'],
  });
  assert.equal(first.id, getJournalEntryId('2026-12-17'));

  // Saving again for same date updates instead of creating a duplicate
  const second = await svc.saveJournalEntry({
    date: '2026-12-17',
    title: 'Evening',
    body: 'Completed Notes & Journal.',
    tags: ['Personal', 'Reflection'],
  });
  assert.equal(second.id, first.id);

  const entries = queryJournalEntries(await svc.listAll());
  assert.equal(entries.length, 1);
  assert.equal(entries[0].body, 'Completed Notes & Journal.');

  const febLeap = buildJournalMonthGrid(
    2024,
    1,
    new Set(['2024-02-29']),
    '2024-02-29',
    '2024-02-29'
  );
  const leapDay = febLeap.cells.find((c) => !c.blank && c.dateKey === '2024-02-29');
  assert.equal(leapDay?.hasEntry, true);
  assert.equal(leapDay?.isSelected, true);
  assert.equal(febLeap.cells.filter((c) => !c.blank).length, 29);
});
