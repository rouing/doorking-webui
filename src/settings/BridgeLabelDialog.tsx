/**
 * @module web/ui/settings/BridgeLabelDialog
 *
 * Printable permanent bridge label dialog (`Wave 5`, `Task 5.5`): renders a QR code on `<canvas>`
 * and permanent device metadata (`deviceId`, `name`, `boardVariant`, `gatePhone`).
 *
 * CRITICAL: Never prints or encodes the ephemeral RAM-only `claimCode`.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  GlobalStyles,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import PrintIcon from '@mui/icons-material/Print';
import QRCode from 'qrcode';
import type { BridgeDeviceInfo } from '../types.ts';
import { formatBoardVariant } from '../lib/shared.ts';
import { useBackLayer } from '../back.ts';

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
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);

  const qrPayload = useMemo(
    () => (bridge ? buildBridgeLabelQrPayload(bridge, gatePhone) : ''),
    [bridge, gatePhone],
  );

  useEffect(() => {
    if (!open || !qrPayload || !canvas) return;
    QRCode.toCanvas(canvas, qrPayload, { width: 176, margin: 1 }).catch(() => {});
  }, [open, qrPayload, canvas]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      {open && (
        <GlobalStyles
          styles={{
            '@media print': {
              'body *': { visibility: 'hidden' },
              '#bridge-print-label, #bridge-print-label *': { visibility: 'visible' },
              '#bridge-print-label': {
                position: 'fixed',
                left: 0,
                top: 0,
                margin: 0,
                boxShadow: 'none',
                border: '1px solid #000',
              },
            },
          }}
        />
      )}
      <DialogTitle>Bridge label</DialogTitle>
      <DialogContent dividers>
        {bridge && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              Permanent hardware label for this registered bridge. Claim codes are temporary and are never printed.
            </Typography>
            <Paper
              id="bridge-print-label"
              variant="outlined"
              sx={{ p: 2, borderRadius: 2, bgcolor: '#fff', color: '#111' }}
            >
              <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
                <Box sx={{ flexShrink: 0 }}>
                  <canvas
                    ref={setCanvas}
                    aria-label={`QR code for bridge ${bridge.displayId || bridge.id}`}
                    style={{ display: 'block', borderRadius: 4, background: '#fff' }}
                  />
                </Box>
                <Stack spacing={0.75} sx={{ minWidth: 0 }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 700, color: '#111', wordBreak: 'break-word' }}>
                    {bridge.name}
                  </Typography>
                  <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600, color: '#111', wordBreak: 'break-all' }}>
                    {bridge.displayId || bridge.id}
                  </Typography>
                  <Box>
                    <Chip
                      size="small"
                      variant="outlined"
                      label={formatBoardVariant(bridge.boardVariant)}
                      sx={{ color: '#111', borderColor: '#666' }}
                    />
                  </Box>
                  {gatePhone && (
                    <Typography variant="caption" sx={{ color: '#444' }}>
                      Gate: {gatePhone}
                    </Typography>
                  )}
                </Stack>
              </Stack>
            </Paper>
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button color="inherit" onClick={onClose}>Close</Button>
        <Button
          variant="contained"
          startIcon={<PrintIcon />}
          disabled={!bridge}
          onClick={() => window.print()}
        >
          Print label
        </Button>
      </DialogActions>
    </Dialog>
  );
}
