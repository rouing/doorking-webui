/**
 * @module web/ui/panes/ImportCsvDialog
 *
 * CSV import dialog for Residents/Vendors with server-side dry-run preview (`POST /residents/import`).
 */
import { useState, type ChangeEvent, type CSSProperties } from 'react';
import { Button, Dialog } from 'material/react';
import type { ResidentsReply, SendChange } from '../types.ts';
import { applyDefaultVendorToImportRows, parseImportCsv } from '../csv.ts';
import { errorText, TRANSFER_TIMEOUT_MS, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { isEmptySlot } from '../format.ts';
import { ChangesDiffTable } from './ChangesDiffTable.tsx';
import { parseImportCsv1812, toApiImportRow1812, validateImportRow1812 } from './resident1812.ts';
import { Alert, Inline, OverlayHost, Stack, TextArea, Typography } from '../ui/index.ts';

interface PreviewReply {
  added: number;
  updated: number;
  errors: { row: number; directoryCode: string; error: string }[];
  changes: SendChange[];
}

interface ImportCsvDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vendor: boolean;
  is1812?: boolean;
  list?: ResidentsReply | null;
  gapi: GateApi;
  onImported: () => Promise<void>;
}

const DIALOG_WIDE_STYLE = { '--dk-dialog-max-width': '760px' } as CSSProperties;

/**
 * Dialog for uploading or pasting CSV resident/vendor rows, previewing the exact working-copy diff, and applying.
 *
 * @param props - Component props.
 * @param props.open - Whether the dialog is open.
 * @param props.onOpenChange - Callback toggling open state.
 * @param props.vendor - Default vendor flag when CSV has no Vendor column.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onImported - Callback reloading residents after a successful import.
 * @returns Rendered React element.
 */
export function ImportCsvDialog({
  open,
  onOpenChange,
  vendor,
  is1812 = false,
  list,
  gapi,
  onImported,
}: ImportCsvDialogProps) {
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<PreviewReply | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useBackLayer(open, () => {
    if (!busy) onOpenChange(false);
  });

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setCsvText(await file.text());
    setPreview(null);
    setError('');
  };

  async function runImport(dryRun: boolean) {
    if (is1812) {
      const rows1812 = parseImportCsv1812(csvText);
      if (!rows1812.length) {
        setError('Paste or upload a CSV with a header row and at least one entry.');
        return;
      }
      const localErrors: { row: number; directoryCode: string; error: string }[] = [];
      for (const [index, row] of rows1812.entries()) {
        const message = validateImportRow1812(row);
        if (message)
          localErrors.push({
            row: index + 1,
            directoryCode: row.directoryCode || '',
            error: message,
          });
      }
      if (localErrors.length > 0) {
        if (dryRun) {
          setError('');
          setPreview({ added: 0, updated: 0, errors: localErrors, changes: [] });
          return;
        }
        setError(`Import has ${localErrors.length} error(s); fix them before applying.`);
        return;
      }
      setBusy(true);
      setError('');
      try {
        const payload = rows1812.map(toApiImportRow1812);
        const reply = await gapi<PreviewReply>(
          'POST',
          '/residents/import',
          {
            rows: payload,
            dryRun,
          },
          { timeoutMs: TRANSFER_TIMEOUT_MS },
        );
        if (dryRun) {
          setPreview(reply);
          setBusy(false);
          return;
        }
        if (reply.errors.length > 0) {
          setPreview(reply);
          setError(
            `Imported ${reply.added} added, ${reply.updated} updated; ${reply.errors.length} row(s) had errors.`,
          );
          if (reply.added > 0 || reply.updated > 0) await onImported();
          setBusy(false);
          return;
        }
        setPreview(null);
        setCsvText('');
        onOpenChange(false);
        await onImported();
      } catch (err) {
        setError(errorText(err));
      }
      setBusy(false);
      return;
    }
    const parsedRows = parseImportCsv(csvText);
    const rows =
      vendor && list
        ? applyDefaultVendorToImportRows(
            parsedRows,
            list.rows.filter((r) => !isEmptySlot(r)).map((r) => r.directoryCode),
            list.dirDigits,
          )
        : parsedRows;
    if (!rows.length) {
      setError('Paste or upload a CSV with a header row and at least one entry.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const reply = await gapi<PreviewReply>(
        'POST',
        '/residents/import',
        { rows, dryRun },
        { timeoutMs: TRANSFER_TIMEOUT_MS },
      );
      if (dryRun) {
        setPreview(reply);
        setBusy(false);
        return;
      }
      if (reply.errors.length > 0) {
        setPreview(reply);
        setError(
          `Imported ${reply.added} added, ${reply.updated} updated; ${reply.errors.length} row(s) had errors.`,
        );
        if (reply.added > 0 || reply.updated > 0) await onImported();
        setBusy(false);
        return;
      }
      setPreview(null);
      setCsvText('');
      onOpenChange(false);
      await onImported();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  return (
    <OverlayHost open={open}>
      <Dialog
        open
        size="medium"
        className="dk-dialog-wide"
        style={DIALOG_WIDE_STYLE}
        noCloseOnScrimClick
        headline="Import CSV to working copy"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={() => {
          if (!busy) onOpenChange(false);
        }}
        actions={
          <Button variant="text" disabled={busy} onClick={() => onOpenChange(false)}>
            Close
          </Button>
        }
      >
        <Stack gap={16}>
          {is1812 ? (
            <Typography variant="bodyMedium" tone="muted">
              100-slot capacity: <code>01..50</code> (directory; phone only on <code>24..50</code>,
              max 20 chars) and <code>dev-51..dev-100</code> (device-only). Headers:{' '}
              <code>directoryCode,name,phone,devType,deviceNumber,timeZones,relayMode,note</code>.
            </Typography>
          ) : (
            <Typography variant="bodyMedium" tone="muted">
              Accepts simple headers (
              <code>directoryCode,name,phone,entryCode,securityLevel,cards,note</code>) or
              DoorKing&apos;s <code>ResidentsExport.csv</code>. Preview shows the exact working-copy
              diff before saving.
            </Typography>
          )}
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="Upload CSV file"
            disabled={busy}
            onChange={onFile}
          />
          <TextArea
            rows={6}
            fullWidth
            monospace
            disabled={busy}
            placeholder={
              is1812
                ? 'directoryCode,name,phone,devType,deviceNumber,timeZones,relayMode,note\n24,Smith J,555-0101,access_code,48291,T0,momentary,\ndev-51,,,transmitter,10234,T1 T2,hold,Remote'
                : 'directoryCode,name,phone,entryCode,cards\n101,Smith J,2145550101,4821,10234'
            }
            aria-label="CSV rows"
            value={csvText}
            onChange={(event) => {
              setCsvText(event.target.value);
              setPreview(null);
            }}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <Inline gap={12} wrap>
            <Button
              variant="tonal"
              disabled={busy || !csvText.trim()}
              onClick={() => runImport(true)}
            >
              Preview diff
            </Button>
            {preview && preview.errors.length === 0 && (
              <Button variant="filled" disabled={busy} onClick={() => runImport(false)}>
                Apply import ({preview.added} added, {preview.updated} updated)
              </Button>
            )}
          </Inline>
          {preview && (
            <Stack gap={12}>
              <Typography variant="bodyMedium">
                Preview: <strong>{preview.added}</strong> added, <strong>{preview.updated}</strong>{' '}
                updated
                {preview.errors.length > 0 ? `, ${preview.errors.length} error(s)` : ''}.
              </Typography>
              {preview.errors.length > 0 && (
                <Alert severity="error">
                  <Stack gap={4}>
                    {preview.errors.slice(0, 10).map((item) => (
                      <Typography
                        key={`${item.row}-${item.directoryCode}`}
                        variant="bodySmall"
                        as="span"
                      >
                        Row {item.row} ({item.directoryCode || 'no code'}): {item.error}
                      </Typography>
                    ))}
                  </Stack>
                </Alert>
              )}
              {preview.changes.length > 0 && (
                <ChangesDiffTable
                  changes={preview.changes}
                  fromLabel="Before"
                  toLabel="After"
                  maxHeight={240}
                  maxItems={40}
                  showChangedBadge
                />
              )}
            </Stack>
          )}
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}
