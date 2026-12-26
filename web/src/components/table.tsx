import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/utils.ts';

export interface Column {
  label?: string;
  /** A Tailwind width class. The column without one takes the rest. */
  width?: string;
  className?: string;
}

/**
 * A table for wide screens whose rows become cards on narrow ones (see
 * `.data-table` in index.css): the headings go away and the cells flow.
 */
export function DataTable({
  columns,
  children,
}: {
  columns: readonly Column[];
  children: ReactNode;
}) {
  return (
    <table className="data-table w-full table-fixed border-collapse text-[13px]">
      <colgroup>
        {columns.map((c, i) => (
          <col key={i} className={c.width} />
        ))}
      </colgroup>
      <thead>
        <tr className="border-b border-current text-left">
          {columns.map((c, i) => (
            <th
              key={i}
              className={cn('py-1.5 pr-3 font-semibold', c.className)}
            >
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      {children}
    </table>
  );
}

/**
 * A cell that knows how to sit in a card: `label` is shown before the value
 * when the headings are hidden, `wide` gives it a line of its own.
 */
export function Cell({
  label,
  wide,
  ...props
}: ComponentProps<'td'> & { label?: string; wide?: boolean }) {
  return <td data-label={label} data-wide={wide ? '' : undefined} {...props} />;
}
