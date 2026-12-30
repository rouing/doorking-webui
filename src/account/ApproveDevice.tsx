/**
 * @module web/ui/account/ApproveDevice
 *
 * Approving another device to add a passkey: for when the account's passkey is on a device that can't confirm for
 * another one (a laptop can't scan a QR code). This device confirms with its passkey (the step-up dialog) and gets a
 * one-time code; the new device signs in and enters it under Passkeys, or scans the QR code, which opens the page
 * there with the code filled in (App keeps it under DEVICE_APPROVE_KEY).
 */
import { useEffect, useRef, useState } from 'react';
import { Button } from 'material/react';
import QRCode from 'qrcode';
import { api, errorText } from '../api.ts';
import { Alert, Inline, Stack, Typography } from '../ui/index.ts';

interface Approval {
  code: string;
  expiresAt: string;
}

const shown = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

interface ApprovalQrProps {
  code: string;
}

/**
 * The QR code of the page's address with the code (drawn on a canvas: the page's content policy allows no data: images).
 *
 * @param props - Component props.
 * @param props.code - One-time device approval code.
 * @returns Rendered React element.
 */
function ApprovalQr({ code }: ApprovalQrProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [qrError, setQrError] = useState('');
  useEffect(() => {
    let active = true;
    setQrError('');
    if (canvas.current) {
      QRCode.toCanvas(canvas.current, `${window.location.origin}/#approve=${code}`, {
        width: 180,
        margin: 1,
      }).catch((err) => {
        if (active) setQrError(`Could not render QR code: ${errorText(err)}`);
      });
    }
    return () => {
      active = false;
    };
  }, [code]);
  if (qrError) {
    return (
      <Alert severity="error" role="alert">
        {qrError}
      </Alert>
    );
  }
  return (
    <canvas
      ref={canvas}
      aria-label="QR code with the approval code"
      style={{ borderRadius: 8, background: '#fff' }}
    />
  );
}

/**
 * ApproveDevice React component.
 *
 * @returns Rendered React element.
 */
export function ApproveDevice() {
  const [approval, setApproval] = useState<Approval | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setError('');
    setBusy(true);
    try {
      setApproval(await api<Approval>('POST', '/api/me/passkeys/approval', {}));
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };
  return (
    <Stack gap={12}>
      <Typography variant="titleSmall">Add a passkey on another device</Typography>
      <Typography variant="bodyMedium" tone="muted">
        If your new phone or computer has no passkey for this site yet, approve it from here: you
        get a code for it, valid for 10 minutes. (If your passkey is on a phone, you can also
        confirm on the new device by choosing a phone or tablet in its browser&apos;s prompt.)
      </Typography>
      <Inline gap={12} wrap>
        <Button type="button" variant="tonal" loading={busy} disabled={busy} onClick={create}>
          {approval ? 'New code' : 'Approve another device'}
        </Button>
      </Inline>
      {error && (
        <Alert severity="error" role="alert">
          {error}
        </Alert>
      )}
      {approval && (
        <Inline gap={24} wrap>
          <ApprovalQr code={approval.code} />
          <Stack gap={4}>
            <code
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                fontSize: '1.75rem',
                fontWeight: 700,
                letterSpacing: '0.1em',
              }}
            >
              {shown(approval.code)}
            </code>
            <Typography variant="bodyMedium" tone="muted">
              Valid until{' '}
              {new Date(approval.expiresAt).toLocaleTimeString('en-US', {
                hour: 'numeric',
                minute: '2-digit',
              })}
              .
            </Typography>
            <Typography variant="bodyMedium" tone="muted">
              On the new device, scan the QR code with its camera, or sign in there and enter the
              code under User Settings → Passkeys.
            </Typography>
          </Stack>
        </Inline>
      )}
    </Stack>
  );
}
