/**
 * @module web/ui/settings/BridgeConsoleApprove
 *
 * Console sign-in device-code approval view (`/approve` / `/approve?code=XXXX-XXXX`, `AC-33`, `SB-30`, `SB-33`).
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import type { BridgeConsoleAuthApproveResult, BridgeConsoleAuthInfo } from '../types.ts';
import { approveBridgeConsoleAuth, errorText, getBridgeConsoleAuth } from '../api.ts';
import { formatBoardVariant, formatClaimCode } from '../lib/shared.ts';
import { Field } from '../panes/fields.tsx';

interface BridgeConsoleApproveProps {
  onDone: () => void;
}

function readInitialCode(): string {
  if (typeof window === 'undefined') return '';
  const raw = new URLSearchParams(window.location.search).get('code') ?? '';
  return formatClaimCode(raw);
}

/**
 * Staff approval page for `login` on a Serial Bridge's USB-C UART0 console (`AC-33`).
 */
export function BridgeConsoleApprove({ onDone }: BridgeConsoleApproveProps) {
  const [code, setCode] = useState<string>(readInitialCode);
  const [lookupCode, setLookupCode] = useState<string>(readInitialCode);
  const [info, setInfo] = useState<BridgeConsoleAuthInfo | null>(null);
  const [bridgeName, setBridgeName] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<BridgeConsoleAuthApproveResult | null>(null);

  const loadCode = useCallback(async (target: string) => {
    const clean = target.trim().toUpperCase();
    if (!clean) return;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const reply = await getBridgeConsoleAuth(clean);
      setInfo(reply);
      setLookupCode(reply.code);
      setBridgeName((prev) => prev || reply.deviceName || '');
    } catch (err) {
      setInfo(null);
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = readInitialCode();
    if (initial.length >= 8) {
      void loadCode(initial);
    }
  }, [loadCode]);

  const handleLookup = (event: FormEvent) => {
    event.preventDefault();
    void loadCode(code);
  };

  const handleDecision = async (approve: boolean) => {
    if (!info || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const trimmedName = bridgeName.trim();
      const reply = await approveBridgeConsoleAuth(lookupCode || info.code, {
        approve,
        name: approve && !info.linked && trimmedName ? trimmedName : undefined,
      });
      setResult(reply);
      setInfo({ ...info, status: reply.status });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const isPending = info?.status === 'pending' && !result;

  return (
    <Box sx={{ maxWidth: 520, mx: 'auto', p: { xs: 2, sm: 4 } }}>
      <Paper elevation={0} sx={{ p: { xs: 2, sm: 3 }, borderRadius: 2, bgcolor: 'var(--md-surface-low)' }}>
        <Stack spacing={2.5}>
          <Stack spacing={0.5}>
            <Typography variant="h6" sx={{ fontWeight: 600 }}>
              Approve Bridge Console Sign-In
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Enter the 8-character code shown on the bridge&apos;s USB-C console to approve gate selection.
            </Typography>
          </Stack>

          <form onSubmit={handleLookup} autoComplete="off">
            <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-end' }}>
              <Field label="Console code">
                <TextField
                  size="small"
                  value={code}
                  placeholder="XXXX-XXXX"
                  required
                  slotProps={{ htmlInput: { maxLength: 9 } }}
                  onChange={(e) => setCode(formatClaimCode(e.target.value))}
                />
              </Field>
              <Button
                type="submit"
                variant="outlined"
                disabled={loading || code.replace(/-/g, '').length < 8}
              >
                {loading ? <CircularProgress size={18} /> : 'Look up'}
              </Button>
            </Stack>
          </form>

          {error && <Alert severity="error" role="alert">{error}</Alert>}

          {result && (
            <Alert severity={result.status === 'approved' ? 'success' : 'info'}>
              {result.status === 'approved'
                ? result.claimed
                  ? `Bridge claimed and console login approved (${result.gatesSent} gate(s) sent to the console menu).`
                  : `Console login approved (${result.gatesSent} gate(s) sent to the console menu).`
                : 'Console login denied.'}
            </Alert>
          )}

          {info && (
            <Paper elevation={0} sx={{ p: 2, borderRadius: 2, bgcolor: 'var(--md-surface-high)' }}>
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Typography variant="subtitle2" sx={{ fontFamily: 'monospace', fontWeight: 700 }}>
                    {info.deviceId}
                  </Typography>
                  <Chip size="small" variant="outlined" label={formatBoardVariant(info.boardVariant)} />
                  <Chip
                    size="small"
                    color={info.linked ? 'success' : 'warning'}
                    variant="outlined"
                    label={info.linked ? 'Linked' : 'Unlinked'}
                  />
                  <Chip
                    size="small"
                    color={info.status === 'pending' ? 'primary' : info.status === 'approved' ? 'success' : 'default'}
                    label={info.status}
                  />
                </Stack>

                <Typography variant="body2" color="text.secondary">
                  {info.deviceName ? `Name: ${info.deviceName} · ` : ''}
                  {info.gatePhone ? `Current gate: ${info.gatePhone} · ` : ''}
                  Expires: {info.expiresAt}
                </Typography>

                {!info.linked && isPending && (
                  <>
                    <Alert severity="info">
                      This bridge is not yet linked to an account. Approving will claim it to your account and send
                      your admin gates to the bridge&apos;s console menu.
                    </Alert>
                    <Field label="Bridge name (optional)">
                      <TextField
                        size="small"
                        value={bridgeName}
                        placeholder="Main Gate Bridge"
                        slotProps={{ htmlInput: { maxLength: 64 } }}
                        disabled={submitting}
                        onChange={(e) => setBridgeName(e.target.value)}
                      />
                    </Field>
                  </>
                )}

                {isPending && (
                  <Stack direction="row" spacing={1.5}>
                    <Button
                      variant="contained"
                      disabled={submitting}
                      onClick={() => { void handleDecision(true); }}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="outlined"
                      color="error"
                      disabled={submitting}
                      onClick={() => { void handleDecision(false); }}
                    >
                      Deny
                    </Button>
                  </Stack>
                )}
              </Stack>
            </Paper>
          )}

          <Box>
            <Button variant="text" onClick={onDone}>
              Back to Gate Manager
            </Button>
          </Box>
        </Stack>
      </Paper>
    </Box>
  );
}
