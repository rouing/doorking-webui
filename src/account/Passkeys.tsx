/**
 * @module web/ui/account/Passkeys
 *
 * Passkeys: the step-up dialog for sensitive actions and the user's passkey list.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, Dialog, Divider, LoadingIndicator, TextField, Tooltip } from 'material/react';
import {
  browserSupportsWebAuthn,
  getBrowserCapabilities,
  sendSignal,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
} from '@simplewebauthn/browser';
import type { PasskeyInfo } from '../types.ts';
import { api, errorText, onStepUp } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { usePhone } from '../phone.ts';
import { Field } from '../panes/fields.tsx';
import {
  Alert,
  ICON_SVG,
  Inline,
  OverlayHost,
  Stack,
  StatusChip,
  Surface,
  Typography,
} from '../ui/index.ts';
import { DEVICE_APPROVE_KEY } from '../lib/approval-keys.ts';
import { ApproveDevice } from './ApproveDevice.tsx';
import { HiddenFormSubmit, PasswordField } from './passwords.tsx';
import { formatCountdown, usePushApproval } from './usePushApproval.ts';

// Short browser name parsed from a User-Agent string.
function detectBrowser(ua: string): string {
  if (/Edg(?:A|iOS)?\//i.test(ua)) return 'Edge';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/Firefox\/|FxiOS\//i.test(ua)) return 'Firefox';
  if (/Chrome\/|CriOS\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';
  return 'Browser';
}

// Short OS/device name parsed from a User-Agent string.
function detectOs(ua: string): string {
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/CrOS/i.test(ua)) return 'Chromebook';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Linux/i.test(ua)) return 'Linux';
  return '';
}

// Builds a friendly label like "Chrome on Windows" for push-notification approval prompts.
export function describeDevice(userAgent?: string): string {
  const ua = (userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')).trim();
  if (!ua) return 'Web browser';
  const browser = detectBrowser(ua);
  const os = detectOs(ua);
  return os ? `${browser} on ${os}` : browser;
}

/**
 * A readable message for a failed passkey step (the browser's "not allowed" also means the user cancelled).
 *
 * @param err - Caught error value.
 * @returns `string` result.
 */
export function passkeyError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError')
    return 'The passkey request was cancelled or timed out.';
  if (name === 'InvalidStateError') return 'This device already has a passkey for your account.';
  return errorText(err);
}

interface PasskeysReply {
  passkeys: PasskeyInfo[];
  userHandle: string | null;
  pushApprovalAvailable?: boolean;
}

/**
 * Tells the browser which of the account's passkeys still work on this site, so the phone or password manager stops
 * offering removed ones (Chrome 132 and later; other browsers skip it).
 *
 * @param reply - API `PasskeysReply` payload (`{ passkeys, userHandle }`).
 */
function syncWithBrowser(reply: PasskeysReply): void {
  if (!reply.userHandle) return;
  const rpID = window.location.hostname;
  sendSignal({
    signalName: 'allAcceptedCredentials',
    rpID,
    userID: reply.userHandle,
    allAcceptedCredentialIDs: reply.passkeys
      .filter((passkey) => passkey.site === rpID)
      .map((passkey) => passkey.id),
  }).catch(() => {
    /* not supported */
  });
}

/**
 * Right after a password sign-in: lets the password manager that filled in the password save a passkey by itself,
 * without a prompt (Chrome 136 and later, where the browser supports it). Only the account's first passkey; the
 * server refuses otherwise, and any failure is ignored.
 */
export async function savePasskeyAfterSignIn(): Promise<void> {
  try {
    if (
      !browserSupportsWebAuthn() ||
      (await getBrowserCapabilities()).conditionalCreate !== 'supported'
    )
      return;
    const optionsJSON = await api<Parameters<typeof startRegistration>[0]['optionsJSON']>(
      'POST',
      '/api/me/passkeys/options',
      { auto: true },
    );
    const response = await startRegistration({ optionsJSON, useAutoRegister: true });
    syncWithBrowser(
      await api<PasskeysReply>('POST', '/api/me/passkeys', {
        name: 'Saved after sign-in',
        response,
        auto: true,
      }),
    );
  } catch {
    /* not this time */
  }
}

/**
 * Synced status badge with a sibling `material/react` Tooltip bound via `useId()`.
 */
function SyncedPasskeyBadge() {
  const chipId = useId();
  return (
    <>
      <StatusChip id={chipId} size="sm" tone="neutral" label="synced" tabIndex={0} />
      <Tooltip
        for={chipId}
        text="Backed up by your passkey provider, so it is on your other devices too"
        position="top"
      />
    </>
  );
}

/**
 * The "Confirm it's you" dialog for sensitive actions (a 403 { stepUp } reply, see api.ts onStepUp): confirms with
 * one of the user's passkeys, then the action is retried. Without a passkey it says to add one. Render once.
 *
 * @returns Rendered React element.
 */
export function StepUpDialog() {
  const [ask, setAsk] = useState<{ hasPasskey: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ severity: 'info' | 'error'; text: string } | null>(
    null,
  );
  const pendingResolve = useRef<((ok: boolean) => void) | null>(null);
  const stepUpGenRef = useRef(0);

  useEffect(() => {
    onStepUp(
      (reply) =>
        new Promise<boolean>((resolve) => {
          stepUpGenRef.current += 1;
          pendingResolve.current?.(false);
          pendingResolve.current = resolve;
          setFeedback(null);
          setAsk({ hasPasskey: reply.hasPasskey === true });
        }),
    );
    return () => {
      stepUpGenRef.current += 1;
      WebAuthnAbortService.cancelCeremony();
      onStepUp(() => Promise.resolve(false));
      const resolve = pendingResolve.current;
      pendingResolve.current = null;
      resolve?.(false);
    };
  }, []);

  const close = (ok: boolean) => {
    stepUpGenRef.current += 1;
    if (!ok) WebAuthnAbortService.cancelCeremony();
    const resolve = pendingResolve.current;
    pendingResolve.current = null;
    resolve?.(ok);
    setAsk(null);
    setBusy(false);
  };

  useBackLayer(ask !== null, () => close(false));

  async function confirmIt() {
    const gen = ++stepUpGenRef.current;
    setBusy(true);
    setFeedback({ severity: 'info', text: "Follow your browser's prompt…" });
    try {
      const optionsJSON = await api<Parameters<typeof startAuthentication>[0]['optionsJSON']>(
        'POST',
        '/api/me/step-up/options',
        {},
      );
      if (gen !== stepUpGenRef.current) return;
      const response = await startAuthentication({ optionsJSON });
      if (gen !== stepUpGenRef.current) return;
      await api('POST', '/api/me/step-up', { response });
      if (gen !== stepUpGenRef.current) return;
      close(true);
    } catch (err) {
      if (gen !== stepUpGenRef.current) return;
      setFeedback({ severity: 'error', text: passkeyError(err) });
      setBusy(false);
    }
  }

  return (
    <OverlayHost open={ask !== null}>
      <Dialog
        open
        size="medium"
        headline={ask?.hasPasskey ? "Confirm it's you" : 'A passkey is needed'}
        onClose={() => close(false)}
        actions={
          <>
            <Button variant="text" onClick={() => close(false)}>
              {ask?.hasPasskey ? 'Cancel' : 'Close'}
            </Button>
            {ask?.hasPasskey && (
              <Button
                variant="filled"
                loading={busy}
                disabled={busy || !browserSupportsWebAuthn()}
                onClick={() => {
                  void confirmIt();
                }}
              >
                Confirm with passkey
              </Button>
            )}
          </>
        }
      >
        <Stack gap={16}>
          <Typography variant="bodyMedium" tone="muted">
            {ask?.hasPasskey
              ? "Changes like this one need a quick confirmation with your passkey (fingerprint, face or device PIN). It covers your next changes for a few hours. No passkey on this device? In the browser's prompt, choose a phone or tablet and scan its QR code with the phone that has your passkey."
              : 'Changes like this one need a passkey. Add one in User Settings, under Passkeys, then try again.'}
          </Typography>
          {ask?.hasPasskey && !browserSupportsWebAuthn() && (
            <Alert severity="info">
              Passkeys aren&apos;t supported in this browser or context. Open this site over HTTPS
              in a supported browser to confirm with your passkey.
            </Alert>
          )}
          {feedback && (
            <Alert
              severity={feedback.severity}
              role={feedback.severity === 'error' ? 'alert' : 'status'}
            >
              {feedback.text}
            </Alert>
          )}
        </Stack>
      </Dialog>
    </OverlayHost>
  );
}

interface PasskeysProps {
  askPassword: boolean;
  stepUpMinutes: number;
}

/**
 * The user's passkeys: add (after confirming the password, when the account has one), rename, remove. Passkeys work on the
 * site name they were made on: the public HTTPS name, or localhost on the server.
 *
 * @param props - Component props.
 * @param props.askPassword - Ask password.
 * @param props.stepUpMinutes - Step up minutes.
 * @returns Rendered React element.
 */
export function Passkeys({ askPassword, stepUpMinutes }: PasskeysProps) {
  const [list, setList] = useState<PasskeyInfo[]>([]);
  const [pushApprovalAvailable, setPushApprovalAvailable] = useState(false);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [approval, setApproval] = useState(() => {
    try {
      return sessionStorage.getItem(DEVICE_APPROVE_KEY) || '';
    } catch {
      return '';
    }
  }); // a code from another device
  const [feedback, setFeedback] = useState<{
    severity: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [removingId, setRemovingId] = useState('');
  const [renaming, setRenaming] = useState<PasskeyInfo | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renamingBusy, setRenamingBusy] = useState(false);
  const [renameError, setRenameError] = useState('');
  const [dialog, confirm] = useConfirm();
  const phone = usePhone();

  const nameRef = useRef(name);
  nameRef.current = name;
  const passwordRef = useRef(password);
  passwordRef.current = password;

  const show = useCallback((reply: PasskeysReply) => {
    setList(reply.passkeys);
    if (typeof reply.pushApprovalAvailable === 'boolean')
      setPushApprovalAvailable(reply.pushApprovalAvailable);
    syncWithBrowser(reply);
  }, []);
  const load = useCallback(
    () =>
      api<PasskeysReply>('GET', '/api/me/passkeys').then(show, (err) =>
        setFeedback({ severity: 'error', text: errorText(err) }),
      ),
    [show],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const closeRename = () => {
    if (renamingBusy) return;
    setRenaming(null);
    setRenameError('');
  };
  useBackLayer(!phone && renaming !== null, closeRename);

  async function registerPasskey(approvalOverride?: string) {
    const code = (approvalOverride ?? approval).trim();
    setBusy(true);
    setFeedback({ severity: 'info', text: "Follow your browser's prompt…" });
    try {
      const optionsJSON = await api<Parameters<typeof startRegistration>[0]['optionsJSON']>(
        'POST',
        '/api/me/passkeys/options',
        code ? { approval: code } : { password: passwordRef.current },
      );
      setPassword('');
      const response = await startRegistration({ optionsJSON });
      show(
        await api<PasskeysReply>('POST', '/api/me/passkeys', {
          name: nameRef.current.trim(),
          response,
        }),
      );
      setName('');
      setApproval('');
      try {
        sessionStorage.removeItem(DEVICE_APPROVE_KEY);
      } catch {
        /* storage blocked */
      }
      setFeedback({
        severity: 'success',
        text: 'Passkey added. You can now use "Sign in with a passkey".',
      });
    } catch (err) {
      setFeedback({ severity: 'error', text: passkeyError(err) });
    }
    setBusy(false);
  }

  const registerPasskeyRef = useRef(registerPasskey);
  registerPasskeyRef.current = registerPasskey;

  const { pendingPush, pushStarting, pushSecondsLeft, requestPushApproval, cancelPushApproval } =
    usePushApproval({
      deviceLabel: describeDevice,
      onApproved: (approvalCode) => {
        setApproval(approvalCode);
        void registerPasskeyRef.current(approvalCode);
      },
      onFeedback: setFeedback,
    });

  function add(event: FormEvent) {
    event.preventDefault();
    void registerPasskey();
  }

  const openRename = (passkey: PasskeyInfo) => {
    setRenaming(passkey);
    setRenameValue(passkey.name);
    setRenameError('');
  };

  async function saveRename() {
    if (!renaming) return;
    const next = renameValue.trim();
    if (!next || next === renaming.name) {
      closeRename();
      return;
    }
    setRenamingBusy(true);
    setRenameError('');
    try {
      show(
        await api<PasskeysReply>('PUT', `/api/me/passkeys/${encodeURIComponent(renaming.id)}`, {
          name: next,
        }),
      );
      setRenaming(null);
      setFeedback({ severity: 'success', text: `Renamed passkey to "${next}".` });
    } catch (err) {
      setRenameError(errorText(err));
    } finally {
      setRenamingBusy(false);
    }
  }

  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    void saveRename();
  };

  const remove = async (passkey: PasskeyInfo) => {
    if (
      !(await confirm({
        title: `Remove the passkey "${passkey.name}"?`,
        action: 'Remove',
        color: 'red',
        body: 'It will no longer sign you in. Also delete it from the device or password manager that holds it.',
      }))
    )
      return;
    setRemovingId(passkey.id);
    try {
      show(
        await api<PasskeysReply>('DELETE', `/api/me/passkeys/${encodeURIComponent(passkey.id)}`),
      );
      setFeedback({ severity: 'success', text: `Removed "${passkey.name}".` });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setRemovingId('');
    }
  };

  const canSaveRename =
    !renamingBusy && Boolean(renameValue.trim()) && renameValue.trim() !== renaming?.name;

  return (
    <Surface level={1} pad={20}>
      {dialog}
      <Stack gap={16}>
        <Typography variant="titleLarge" as="h2">
          Passkeys
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          Sign in with your fingerprint, face or device PIN instead of typing your password. Your
          other ways to sign in keep working too. A passkey works on the address it was added on (
          {window.location.host}).
        </Typography>
        <Typography variant="bodyMedium" tone="muted">
          Sending changes to a gate, scheduled transfers, gate users, API keys, the gate&apos;s DKS
          login and linking a sign-in need a passkey: you confirm with it, and that covers your
          changes for{' '}
          {stepUpMinutes % 60 ? `${stepUpMinutes} minutes` : `${stepUpMinutes / 60} hours`}.
        </Typography>
        {list.length > 0 && (
          <Stack gap={10}>
            {list.map((passkey) => (
              <Surface key={passkey.id} level={2} pad={12} radius="md">
                <Inline gap={12} align="center" justify="space-between" wrap>
                  <div style={{ minWidth: 0, flex: '1 1 12rem' }}>
                    <Inline gap={8} align="center" wrap>
                      <Typography variant="titleSmall">{passkey.name}</Typography>
                      {passkey.synced && <SyncedPasskeyBadge />}
                    </Inline>
                    <Typography variant="bodySmall" tone="muted">
                      {passkey.site} · Added {fmtTime(passkey.createdAt)} · Last used{' '}
                      {passkey.lastUsedAt ? fmtTime(passkey.lastUsedAt) : 'never'}
                    </Typography>
                  </div>
                  <Inline gap={8} style={{ flexShrink: 0 }}>
                    {!phone && (
                      <Button size="xs" variant="tonal" onClick={() => openRename(passkey)}>
                        Rename
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="text"
                      className="dk-tone-error"
                      loading={removingId === passkey.id}
                      disabled={removingId !== ''}
                      onClick={() => {
                        void remove(passkey);
                      }}
                    >
                      Remove
                    </Button>
                  </Inline>
                </Inline>
              </Surface>
            ))}
          </Stack>
        )}
        {browserSupportsWebAuthn() && (
          <Stack gap={16}>
            <form onSubmit={add} autoComplete="off">
              <HiddenFormSubmit disabled={busy || Boolean(pendingPush)} />
              <Inline gap={12} align="flex-end" wrap>
                <Field label="Name (e.g. iPhone, YubiKey)">
                  <TextField
                    variant="filled"
                    density={phone ? 'default' : 'compact'}
                    value={name}
                    maxlength={40}
                    aria-label="Passkey name"
                    onInput={(event) => setName(event.detail.value)}
                  />
                </Field>
                {list.length > 0 && (
                  <Field label="Approval code (from another device)" help="approvalCode">
                    <TextField
                      variant="filled"
                      density={phone ? 'default' : 'compact'}
                      value={approval}
                      placeholder="ABCD-EFGH"
                      autocomplete="one-time-code"
                      maxlength={12}
                      aria-label="Approval code"
                      onInput={(event) => setApproval(event.detail.value)}
                    />
                  </Field>
                )}
                {askPassword && !approval.trim() && (
                  <div style={{ width: '15rem', maxWidth: '100%' }}>
                    <PasswordField
                      label="Your current password"
                      value={password}
                      required={!list.length}
                      autoComplete="current-password"
                      onChange={setPassword}
                    />
                  </div>
                )}
                <Button
                  type="submit"
                  variant="filled"
                  loading={busy}
                  disabled={busy || Boolean(pendingPush)}
                >
                  Add a passkey
                </Button>
              </Inline>
            </form>
            {list.length > 0 && pushApprovalAvailable && !pendingPush && (
              <Surface level={2} pad={12} radius="md">
                <Inline gap={16} align="center" justify="space-between" wrap>
                  <Stack gap={2} style={{ flex: '1 1 14rem', minWidth: 0 }}>
                    <Typography variant="titleSmall">Approve on your Android phone</Typography>
                    <Typography variant="bodyMedium" tone="muted">
                      Send a push notification to your Android app to approve this device without
                      typing a code.
                    </Typography>
                  </Stack>
                  <Button
                    variant="filled"
                    loading={pushStarting}
                    disabled={busy || pushStarting}
                    icon={ICON_SVG.phoneAndroidOutlined}
                    onClick={() => {
                      void requestPushApproval();
                    }}
                    style={{ flexShrink: 0 }}
                  >
                    Approve with Android app
                  </Button>
                </Inline>
              </Surface>
            )}
            {pendingPush &&
              (() => {
                const matchText = String(pendingPush.numberMatch).padStart(2, '0');
                return (
                  <Surface
                    level={2}
                    pad={16}
                    radius="md"
                    style={{ border: '1px solid var(--mtrl-sys-color-primary)' }}
                  >
                    <Inline gap={20} align="center" wrap>
                      <div
                        aria-label={`Verification number ${matchText}`}
                        style={{
                          minWidth: 76,
                          padding: '10px 16px',
                          borderRadius: 'var(--mtrl-sys-shape-corner-small)',
                          backgroundColor: 'var(--mtrl-sys-color-primary)',
                          color: 'var(--mtrl-sys-color-on-primary)',
                          textAlign: 'center',
                          fontFamily:
                            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                          fontSize: '2.25rem',
                          fontWeight: 700,
                          lineHeight: 1,
                          fontVariantNumeric: 'tabular-nums',
                          letterSpacing: '0.06em',
                          flexShrink: 0,
                        }}
                      >
                        {matchText}
                      </div>
                      <Stack gap={6} style={{ flex: '1 1 14rem', minWidth: 0 }}>
                        <Typography variant="titleMedium">
                          Open the notification on your Android phone and tap {matchText}
                        </Typography>
                        <Inline gap={8} align="center">
                          <LoadingIndicator size={16} aria-label="Waiting for approval" />
                          <Typography variant="bodyMedium" tone="muted" tabularNums>
                            Waiting for approval
                            {pushSecondsLeft > 0
                              ? ` · Expires in ${formatCountdown(pushSecondsLeft)}`
                              : '…'}
                          </Typography>
                        </Inline>
                      </Stack>
                      <Button
                        variant="tonal"
                        onClick={cancelPushApproval}
                        style={{ flexShrink: 0 }}
                      >
                        Cancel
                      </Button>
                    </Inline>
                  </Surface>
                );
              })()}
          </Stack>
        )}
        {!browserSupportsWebAuthn() && (
          <Typography variant="bodyMedium" tone="muted">
            This browser doesn&apos;t support passkeys.
          </Typography>
        )}
        {feedback && (
          <Alert
            severity={feedback.severity}
            role={feedback.severity === 'error' ? 'alert' : 'status'}
          >
            {feedback.text}
          </Alert>
        )}
        {list.length > 0 && (
          <>
            <Divider />
            <ApproveDevice />
          </>
        )}
      </Stack>

      {!phone && (
        <OverlayHost open={renaming !== null}>
          <Dialog
            open
            size="medium"
            headline="Rename passkey"
            noCloseOnScrimClick
            onCancel={(event) => {
              if (renamingBusy) event.preventDefault();
            }}
            onClose={closeRename}
            actions={
              <>
                <Button variant="text" onClick={closeRename} disabled={renamingBusy}>
                  Cancel
                </Button>
                <Button
                  variant="filled"
                  loading={renamingBusy}
                  disabled={!canSaveRename}
                  onClick={() => {
                    void saveRename();
                  }}
                >
                  Save
                </Button>
              </>
            }
          >
            <form onSubmit={submitRename} autoComplete="off">
              <HiddenFormSubmit disabled={!canSaveRename} />
              <Stack gap={16}>
                <Typography variant="bodyMedium" tone="muted">
                  Choose a new name for <strong>{renaming?.name}</strong>.
                </Typography>
                <TextField
                  variant="filled"
                  label="Passkey name"
                  value={renameValue}
                  maxlength={40}
                  onInput={(event) => setRenameValue(event.detail.value)}
                  style={{ width: '100%' }}
                />
                {renameError && (
                  <Alert severity="error" role="alert">
                    {renameError}
                  </Alert>
                )}
              </Stack>
            </form>
          </Dialog>
        </OverlayHost>
      )}
    </Surface>
  );
}
