import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Cell, DataTable } from './table.tsx';

const html = renderToStaticMarkup(
  <DataTable
    columns={[{ label: 'Sender', width: 'w-56' }, { label: 'Mail' }, {}]}
  >
    <tbody>
      <tr>
        <Cell wide>a@example.com</Cell>
        <Cell label="Mail" className="py-1">
          3
        </Cell>
        <Cell />
      </tr>
    </tbody>
  </DataTable>,
);

describe('DataTable', () => {
  it('is marked as the table that stacks into cards on a phone', () => {
    expect(html).toMatch(/^<table class="[^"]*\bdata-table\b/);
  });

  it('has one heading per column, empty for a column without a label', () => {
    expect(
      html.match(/<th [^>]*>[^<]*/g)?.map((th) => th.split('>')[1]),
    ).toEqual(['Sender', 'Mail', '']);
  });

  it('gives each column its width, and none to the flexible ones', () => {
    expect(html).toContain(
      '<colgroup><col class="w-56"/><col/><col/></colgroup>',
    );
  });
});

describe('Cell', () => {
  it('carries its label, which the phone layout shows without the headings', () => {
    expect(html).toContain('<td data-label="Mail" class="py-1">3</td>');
  });

  it('takes a whole line of the card when wide', () => {
    expect(html).toContain('<td data-wide="">a@example.com</td>');
  });

  it('has no label or width mark unless asked', () => {
    expect(html).toContain('<td></td>');
  });
});
