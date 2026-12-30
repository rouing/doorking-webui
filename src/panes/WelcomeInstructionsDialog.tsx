/**
 * @module web/ui/panes/WelcomeInstructionsDialog
 *
 * Modal for generating a copy-paste-ready resident welcome message and downloading an auto-filled
 * `ResidentInstructions.pdf` handout (DoorKing form 1834-066).
 */
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Button, Checkbox, Dialog, TextField } from 'material/react';
import { buildWelcomeMessage } from '../lib/shared.ts';
import { apiBlob, errorText, gateUrl, useReadOnly } from '../api.ts';
import { triggerBlobDownload } from '../lib/download.ts';
import { useBackLayer } from '../back.ts';
import { usePhone } from '../phone.ts';
import { Field } from './fields.tsx';
import { Alert, FieldRow, Inline, OverlayHost, Stack, TextArea, Typography } from '../ui/index.ts';

export interface WelcomeResidentInfo {
  name: string;
  directoryCode: string;
  entryCode: string;
  hidden: boolean;
  cards: string[];
}

interface WelcomeInstructionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  phone: string;
  siteName: string;
  resident: WelcomeResidentInfo;
  defaultAdminPhone: string;
  defaultGrantDigit: string;
  onAdminPhoneSaved?: () => Promise<void>;
}

const DIALOG_FIELDS_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: 16,
};

/**
 * Displays a ready-to-copy resident welcome message and downloads a pre-filled `ResidentInstructions.pdf`.
 *
 * @param props - Component props.
 * @returns Rendered React element.
 */
export function WelcomeInstructionsDialog({
  open,
  onOpenChange,
  phone,
  siteName,
  resident,
  defaultAdminPhone,
  defaultGrantDigit,
  onAdminPhoneSaved,
}: WelcomeInstructionsDialogProps) {
  const readOnly = useReadOnly();
  const phoneMode = usePhone();
  const [adminPhone, setAdminPhone] = useState(defaultAdminPhone);
  const [saveAdminPhone, setSaveAdminPhone] = useState(true);
  const [grantDigit, setGrantDigit] = useState(defaultGrantDigit || '9');
  const [customMessage, setCustomMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | undefined>(undefined);
  const [busyPdf, setBusyPdf] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');

  useBackLayer(open, () => {
    if (!busyPdf) onOpenChange(false);
  });
  useEffect(
    () => () => {
      window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    setAdminPhone(defaultAdminPhone);
    setGrantDigit(defaultGrantDigit || '9');
    setCustomMessage(null);
    setCopied(false);
    setInfo('');
    setError('');
  }, [
    open,
    defaultAdminPhone,
    defaultGrantDigit,
    resident.directoryCode,
    resident.name,
    resident.entryCode,
  ]);

  const generated = buildWelcomeMessage({
    siteName,
    residentName: resident.name,
    directoryCode: resident.directoryCode,
    entryCode: resident.entryCode,
    grantAccessDigit: grantDigit,
    adminPhone,
    hidden: resident.hidden,
    cards: resident.cards,
  });
  const message = customMessage ?? generated;

  const copyMessage = async () => {
    setError('');
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setInfo('Welcome message copied to clipboard.');
      window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => setCopied(false), 2500);
    } catch (err) {
      setInfo('');
      setError(`Could not copy: ${errorText(err)}`);
    }
  };

  const downloadPdf = async () => {
    setBusyPdf(true);
    setInfo('');
    setError('');
    try {
      const shouldSave =
        !readOnly && saveAdminPhone && adminPhone.trim() !== defaultAdminPhone.trim();
      const { blob, headers } = await apiBlob(
        'POST',
        gateUrl(phone, '/residents/instructions.pdf'),
        {
          residentName: resident.name,
          directoryCode: resident.directoryCode,
          entryCode: resident.entryCode,
          adminPhone: adminPhone.trim(),
          grantAccessDigit: grantDigit.trim() || '9',
          saveAdminPhone: shouldSave,
        },
      );
      const disposition = headers.get('Content-Disposition') || '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const filename = match?.[1] ?? 'ResidentInstructions.pdf';
      triggerBlobDownload(blob, filename);
      if (shouldSave && onAdminPhoneSaved) await onAdminPhoneSaved();
      setInfo(`Downloaded ${filename}.`);
    } catch (err) {
      setError(`PDF download failed: ${errorText(err)}`);
    } finally {
      setBusyPdf(false);
    }
  };

  return (
    <OverlayHost open={open}>
      <Dialog
        open
        size="medium"
        noCloseOnScrimClick
        headline={`Resident welcome & instructions${resident.name ? ` · ${resident.name}` : ''}`}
        onCancel={(event) => {
          if (busyPdf) event.preventDefault();
        }}
        onClose={() => {
          if (!busyPdf) onOpenChange(false);
        }}
        actions={
          <Inline gap={8} align="center" justify="space-between" wrap style={{ width: '100%' }}>
            <Inline gap={8} align="center" wrap>
              <Button variant="filled" loading={busyPdf} onClick={downloadPdf} disabled={busyPdf}>
                {busyPdf ? 'Generating PDF…' : 'Download ResidentInstructions.pdf'}
              </Button>
              <Button variant="tonal" onClick={copyMessage}>
                {copied ? 'Copied!' : 'Copy welcome message'}
              </Button>
              {customMessage !== null && (
                <Button variant="text" size="xs" onClick={() => setCustomMessage(null)}>
                  Reset text
                </Button>
              )}
            </Inline>
            <Button variant="text" disabled={busyPdf} onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </Inline>
        }
      >
        <Stack gap={16} onClick={(event) => event.stopPropagation()}>
          <Typography variant="bodyMedium" tone="muted">
            Copy a ready-to-send welcome message or download the pre-filled DoorKing{' '}
            <strong>ResidentInstructions.pdf</strong> handout (with manager phone, Touch-Tone grant
            access digit, directory code, and 4-digit entry code filled in).
          </Typography>
          <div style={DIALOG_FIELDS_STYLE}>
            <Field label="Building manager / HOA phone #">
              <TextField
                density={phoneMode ? 'default' : 'compact'}
                value={adminPhone}
                placeholder="(214) 555-0100"
                maxlength={30}
                ariaLabel="Building manager or HOA phone number"
                disabled={busyPdf}
                style={{ width: '100%' }}
                onInput={(event) => {
                  setAdminPhone(event.detail.value);
                  setCustomMessage(null);
                }}
              />
              {!readOnly && (
                <FieldRow
                  disabled={busyPdf}
                  control={
                    <Checkbox
                      checked={saveAdminPhone}
                      disabled={busyPdf}
                      aria-label="Remember this phone number for this gate"
                      onChange={(event) => setSaveAdminPhone(event.detail.checked)}
                    />
                  }
                  label={
                    <Typography variant="bodySmall" tone="muted" as="span">
                      Remember this phone # for this gate
                    </Typography>
                  }
                />
              )}
            </Field>
            <Field label="Touch-Tone grant access key">
              <TextField
                density={phoneMode ? 'default' : 'compact'}
                value={grantDigit}
                placeholder="9"
                maxlength={4}
                ariaLabel="Touch-Tone grant access key"
                supportingText="Pre-filled from Relay 0 tone open setting."
                disabled={busyPdf}
                style={{ width: '100%' }}
                onInput={(event) => {
                  setGrantDigit(event.detail.value);
                  setCustomMessage(null);
                }}
              />
            </Field>
          </div>
          <Field label="Welcome message (email or SMS)">
            <TextArea
              rows={10}
              fullWidth
              monospace
              value={message}
              aria-label="Welcome message"
              onChange={(event) => setCustomMessage(event.target.value)}
            />
          </Field>
          {error && <Alert severity="error">{error}</Alert>}
          {info && <Alert severity="success">{info}</Alert>}
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}
