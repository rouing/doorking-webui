/**
 * @module web/ui/settings/BridgeLabelDialog
 *
 * Printable permanent bridge label dialog (`Wave 5`, `Task 5.5`): renders a QR code on `<canvas>`
 * and permanent device metadata (`deviceId`, `name`, `boardVariant`, `gatePhone`).
 *
 * CRITICAL: Never prints or encodes the ephemeral RAM-only `claimCode`.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Button, Dialog } from 'material/react';
import QRCode from 'qrcode';
import type { BridgeDeviceInfo } from '../types.ts';
import { errorText } from '../api.ts';
import { formatBoardVariant } from '../lib/shared.ts';
import { useBackLayer } from '../back.ts';
import {
  Alert,
  ICON_SVG,
  Inline,
  OverlayHost,
  Stack,
  StatusChip,
  Typography,
} from '../ui/index.ts';

interface BridgeLabelDialogProps {
  bridge: BridgeDeviceInfo | null;
  gatePhone?: string;
  onClose: () => void;
}

/**
 * Builds the permanent QR payload for a registered bridge label.
 * Never includes ephemeral `claimCode` values.
 */
export function buildBridgeLabelQrPayload(bridge: BridgeDeviceInfo, gatePhone?: string): string {
  return JSON.stringify({
    deviceId: bridge.id,
    name: bridge.name,
    boardVariant: bridge.boardVariant ?? null,
    ...(gatePhone ? { gatePhone } : {}),
  });
}

function BridgeLabelCard({
  bridge,
  gatePhone,
  onCanvas,
}: {
  bridge: BridgeDeviceInfo;
  gatePhone?: string;
  onCanvas: (node: HTMLCanvasElement | null) => void;
}) {
  return (
    <div
      style={{
        padding: '16px 20px',
        borderRadius: 12,
        backgroundColor: '#fff',
        color: '#111',
        border: '1px solid #666',
      }}
    >
      <Inline gap={16} align="center" wrap>
        <div style={{ flexShrink: 0 }}>
          <canvas
            ref={onCanvas}
            aria-label={`QR code for bridge ${bridge.displayId || bridge.id}`}
            style={{ display: 'block', borderRadius: 4, background: '#fff' }}
          />
        </div>
        <Stack gap={6} style={{ flex: '1 1 180px', minWidth: 0 }}>
          <Typography
            as="span"
            variant="titleMedium"
            style={{ fontWeight: 700, color: '#111', wordBreak: 'break-word' }}
          >
            {bridge.name}
          </Typography>
          <Typography
            as="span"
            variant="bodySmall"
            mono
            style={{ fontWeight: 600, color: '#111', wordBreak: 'break-all' }}
          >
            {bridge.displayId || bridge.id}
          </Typography>
          <div>
            <StatusChip
              size="sm"
              tone="neutral"
              label={formatBoardVariant(bridge.boardVariant)}
              style={{
                color: '#111',
                backgroundColor: '#fff',
                border: '1px solid #666',
                padding: '3px 12px',
              }}
            />
          </div>
          {gatePhone && (
            <Typography as="span" variant="bodySmall" style={{ color: '#444' }}>
              Gate: {gatePhone}
            </Typography>
          )}
        </Stack>
      </Inline>
    </div>
  );
}

/**
 * Printable permanent `deviceId` + QR code label dialog for a registered Serial Bridge.
 *
 * @param props - Component props.
 * @param props.bridge - Selected bridge device, or `null` when closed.
 * @param [props.gatePhone] - Gate system phone number.
 * @param props.onClose - Close callback.
 * @returns Rendered React element.
 */
export function BridgeLabelDialog({ bridge, gatePhone, onClose }: BridgeLabelDialogProps) {
  const open = bridge !== null;
  useBackLayer(open, onClose);
  const [previewCanvas, setPreviewCanvas] = useState<HTMLCanvasElement | null>(null);
  const [printCanvas, setPrintCanvas] = useState<HTMLCanvasElement | null>(null);
  const [qrError, setQrError] = useState('');

  const qrPayload = useMemo(
    () => (bridge ? buildBridgeLabelQrPayload(bridge, gatePhone) : ''),
    [bridge, gatePhone],
  );

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    document.body.dataset.printBridgeLabel = '1';
    return () => {
      delete document.body.dataset.printBridgeLabel;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !qrPayload) {
      setQrError('');
      return;
    }
    let active = true;
    setQrError('');
    const handleQrError = (err: unknown) => {
      if (active) setQrError(`Could not render QR code: ${errorText(err)}`);
    };
    if (previewCanvas) {
      QRCode.toCanvas(previewCanvas, qrPayload, { width: 176, margin: 1 }).catch(handleQrError);
    }
    if (printCanvas) {
      QRCode.toCanvas(printCanvas, qrPayload, { width: 176, margin: 1 }).catch(handleQrError);
    }
    return () => {
      active = false;
    };
  }, [open, qrPayload, previewCanvas, printCanvas]);

  return (
    <>
      <OverlayHost open={open}>
        <Dialog
          open
          size="medium"
          className="dk-dialog-wide"
          style={{ '--dk-dialog-max-width': '520px' } as CSSProperties}
          divider
          headline="Bridge label"
          onClose={onClose}
          actions={
            <>
              <Button variant="text" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="filled"
                icon={ICON_SVG.print}
                disabled={!bridge}
                onClick={() => window.print()}
              >
                Print label
              </Button>
            </>
          }
        >
          {bridge && (
            <Stack gap={16}>
              <Typography variant="bodyMedium" tone="muted">
                Permanent hardware label for this registered bridge. Claim codes are temporary and
                are never printed.
              </Typography>
              {qrError && <Alert severity="error">{qrError}</Alert>}
              <BridgeLabelCard bridge={bridge} gatePhone={gatePhone} onCanvas={setPreviewCanvas} />
            </Stack>
          )}
        </Dialog>
      </OverlayHost>
      {open &&
        bridge &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="bridge-print-only">
            <BridgeLabelCard bridge={bridge} gatePhone={gatePhone} onCanvas={setPrintCanvas} />
          </div>,
          document.body,
        )}
    </>
  );
}
