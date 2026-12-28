import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('stacked table labels are present in the initial markup only for labeled data cells', async (t) => {
  const server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const primitives = (await server.ssrLoadModule(
    '/src/ui/DataTable.tsx',
  )) as typeof import('../src/ui/DataTable.tsx');
  const { DataTable, TableBody, TableCell, TableRow } = primitives;
  const markup = renderToStaticMarkup(
    h(
      DataTable,
      null,
      h(
        TableBody,
        null,
        h(
          TableRow,
          null,
          h(TableCell, { header: true, scope: 'row', label: 'Unused' }, 'Relay 0'),
          h(TableCell, { label: 'Tone to open · Momentary' }, '7'),
          h(TableCell, { label: '' }, 'Edit'),
        ),
        h(TableRow, null, h(TableCell, { label: 'Unused', colSpan: 3 }, 'Details')),
      ),
    ),
  );
  assert.match(markup, /<td [^>]*data-label="Tone to open · Momentary"[^>]*>7<\/td>/u);
  assert.equal([...markup.matchAll(/data-label=/gu)].length, 1);
  assert.match(markup, /<td [^>]*colSpan="3"[^>]*>Details<\/td>/iu);
});
