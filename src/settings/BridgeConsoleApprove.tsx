/**
 * @module web/ui/settings/BridgeConsoleApprove
 *
 * Console sign-in device-code approval view (`/approve` / `/approve?code=XXXX-XXXX`, `AC-33`, `SB-30`, `SB-33`).
 */
import { useCallback, useState, type FormEvent } from 'react';
import { Button, TextField } from 'material/react';
import type { BridgeConsoleAuthApproveResult, BridgeConsoleAuthInfo } from '../types.ts';
import { approveBridgeConsoleAuth, errorText, getBridgeConsoleAuth } from '../api.ts';
import { BRIDGE_APPROVE_CODE_KEY } from '../lib/approval-keys.ts';
import { formatBoardVariant, formatClaimCode } from '../lib/shared.ts';
import { Field } from '../panes/fields.tsx';
import { usePhone } from '../phone.ts';
import { Alert, Inline, Stack, StatusChip, Surface, Typography } from '../ui/index.ts';

interface BridgeConsoleApproveProps {
  onDone: () => void;
}

/**
 * Extracts and immediately scrubs `?code=` from the URL bar into `sessionStorage`,
 * returning any scrubbed or previously stored formatted console approval code (`M-18c`).
 */
export function scrubBridgeApproveCode(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('code');
  if (raw !== null) {
    const formatted = formatClaimCode(raw);
    params.delete('code');
    const nextSearch = params.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (nextSearch ? `?${nextSearch}` : '') + window.location.hash,
    );
    try {
      if (formatted) window.sessionStorage.setItem(BRIDGE_APPROVE_CODE_KEY, formatted);
      else window.sessionStorage.removeItem(BRIDGE_APPROVE_CODE_KEY);
    } catch {
      /* storage blocked */
    }
    return formatted;
  }
  try {
    return window.sessionStorage.getItem(BRIDGE_APPROVE_CODE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function clearBridgeApproveCode(): void {
  try {
    window.sessionStorage.removeItem(BRIDGE_APPROVE_CODE_KEY);
  } catch {
    /* storage blocked */
  }
}

/**
 * Staff approval page for `login` on a Serial Bridge's USB-C UART0 console (`AC-33`).
 * Requires an explicit button click before querying a pre-filled code (`M-18c`).
 */
export function BridgeConsoleApprove({ onDone }: BridgeConsoleApproveProps) {
  const phone = usePhone();
  const fieldDensity = phone ? 'default' : 'compact';
  const [code, setCode] = useState<string>(scrubBridgeApproveCode);
  const [lookupCode, setLookupCode] = useState<string>('');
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
  const statusTone =
    info?.status === 'pending' ? 'primary' : info?.status === 'approved' ? 'success' : 'neutral';

  return (
    <div style={{ maxWidth: 520, marginInline: 'auto', padding: phone ? 16 : 32 }}>
      <Surface level={1} radius="lg" pad={phone ? 16 : 24}>
        <Stack gap={20}>
          <Stack gap={4}>
            <Typography as="h1" variant="titleLarge">
              Approve Bridge Console Sign-In
            </Typography>
            <Typography variant="bodyMedium" tone="muted">
              Enter the 8-character code shown on the bridge&apos;s USB-C console to approve gate
              selection.
            </Typography>
          </Stack>

          <form onSubmit={handleLookup} autoComplete="off">
            <Inline gap={12} align="flex-end" wrap>
              <Field label="Console code">
                <TextField
                  variant="filled"
                  density={fieldDensity}
                  value={code}
                  placeholder="XXXX-XXXX"
                  required
                  maxlength={9}
                  aria-label="Console code"
                  onInput={(e) => setCode(formatClaimCode(e.detail.value))}
                />
              </Field>
              <Button
                type="submit"
                variant="tonal"
                loading={loading}
                disabled={loading || code.replace(/-/g, '').length < 8}
              >
                Look up
              </Button>
            </Inline>
          </form>

          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}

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
            <Surface level={2} radius="lg" pad={16}>
              <Stack gap={12}>
                <Inline gap={8} align="center" wrap>
                  <Typography as="span" variant="titleSmall" mono>
                    {info.deviceId}
                  </Typography>
                  <StatusChip
                    size="sm"
                    tone="neutral"
                    label={formatBoardVariant(info.boardVariant)}
                  />
                  <StatusChip
                    size="sm"
                    tone={info.linked ? 'success' : 'warning'}
                    label={info.linked ? 'Linked' : 'Unlinked'}
                  />
                  <StatusChip size="sm" tone={statusTone} label={info.status} />
                </Inline>

                <Typography variant="bodyMedium" tone="muted">
                  {info.deviceName ? `Name: ${info.deviceName} · ` : ''}
                  {info.gatePhone ? `Current gate: ${info.gatePhone} · ` : ''}
                  Expires: {info.expiresAt}
                </Typography>

                {!info.linked && isPending && (
                  <>
                    <Alert severity="info">
                      This bridge is not yet linked to an account. Approving will claim it to your
                      account and send your admin gates to the bridge&apos;s console menu.
                    </Alert>
                    <Field label="Bridge name (optional)">
                      <TextField
                        variant="filled"
                        density={fieldDensity}
                        value={bridgeName}
                        placeholder="Main Gate Bridge"
                        maxlength={64}
                        aria-label="Bridge name"
                        disabled={submitting}
                        onInput={(e) => setBridgeName(e.detail.value)}
                      />
                    </Field>
                  </>
                )}

                {isPending && (
                  <Inline gap={12} wrap>
                    <Button
                      variant="filled"
                      loading={submitting}
                      disabled={submitting}
                      onClick={() => {
                        void handleDecision(true);
                      }}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="tonal"
                      className="dk-tone-error"
                      disabled={submitting}
                      onClick={() => {
                        void handleDecision(false);
                      }}
                    >
                      Deny
                    </Button>
                  </Inline>
                )}
              </Stack>
            </Surface>
          )}

          <div>
            <Button variant="text" onClick={onDone}>
              Back to Gate Manager
            </Button>
          </div>
        </Stack>
      </Surface>
    </div>
  );
}
