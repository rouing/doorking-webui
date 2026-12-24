/**
 * @module web/ui/DataTable
 *
 * Semantic HTML table primitives with declarative mobile card labels.
 */
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { Icon } from './icons.tsx';

export interface TableContainerProps extends ComponentPropsWithRef<'div'> {
  embedded?: boolean;
}

export function TableContainer({ embedded = false, className, ...rest }: TableContainerProps) {
  const classes = ['dk-table-container', embedded ? 'dk-table-container-embedded' : '', className]
    .filter(Boolean)
    .join(' ');
  return <div className={classes} {...rest} />;
}

export type DataTableProps = ComponentPropsWithRef<'table'>;

export function DataTable({ className, ...rest }: DataTableProps) {
  const classes = ['dk-table', className].filter(Boolean).join(' ');
  return <table className={classes} {...rest} />;
}

export type TableHeadProps = ComponentPropsWithRef<'thead'>;

export function TableHead({ className, ...rest }: TableHeadProps) {
  const classes = ['dk-table-head', className].filter(Boolean).join(' ');
  return <thead className={classes} {...rest} />;
}

export type TableBodyProps = ComponentPropsWithRef<'tbody'>;

export function TableBody({ className, ...rest }: TableBodyProps) {
  const classes = ['dk-table-body', className].filter(Boolean).join(' ');
  return <tbody className={classes} {...rest} />;
}

export interface TableRowProps extends ComponentPropsWithRef<'tr'> {
  hover?: boolean;
}

export function TableRow({ hover = false, className, ...rest }: TableRowProps) {
  const classes = ['dk-table-row', hover ? 'dk-table-row-hover' : '', className]
    .filter(Boolean)
    .join(' ');
  return <tr className={classes} {...rest} />;
}

export type TableCellAlign = 'left' | 'right' | 'center';

export interface TableCellProps extends ComponentPropsWithRef<'td'> {
  header?: boolean;
  label?: string;
  align?: TableCellAlign;
  scope?: ComponentPropsWithRef<'th'>['scope'];
}

export function TableCell({
  header = false,
  label,
  colSpan,
  align = 'left',
  scope,
  className,
  ...rest
}: TableCellProps) {
  const alignClass =
    align === 'right' ? 'dk-table-cell-right' : align === 'center' ? 'dk-table-cell-center' : '';
  const classes = ['dk-table-cell', header ? 'dk-table-cell-head' : '', alignClass, className]
    .filter(Boolean)
    .join(' ');
  if (header) {
    return <th scope={scope ?? 'col'} colSpan={colSpan} className={classes} {...rest} />;
  }
  return (
    <td
      colSpan={colSpan}
      className={classes}
      {...rest}
      data-label={(colSpan ?? 1) === 1 ? label || undefined : undefined}
    />
  );
}

export interface TableSortButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'children'> {
  active?: boolean;
  direction?: 'asc' | 'desc';
  children: ReactNode;
}

export function TableSortButton({
  active = false,
  direction = 'asc',
  className,
  children,
  ...rest
}: TableSortButtonProps) {
  const classes = ['dk-sort-btn', active ? 'dk-sort-btn-active' : '', className]
    .filter(Boolean)
    .join(' ');
  const iconClasses = ['dk-sort-icon', direction === 'desc' ? 'dk-sort-icon-desc' : '']
    .filter(Boolean)
    .join(' ');
  return (
    <button type="button" className={classes} {...rest}>
      <span>{children}</span>
      <span className={iconClasses} aria-hidden="true">
        <Icon name="expandLess" size={16} />
      </span>
    </button>
  );
}
