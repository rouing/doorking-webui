import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from 'material/react';
import { usePhone } from './phone.ts';
import { nextSort, sortRows, type Column, type Sort } from './table-sort.ts';
import { Inline, TableCell, TableHead, TableRow, TableSortButton, Typography } from './ui/index.ts';

export { nextSort, sortRows, type Column, type Sort };

interface SortHeadProps {
  cols: Column[];
  sort: Sort | null;
  onSort: (key: string) => void;
  title?: (key: string) => string;
  leading?: ReactNode;
}

/**
 * Header row whose cells sort the table via keyboard-accessible `TableSortButton`.
 *
 * @param props - Component props.
 * @returns Rendered table head.
 */
export function SortHead({ cols, sort, onSort, title, leading }: SortHeadProps) {
  return (
    <TableHead className="sort-head">
      <TableRow>
        {leading}
        {cols.map(([label, key]) => {
          const isPrimary = Boolean(sort && sort.col === key);
          const secondary = sort?.then;
          const isSecondary = Boolean(secondary && secondary.col === key);
          const active = isPrimary || isSecondary;
          const dir =
            isPrimary && sort
              ? sort.dir > 0
                ? 'asc'
                : 'desc'
              : isSecondary && secondary
                ? secondary.dir > 0
                  ? 'asc'
                  : 'desc'
                : 'asc';
          const ariaSort = active ? (dir === 'asc' ? 'ascending' : 'descending') : undefined;
          return (
            <TableCell
              header
              key={key}
              aria-sort={ariaSort}
              style={{ whiteSpace: 'nowrap' }}
              title={title ? title(key) : 'Click to sort'}
            >
              <TableSortButton active={active} direction={dir} onClick={() => onSort(key)}>
                {label}
                {isPrimary && secondary ? ' (1)' : isSecondary ? ' (2)' : ''}
              </TableSortButton>
            </TableCell>
          );
        })}
      </TableRow>
    </TableHead>
  );
}

const PAGE_ROWS = 2000;
const PHONE_ROWS = 100;

interface ShownRows {
  limit: number;
  more: ReactNode;
  showMore: () => void;
}

/**
 * Progressive paging helper for long tables.
 *
 * @param total - Total row count.
 * @param reset - Reset key.
 * @returns Paging state and Show More controls.
 */
export function useShownRows(total: number, reset: unknown, stepOverride?: number): ShownRows {
  const isPhone = usePhone();
  const step = stepOverride ?? (isPhone ? PHONE_ROWS : PAGE_ROWS);
  const [pages, setPages] = useState(1);
  useEffect(() => {
    setPages(1);
  }, [reset]);
  const showMore = useCallback(() => setPages((shown) => shown + 1), []);
  const limit = step * pages;
  const more =
    total > limit ? (
      <Inline gap={16} align="center" wrap>
        <Typography variant="bodyMedium" tone="muted">
          Showing {limit} of {total}
        </Typography>
        <Button variant="tonal" size="xs" onClick={showMore}>
          Load more ({Math.min(step, total - limit)})
        </Button>
      </Inline>
    ) : null;
  return { limit, more, showMore };
}
