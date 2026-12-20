import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Alert,
  Box,
  Card,
  CardContent,
  Drawer,
  Fab,
  Stack,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import type { DeviceRange, GateFeatures, ResidentRow, ResidentsReply, SystemFamily, TransactionRow } from '../types.ts';
import { dirCell, doorKingCsv, downloadText, isEmptySlot } from '../format.ts';
import {
  DEFAULT_ENTRY_CODE_DIGITS_1812,
  deviceDuplicateKey1812,
  exportCsv1812,
  hasDirCodeAnomaly1812,
  indexDuplicates,
  is1812ResidentsList,
  isEmptySlot1812Row,
} from './resident1812.ts';
import { sortRows, useShownRows, type Sort } from '../table.tsx';
import type { Snaps } from '../camera/snapshots.ts';
import { ImportCsvDialog } from './ImportCsvDialog.tsx';
import { ResidentForm } from './ResidentForm.tsx';
import { WelcomeInstructionsDialog } from './WelcomeInstructionsDialog.tsx';
import { WorkingCopyBar } from './WorkingCopyBar.tsx';
import { errorText, useReadOnly, type GateApi } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { usePhone } from '../phone.ts';
import { useConfirm } from '../Confirm.tsx';
import { COLUMNS, COLUMNS_1812, dirCell1812, residentSearchText } from './directory/shared.ts';
import { DirectoryBulkToolbar, DirectoryFilterBar } from './directory/DirectoryToolbar.tsx';
import { DirectoryMobileCards } from './directory/DirectoryMobileCards.tsx';
import { DirectoryDesktopTable } from './directory/DirectoryDesktopTable.tsx';

interface DirectoryProps {
  kind: 'residents' | 'vendors';
  systemFamily?: SystemFamily;
  entryCodeDigits?: number;
  gatePhone: string;
  adminPhone: string;
  account: string; // the site name, the export's ACCOUNT column
  list: ResidentsReply | null;
  tx: TransactionRow[] | null;
  devices: DeviceRange[];
  features: GateFeatures;
  snaps: Snaps;
  onOpenSnap: (transaction: TransactionRow) => void;
  highlight: string | null;
  exportSignal?: number;
  gapi: GateApi;
  onReload: () => Promise<void>;
}

/**
 * Residents or vendors in the working copy. Clicking a row shows its last 5 transactions and an Edit button;
 * Add opens a form for a new entry.
 *
 * @param props - Component props.
 * @param props.kind - Item or operation kind.
 * @param props.account - Gate site name used for the DoorKing CSV `ACCOUNT` column.
 * @param props.list - List of input items.
 * @param props.tx - Loaded transaction rows for recent-activity lookups, or `null`.
 * @param props.devices - Configured Device Association card ranges.
 * @param props.features - Visible feature toggles (`floors`, `elevators`).
 * @param props.snaps - Gate snapshot state and actions hook.
 * @param props.onOpenSnap - Callback to open the snapshot viewer for a transaction.
 * @param props.highlight - Directory code to highlight and scroll into view.
 * @param props.gapi - Gate-scoped API fetch helper.
 * @param props.onReload - Callback to reload the gate data.
 * @returns Rendered React element.
 */
export function Directory({ kind, systemFamily, entryCodeDigits, gatePhone, adminPhone, account, list, tx, devices, features, snaps, onOpenSnap, highlight, exportSignal = 0, gapi, onReload }: DirectoryProps) {
  const is1812 = is1812ResidentsList(list, systemFamily);
  const codeDigits = entryCodeDigits ?? (is1812 ? DEFAULT_ENTRY_CODE_DIGITS_1812 : 4);
  const cols = is1812
    ? COLUMNS_1812
    : COLUMNS[kind].filter(([, k]) => (k !== 'floor' || features.floors) && (k !== 'elevatorRef' || features.elevators));
  const vendor = !is1812 && kind === 'vendors';
  const [filter, setFilter] = useState('');
  const [deviceFilter, setDeviceFilter] = useState<'all' | 'directory' | 'device'>('all');
  const [sort, setSort] = useState<Sort | null>(null);
  const [open, setOpen] = useState<string | null>(highlight);
  const [editing, setEditing] = useState(false);
  const [editingTarget, setEditingTarget] = useState<ResidentRow | null>(null);
  const activeEditingTarget = useMemo(
    () => (editingTarget ? (list?.rows.find((row) => row.directoryCode === editingTarget.directoryCode) ?? editingTarget) : null),
    [editingTarget, list],
  );
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [welcomeResident, setWelcomeResident] = useState<ResidentRow | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelected(new Set());
  };
  const grantAccessDigit = list?.grantAccessDigit || '9';
  const [bulkLevel, setBulkLevel] = useState('1');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState('');
  const [formWarning, setFormWarning] = useState('');
  const [dialog, confirm] = useConfirm();
  /**
   * Back closes an open add or edit form, after asking (its typing would be lost).
   *
   * @returns Computed result.
   */
  const leaveForm = () => confirm({ title: 'Leave this form?', body: 'Changes you haven\'t saved are lost.', action: 'Leave', color: 'red' });
  useBackLayer(adding, () => setAdding(false), leaveForm);
  useBackLayer(editing || Boolean(editingTarget), () => { setEditing(false); setEditingTarget(null); }, leaveForm);
  const readOnly = useReadOnly();
  const phone = usePhone(); // phones: no Export CSV
  useBackLayer(!readOnly && phone && selectionMode, exitSelectionMode);
  useEffect(() => {
    if (!phone || readOnly) exitSelectionMode();
  }, [phone, readOnly]);
  const longPressRef = useRef<{
    timer: number | null;
    startX: number;
    startY: number;
    triggered: boolean;
    code: string | null;
  }>({ timer: null, startX: 0, startY: 0, triggered: false, code: null });

  const clearLongPress = () => {
    if (longPressRef.current.timer !== null) {
      window.clearTimeout(longPressRef.current.timer);
      longPressRef.current.timer = null;
    }
  };
  useEffect(() => () => clearLongPress(), []);

  const handleCardPointerDown = (event: ReactPointerEvent<HTMLElement>, code: string) => {
    if (!phone || readOnly || !event.isPrimary || event.button !== 0) return;
    clearLongPress();
    longPressRef.current = {
      timer: window.setTimeout(() => {
        longPressRef.current.timer = null;
        longPressRef.current.triggered = true;
        setOpen(null);
        setSelectionMode(true);
        setSelected((cur) => {
          const next = new Set(cur);
          if (cur.size === 0) next.add(code);
          else if (next.has(code)) next.delete(code);
          else next.add(code);
          return next;
        });
        navigator.vibrate?.(15);
      }, 450),
      startX: event.clientX,
      startY: event.clientY,
      triggered: false,
      code,
    };
  };

  const handleCardPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (longPressRef.current.timer === null) return;
    const dx = event.clientX - longPressRef.current.startX;
    const dy = event.clientY - longPressRef.current.startY;
    if (Math.hypot(dx, dy) > 10) clearLongPress();
  };

  useEffect(() => {
    setOpen(highlight);
    setEditing(false);
    setEditingTarget(null);
    if (!highlight) return;
    setFilter('');
    requestAnimationFrame(() => document.querySelector(`[data-code="${highlight}"]`)?.scrollIntoView({ block: 'center' }));
  }, [highlight]);

  const populated1812 = useMemo(
    () => (is1812 ? (list?.rows ?? []).filter((resident) => !isEmptySlot1812Row(resident)) : []),
    [list, is1812],
  );
  const anomalies1812 = useMemo(
    () => (is1812 ? populated1812.filter(hasDirCodeAnomaly1812) : []),
    [populated1812, is1812],
  );
  const deviceOnlyCount1812 = useMemo(
    () => populated1812.filter((resident) => resident.deviceOnly || resident.type === 'Device').length,
    [populated1812],
  );

  const rows = useMemo(() => {
    let out = is1812
      ? populated1812.filter((resident) => {
        const isDevice = Boolean(resident.deviceOnly || resident.type === 'Device');
        if (deviceFilter === 'device') return isDevice;
        if (deviceFilter === 'directory') return !isDevice;
        return true;
      })
      : (list ? list.rows : []).filter((resident) => (resident.type === 'Vendor') === (kind === 'vendors') && !isEmptySlot(resident));
    const query = filter.trim().toLowerCase();
    if (query) out = out.filter((resident) => residentSearchText(resident).includes(query));
    return sortRows(out, sort, (col) => (resident: ResidentRow) => (is1812 ? dirCell1812(resident, col) : dirCell(resident, col)));
  }, [list, kind, filter, sort, is1812, populated1812, deviceFilter]);

  useEffect(() => {
    const valid = new Set(rows.map((resident) => resident.directoryCode));
    setSelected((cur) => {
      if (cur.size === 0) return cur;
      const next = new Set([...cur].filter((code) => valid.has(code)));
      return next.size === cur.size ? cur : next;
    });
  }, [rows]);
  /**
   * Values held by more than one entry (all kinds, so a clash between a resident and a vendor shows on both pages).
   */
  const dups = useMemo(() => indexDuplicates(list?.duplicates), [list]);
  const isDupDevice = (resident: ResidentRow) => {
    if (!resident.devType || !resident.deviceNumber) return false;
    const key = deviceDuplicateKey1812(resident.devType, resident.deviceNumber);
    return key !== null && dups.device.has(key);
  };
  const dupCell = (resident: ResidentRow, column: string) => (column === 'directoryCode' && dups.directoryCode.has(resident.directoryCode))
    || (column === 'entryCode' && Boolean(resident.entryCode) && dups.entryCode.has(resident.entryCode))
    || (column === 'cards' && resident.cards.some((card) => dups.card.has(card)))
    || (column === 'deviceNumber' && isDupDevice(resident));

  const { limit, more } = useShownRows(rows.length, `${filter}|${kind}`);
  const end = Math.max(limit, rows.findIndex((resident) => resident.directoryCode === highlight) + 1); // a highlighted entry always shows

  /**
   * Every directory code (residents, vendors and empty slots), in DoorKing's cloud export format.
   *
   * @returns Computed result.
   */
  const csv = () => list && downloadText(
    vendor ? `vendors-${gatePhone}.csv` : `residents-${gatePhone}.csv`,
    is1812
      ? exportCsv1812(list.rows || [])
      : doorKingCsv(account, list.rows || [], list.unassignedCards),
  );
  const lastExport = useRef(exportSignal);
  useEffect(() => {
    if (exportSignal !== lastExport.current) {
      lastExport.current = exportSignal;
      csv();
    }
  }, [exportSignal]);
  const toggleSelected = (code: string) => {
    setSelected((cur) => { const next = new Set(cur); if (next.has(code)) next.delete(code); else next.add(code); return next; });
  };
  const visibleRows = rows.slice(0, end);
  const allVisibleSelected = visibleRows.length > 0 && visibleRows.every((row) => selected.has(row.directoryCode));
  const toggleAllVisible = () => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (allVisibleSelected) visibleRows.forEach((row) => next.delete(row.directoryCode));
      else visibleRows.forEach((row) => next.add(row.directoryCode));
      return next;
    });
  };
  async function runBulk(action: 'setSecurityLevel' | 'delete') {
    const codes = [...selected];
    if (!codes.length) return;
    const label = action === 'setSecurityLevel' ? `set security level to ${bulkLevel} on` : 'delete';
    if (!await confirm({
      title: `Bulk ${label} ${codes.length} ${kind}?`, action: action === 'delete' ? 'Delete selected' : 'Apply',
      color: action === 'delete' ? 'red' : 'blue',
      body: 'This updates the working copy in one History entry. The gate is not changed until Send to gate.',
    })) return;
    setBulkBusy(true);
    setBulkError('');
    try {
      await gapi('POST', '/residents/bulk', { action, codes, ...(action === 'setSecurityLevel' ? { securityLevel: Number(bulkLevel) } : {}) });
      exitSelectionMode();
      await onReload();
    } catch (err) { setBulkError(errorText(err)); }
    setBulkBusy(false);
  }

  return (
    <Stack spacing={2}>
      {dialog}
      <ImportCsvDialog open={importing} onOpenChange={setImporting} vendor={vendor} is1812={is1812} gapi={gapi} onImported={onReload} />
      {welcomeResident && (
        <WelcomeInstructionsDialog
          open={Boolean(welcomeResident)}
          onOpenChange={(next) => { if (!next) setWelcomeResident(null); }}
          phone={gatePhone}
          siteName={account}
          resident={{
            name: welcomeResident.name,
            directoryCode: welcomeResident.directoryCode,
            entryCode: welcomeResident.entryCode,
            hidden: welcomeResident.hidden,
            cards: welcomeResident.cards.map((card) => String(Number(card))),
          }}
          defaultAdminPhone={adminPhone}
          defaultGrantDigit={grantAccessDigit}
          onAdminPhoneSaved={onReload}
        />
      )}
      {!phone && <Typography variant="h5">{kind === 'vendors' ? 'Vendors' : 'Residents'}</Typography>}
      <WorkingCopyBar cache={list ? list.cache : null} gapi={gapi} onReload={onReload} />
      {anomalies1812.length > 0 && (
        <Alert severity="warning" role="alert">
          <Typography variant="body2">
            <strong>Directory code anomaly detected:</strong>{' '}
            {anomalies1812.length} slot{anomalies1812.length === 1 ? '' : 's'} have a raw directory code byte that does not match the slot position.
            Review the flagged slot{anomalies1812.length === 1 ? '' : 's'} before sending changes to the gate.
          </Typography>
          <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
            {anomalies1812.slice(0, 10).map((row) => (
              <li key={row.directoryCode}>
                Slot {row.directoryCode}: byte {row.dirCodeByte} (expected {(row.slotIndex ?? 0) + 1})
              </li>
            ))}
          </Box>
        </Alert>
      )}
      {list && list.duplicates.length > 0 && (
        <Alert severity="error" role="alert">
          <Typography variant="body2">
            <strong>Duplicate {list.duplicates.length === 1 ? 'number' : 'numbers'}: two or more entries share a directory code, entry code or card.</strong>{' '}
            The gate can&apos;t tell them apart, so <strong>Send to gate is refused</strong> until each is changed or removed (marked red below).
          </Typography>
          <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
            {list.duplicates.map((duplicate) => <li key={`${duplicate.kind}-${duplicate.value}`}>{duplicate.text}</li>)}
          </Box>
        </Alert>
      )}
      {!phone && adding && list && (
        <Card>
          <CardContent>
            <ResidentForm
              key="add"
              resident={null}
              vendor={vendor}
              is1812={is1812}
              entryCodeDigits={codeDigits}
              gatePhone={gatePhone}
              siteName={account}
              dirDigits={list.dirDigits}
              emptyCodes={list.emptyCodes}
              adminPhone={adminPhone}
              grantAccessDigit={grantAccessDigit}
              devices={devices}
              features={features}
              gapi={gapi}
              onDone={async (warning) => { await onReload(); setAdding(false); if (warning) setFormWarning(warning); }}
              onAdminPhoneSaved={onReload}
              onCancel={() => setAdding(false)}
            />
          </CardContent>
        </Card>
      )}
      <DirectoryFilterBar
        phone={phone}
        readOnly={readOnly}
        vendor={vendor}
        kind={kind}
        is1812={is1812}
        list={list}
        filter={filter}
        setFilter={setFilter}
        deviceFilter={deviceFilter}
        setDeviceFilter={setDeviceFilter}
        sort={sort}
        setSort={setSort}
        populated1812Count={populated1812.length}
        deviceOnlyCount1812={deviceOnlyCount1812}
        rowsCount={rows.length}
        limit={limit}
        selectionMode={phone && selectionMode}
        onToggleSelectionMode={() => {
          if (selectionMode) exitSelectionMode();
          else { setOpen(null); setSelectionMode(true); }
        }}
        onToggleAdd={() => { setFormWarning(''); setAdding(!adding); }}
        onOpenImport={() => setImporting(true)}
        onExportCsv={csv}
      />
      {!readOnly && (selected.size > 0 || (phone && selectionMode)) && (
        <DirectoryBulkToolbar
          phone={phone}
          is1812={is1812}
          selectedCount={selected.size}
          bulkLevel={bulkLevel}
          setBulkLevel={setBulkLevel}
          bulkBusy={bulkBusy}
          onRunBulk={runBulk}
          onClear={exitSelectionMode}
        />
      )}
      {bulkError && <Alert severity="error" onClose={() => setBulkError('')}>{bulkError}</Alert>}
      {formWarning && <Alert severity="warning" onClose={() => setFormWarning('')}>{formWarning}</Alert>}
      {phone ? (
        <>
          <DirectoryMobileCards
            visibleRows={visibleRows}
            readOnly={readOnly}
            vendor={vendor}
            is1812={is1812}
            selectionMode={phone && selectionMode}
            selected={selected}
            open={open}
            setOpen={setOpen}
            highlight={highlight}
            devices={devices}
            dups={dups}
            dupCell={dupCell}
            tx={tx}
            snaps={snaps}
            onOpenSnap={onOpenSnap}
            longPressRef={longPressRef}
            clearLongPress={clearLongPress}
            handleCardPointerDown={handleCardPointerDown}
            handleCardPointerMove={handleCardPointerMove}
            toggleSelected={toggleSelected}
            onEdit={setEditingTarget}
            onWelcome={setWelcomeResident}
            confirm={confirm}
            gapi={gapi}
            onReload={onReload}
            onError={setBulkError}
          />

          {/* Material 3 Extended FAB matching Android "+ Add resident" / "+ Add vendor" (primaryContainer) */}
          {!readOnly && list && selected.size === 0 && !selectionMode && (
            <Fab
              variant="extended"
              onClick={() => { setFormWarning(''); setEditingTarget(null); setAdding(true); }}
              sx={{
                position: 'fixed',
                right: 'calc(env(safe-area-inset-right) + 16px)',
                bottom: 'calc(env(safe-area-inset-bottom) + 96px)',
                zIndex: 1050,
                height: 56,
                borderRadius: '16px',
                bgcolor: 'var(--md-primary-container)',
                color: 'var(--md-on-primary-container)',
                textTransform: 'none',
                fontWeight: 600,
                fontSize: '0.875rem',
                px: 2.25,
                boxShadow: 3,
                '&:hover': {
                  bgcolor: 'var(--md-primary-container)',
                  filter: 'brightness(0.96)',
                },
              }}
            >
              <AddIcon sx={{ mr: 1 }} />
              {vendor ? 'Add vendor' : 'Add resident'}
            </Fab>
          )}

          {/* Slide-up bottom sheet for Add / Edit Resident & Vendor (matches Android ModalBottomSheet) */}
          <Drawer
            anchor="bottom"
            open={Boolean(list && (adding || editingTarget))}
            onClose={() => { setAdding(false); setEditingTarget(null); }}
            slotProps={{
              paper: {
                sx: {
                  maxHeight: '92dvh',
                  overflowY: 'auto',
                  borderTopLeftRadius: 28,
                  borderTopRightRadius: 28,
                  bgcolor: 'var(--md-surface-low)',
                  pb: 'env(safe-area-inset-bottom)',
                },
              },
            }}
          >
            <Box sx={{ width: 32, height: 4, borderRadius: 2, bgcolor: 'text.disabled', mx: 'auto', mt: 1.5, mb: 0.5, opacity: 0.4 }} />
            <Box sx={{ px: 2.5, py: 1.5 }}>
              {list && (adding || activeEditingTarget) && (
                <ResidentForm
                  key={activeEditingTarget ? `edit-${activeEditingTarget.directoryCode}` : 'add'}
                  resident={activeEditingTarget}
                  vendor={vendor}
                  is1812={is1812}
                  entryCodeDigits={codeDigits}
                  gatePhone={gatePhone}
                  siteName={account}
                  dirDigits={list.dirDigits}
                  emptyCodes={list.emptyCodes}
                  adminPhone={adminPhone}
                  grantAccessDigit={grantAccessDigit}
                  devices={devices}
                  features={features}
                  gapi={gapi}
                  onDone={async (warning) => { await onReload(); setAdding(false); setEditingTarget(null); if (warning) setFormWarning(warning); }}
                  onAdminPhoneSaved={onReload}
                  onCancel={() => { setAdding(false); setEditingTarget(null); }}
                />
              )}
            </Box>
          </Drawer>
        </>
      ) : (
        <DirectoryDesktopTable
          cols={cols}
          sort={sort}
          setSort={setSort}
          readOnly={readOnly}
          kind={kind}
          vendor={vendor}
          is1812={is1812}
          codeDigits={codeDigits}
          gatePhone={gatePhone}
          account={account}
          adminPhone={adminPhone}
          grantAccessDigit={grantAccessDigit}
          list={list}
          visibleRows={visibleRows}
          selected={selected}
          allVisibleSelected={allVisibleSelected}
          toggleAllVisible={toggleAllVisible}
          toggleSelected={toggleSelected}
          open={open}
          setOpen={setOpen}
          editing={editing}
          setEditing={setEditing}
          highlight={highlight}
          devices={devices}
          features={features}
          dups={dups}
          dupCell={dupCell}
          tx={tx}
          snaps={snaps}
          onOpenSnap={onOpenSnap}
          onWelcome={setWelcomeResident}
          onFormWarning={setFormWarning}
          gapi={gapi}
          onReload={onReload}
        />
      )}
      {more}
    </Stack>
  );
}
