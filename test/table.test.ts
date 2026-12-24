import assert from 'node:assert/strict';
import test from 'node:test';
import { nextSort, sortRows, type Sort } from '../src/table-sort.ts';

test('nextSort starts ascending and toggles direction on repeated clicks', () => {
  assert.deepEqual(nextSort(null, 'name'), { col: 'name', dir: 1 });
  assert.deepEqual(nextSort({ col: 'name', dir: 1 }, 'name'), { col: 'name', dir: -1 });
  assert.deepEqual(nextSort({ col: 'name', dir: -1 }, 'name'), { col: 'name', dir: 1 });
  assert.deepEqual(nextSort({ col: 'name', dir: -1 }, 'code'), { col: 'code', dir: 1 });
});

test('nextSort supports secondary time-within-date sorting when dateTime is enabled', () => {
  const byDateDesc: Sort = { col: 'date', dir: -1 };
  const withTimeAsc = nextSort(byDateDesc, 'time', true);
  assert.deepEqual(withTimeAsc, { col: 'date', dir: -1, then: { col: 'time', dir: 1 } });

  const withTimeDesc = nextSort(withTimeAsc, 'time', true);
  assert.deepEqual(withTimeDesc, { col: 'date', dir: -1, then: { col: 'time', dir: -1 } });

  // Clicking date while secondary time sort is active flips date and keeps time tie-breaker.
  const dateFlipped = nextSort(withTimeDesc, 'date', true);
  assert.deepEqual(dateFlipped, { col: 'date', dir: 1, then: { col: 'time', dir: -1 } });

  // Clicking a different column clears the secondary sort.
  assert.deepEqual(nextSort(dateFlipped, 'name', true), { col: 'name', dir: 1 });

  // Without dateTime mode, clicking time replaces date sort.
  assert.deepEqual(nextSort(byDateDesc, 'time', false), { col: 'time', dir: 1 });
});

test('sortRows returns input unchanged when sort is null and does not mutate when sorting', () => {
  const rows = [
    { id: 1, date: '2026-01-02', time: '09:00', name: 'Bob' },
    { id: 2, date: '2026-01-01', time: '10:00', name: 'Alice' },
    { id: 3, date: '2026-01-02', time: '08:00', name: 'Carol' },
  ];
  const value = (col: string) => (row: (typeof rows)[number]) => row[col as keyof typeof row];

  assert.equal(sortRows(rows, null, value), rows);

  const byDateThenTime = sortRows(
    rows,
    { col: 'date', dir: 1, then: { col: 'time', dir: 1 } },
    value,
  );
  assert.deepEqual(
    byDateThenTime.map((r) => r.id),
    [2, 3, 1],
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    [1, 2, 3],
  );

  const byDateDescThenTimeDesc = sortRows(
    rows,
    { col: 'date', dir: -1, then: { col: 'time', dir: -1 } },
    value,
  );
  assert.deepEqual(
    byDateDescThenTimeDesc.map((r) => r.id),
    [1, 3, 2],
  );
});
