import { cmpCells } from './format.ts';

export type Column = [label: string, key: string];
export interface Sort {
  col: string;
  dir: 1 | -1;
  then?: { col: string; dir: 1 | -1 };
}

/**
 * Next sort for a header click. With dateTime (Transactions): Time clicked while sorted by Date sorts the times
 * within each date (Date stays first); clicking Date again flips the dates and keeps that.
 *
 * @param cur - Current sort state.
 * @param key - Column key.
 * @param [dateTime] - Enable secondary time-within-date sorting.
 * @returns Next `Sort` state.
 */
export function nextSort(cur: Sort | null, key: string, dateTime = false): Sort {
  if (dateTime && cur && cur.col === 'date') {
    if (key === 'time')
      return {
        col: 'date',
        dir: cur.dir,
        then: { col: 'time', dir: cur.then ? (-cur.then.dir as 1 | -1) : 1 },
      };
    if (key === 'date' && cur.then) return { ...cur, dir: -cur.dir as 1 | -1 };
  }
  return { col: key, dir: cur && cur.col === key && !cur.then ? (-cur.dir as 1 | -1) : 1 };
}

/**
 * Rows sorted by `sort`; value(col) gives the value a column sorts on.
 *
 * @param rows - Input rows.
 * @param sort - Active sort specification.
 * @param value - Value extractor by column key.
 * @returns Sorted copy of rows.
 */
export function sortRows<R>(
  rows: R[],
  sort: Sort | null,
  value: (col: string) => (row: R) => unknown,
): R[] {
  if (!sort) return rows;
  const first = value(sort.col);
  const then = sort.then;
  const second = then && value(then.col);
  return [...rows].sort(
    (a, b) =>
      cmpCells(first(a), first(b)) * sort.dir ||
      (second && then ? cmpCells(second(a), second(b)) * then.dir : 0),
  );
}
