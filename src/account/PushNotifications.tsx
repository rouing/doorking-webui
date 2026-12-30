/**
 * @module web/ui/account/PushNotifications
 *
 * Manages per-device Web Push alert subscriptions for the signed-in user inside User Settings.
 */
import { useCallback, useEffect, useState } from 'react';
import { Button, TextField } from 'material/react';
import type { PushSubscriptionInfo } from '../types.ts';
import { api, errorText } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { base64UrlToBytes } from '../lib/shared.ts';
import { Alert, Inline, Stack, StatusChip, Surface, Typography } from '../ui/index.ts';
import { describeDevice } from './Passkeys.tsx';

/**
 * Push notification settings card: lets users enable/disable Web Push on this device, test delivery, and remove
 * subscribed devices.
 *
 * @returns Rendered React element.
 */
export function PushNotificationsCard() {
  const supported =
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window;
  const [publicKey, setPublicKey] = useState('');
  const [subscriptions, setSubscriptions] = useState<PushSubscriptionInfo[]>([]);
  const [fcmTokens, setFcmTokens] = useState<PushSubscriptionInfo[]>([]);
  const [subscribedHere, setSubscribedHere] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    supported ? Notification.permission : 'default',
  );
  const [label, setLabel] = useState(() => describeDevice());
  const [busy, setBusy] = useState(false);
  const [removingKey, setRemovingKey] = useState('');
  const [feedback, setFeedback] = useState<{
    severity: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [dialog, confirm] = useConfirm();

  const load = useCallback(async () => {
    const [pushRes, fcmRes] = await Promise.allSettled([
      api<{ publicKey: string; subscriptions: PushSubscriptionInfo[] }>('GET', '/api/me/push'),
      api<{ enabled: boolean; tokens: PushSubscriptionInfo[] }>('GET', '/api/me/fcm'),
    ]);
    const errors: string[] = [];
    if (pushRes.status === 'fulfilled') {
      setPublicKey(pushRes.value.publicKey);
      setSubscriptions(pushRes.value.subscriptions);
    }
    if (pushRes.status === 'rejected') {
      errors.push(errorText(pushRes.reason));
    }
    if (fcmRes.status === 'fulfilled') {
      setFcmTokens(fcmRes.value.tokens || []);
    }
    if (fcmRes.status === 'rejected') {
      errors.push(`Android devices: ${errorText(fcmRes.reason)}`);
    }
    if (errors.length) {
      setFeedback({ severity: 'error', text: errors.join(' · ') });
    }
    if (!supported) return;
    setPermission(Notification.permission);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      setSubscribedHere(Boolean(sub));
    } catch {
      setSubscribedHere(false);
    }
  }, [supported]);

  useEffect(() => {
    void load();
  }, [load]);

  const enableOnThisDevice = async () => {
    if (!supported || !publicKey) return;
    setBusy(true);
    setFeedback(null);
    let createdSub: PushSubscription | null = null;
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted') {
        setFeedback({
          severity: 'error',
          text: 'Browser notification permission was not granted.',
        });
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub =
        existing ||
        (await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: base64UrlToBytes(publicKey),
        }));
      if (!existing) createdSub = sub;
      const json = sub.toJSON();
      const reply = await api<{ subscriptions: PushSubscriptionInfo[] }>('POST', '/api/me/push', {
        endpoint: json.endpoint,
        keys: json.keys,
        label: label.trim() || describeDevice(),
      });
      createdSub = null;
      setSubscriptions(reply.subscriptions);
      setSubscribedHere(true);
      setFeedback({ severity: 'success', text: 'Push notifications enabled on this device.' });
    } catch (err) {
      if (createdSub) await createdSub.unsubscribe().catch(() => {});
      setFeedback({ severity: 'error', text: `Could not enable push: ${errorText(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const disableOnThisDevice = async () => {
    if (!supported) return;
    setBusy(true);
    setFeedback(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      let serverWarning = '';
      if (sub) {
        try {
          await api('DELETE', `/api/me/push/${encodeURIComponent(sub.endpoint)}`);
        } catch (err) {
          serverWarning = ` (could not remove from server: ${errorText(err)})`;
        }
        await sub.unsubscribe();
      }
      setSubscribedHere(false);
      await load();
      setFeedback(
        serverWarning
          ? { severity: 'error', text: `Push notifications unsubscribed locally${serverWarning}` }
          : { severity: 'success', text: 'Push notifications disabled on this device.' },
      );
    } catch (err) {
      setFeedback({ severity: 'error', text: `Could not disable push: ${errorText(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const removeRow = async (kind: 'fcm' | 'web', dev: PushSubscriptionInfo) => {
    const body =
      kind === 'fcm'
        ? 'This Android device will no longer receive push notifications until you re-enable them in the app.'
        : 'This device will no longer receive push notifications until you re-enable them on it.';
    if (!(await confirm({ title: `Remove "${dev.label}"?`, action: 'Remove', color: 'red', body })))
      return;
    setRemovingKey(`${kind}-${dev.id}`);
    setFeedback(null);
    try {
      const id = encodeURIComponent(dev.id);
      if (kind === 'fcm') {
        const reply = await api<{ tokens: PushSubscriptionInfo[] }>('DELETE', `/api/me/fcm/${id}`);
        setFcmTokens(reply.tokens || []);
      }
      if (kind === 'web') {
        const reply = await api<{ subscriptions: PushSubscriptionInfo[] }>(
          'DELETE',
          `/api/me/push/${id}`,
        );
        setSubscriptions(reply.subscriptions);
      }
      setFeedback({ severity: 'success', text: `Removed "${dev.label}".` });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setRemovingKey('');
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setFeedback({ severity: 'info', text: 'Sending test notification…' });
    try {
      const reply = await api<{ sent: number; failed: number; removed: number }>(
        'POST',
        '/api/me/push/test',
        {},
      );
      setFeedback(
        reply.sent > 0
          ? {
              severity: 'success',
              text: `Sent to ${reply.sent} device${reply.sent === 1 ? '' : 's'}.`,
            }
          : { severity: 'error', text: 'No active push devices received the test notification.' },
      );
      if (reply.removed > 0) await load();
    } catch (err) {
      setFeedback({ severity: 'error', text: `Test failed: ${errorText(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const toDeviceRow = (
    kind: 'fcm' | 'web',
    dev: PushSubscriptionInfo,
    chipLabel: string,
    chipTone: 'primary' | 'neutral',
  ) => {
    const key = `${kind}-${dev.id}`;
    return {
      key,
      label: dev.label,
      subtitle: `Added ${fmtTime(dev.createdAt)} · Last alert ${dev.lastUsedAt ? fmtTime(dev.lastUsedAt) : 'never'}`,
      chipLabel,
      chipTone,
      busy: removingKey === key,
      onRemove: () => {
        void removeRow(kind, dev);
      },
    };
  };
  const devices = [
    ...fcmTokens.map((dev) => toDeviceRow('fcm', dev, 'Android', 'primary')),
    ...subscriptions.map((sub) => toDeviceRow('web', sub, 'Browser', 'neutral')),
  ];
  const hasDevices = devices.length > 0;
  const anyBusy = busy || removingKey !== '';

  return (
    <Surface level={1} pad={20}>
      {dialog}
      <Stack gap={16}>
        <Inline gap={12} align="center" wrap>
          <Typography variant="titleLarge" as="h2">
            Push notifications
          </Typography>
          {subscribedHere && <StatusChip size="sm" tone="success" label="Enabled on this device" />}
        </Inline>
        <Typography variant="bodyMedium" tone="muted">
          Receive instant browser or home-screen alerts when important gate or account events occur.
          On iOS 16.4+, install this app via Share → Add to Home Screen first.
        </Typography>
        {!supported && (
          <Alert severity="warning">
            Push notifications are not supported in this browser context (requires HTTPS, a
            supported browser, or iOS Add to Home Screen).
          </Alert>
        )}
        {supported && permission === 'denied' && (
          <Alert severity="warning">
            Notifications are currently blocked for this site. To re-enable them, open your
            browser&apos;s site settings (tap the lock or settings icon in the address bar, or open
            device Settings → Notifications for this app), allow notifications, and reload this
            page.
          </Alert>
        )}
        {supported && permission !== 'denied' && (
          <Inline gap={12} align="center" wrap>
            {!subscribedHere && (
              <TextField
                variant="filled"
                label="Device label"
                value={label}
                maxlength={60}
                onInput={(event) => setLabel(event.detail.value)}
                style={{ width: '14rem', maxWidth: '100%' }}
              />
            )}
            {!subscribedHere && (
              <Button
                variant="filled"
                loading={busy}
                disabled={anyBusy || !publicKey}
                onClick={() => {
                  void enableOnThisDevice();
                }}
              >
                Enable push on this device
              </Button>
            )}
            {subscribedHere && (
              <Button
                variant="tonal"
                loading={busy}
                disabled={anyBusy}
                onClick={() => {
                  void disableOnThisDevice();
                }}
              >
                Disable on this device
              </Button>
            )}
            {hasDevices && (
              <Button
                variant="tonal"
                disabled={anyBusy}
                onClick={() => {
                  void sendTest();
                }}
              >
                Send test notification
              </Button>
            )}
          </Inline>
        )}
        {hasDevices && (
          <Stack gap={10}>
            {devices.map((device) => (
              <Surface key={device.key} level={2} pad={12} radius="md">
                <Inline gap={12} align="center" justify="space-between" wrap>
                  <div style={{ minWidth: 0, flex: '1 1 12rem' }}>
                    <Inline gap={6} align="center" wrap>
                      <Typography variant="titleSmall">{device.label}</Typography>
                      <StatusChip size="sm" tone={device.chipTone} label={device.chipLabel} />
                    </Inline>
                    <Typography variant="bodySmall" tone="muted">
                      {device.subtitle}
                    </Typography>
                  </div>
                  <Button
                    size="xs"
                    variant="text"
                    className="dk-tone-error"
                    loading={device.busy}
                    disabled={anyBusy}
                    onClick={device.onRemove}
                  >
                    Remove
                  </Button>
                </Inline>
              </Surface>
            ))}
          </Stack>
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
    </Surface>
  );
}
