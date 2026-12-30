/**
 * @module web/ui/portal/PortalRequestsTab
 *
 * Resident Portal "Requests" tab: self-service change request form and request history.
 */
import { Fragment, useState, type SyntheticEvent } from 'react';
import { Button, Divider, Select, SelectOption, TextField } from 'material/react';
import type { PortalMeReply, ResidentRequest } from '../types.ts';
import { fmtPhone, parseNanpPhone } from '../lib/shared.ts';
import { fmtTime } from '../format.ts';
import { canSubmitPortalRequest } from './usePortalData.ts';
import {
  PHONE_MAX_LENGTH_1812,
  phoneAllowedForSlot1812,
  validatePhone1812,
} from '../panes/resident1812.ts';
import {
  Alert,
  ICON_SVG,
  Inline,
  Skeleton,
  Stack,
  StatusChip,
  Surface,
  Typography,
  type StatusChipTone,
} from '../ui/index.ts';

type RequestKind = ResidentRequest['kind'];

const REQUEST_KIND_LABELS: Record<RequestKind, string> = {
  phone: 'Phone update',
  hidden: 'Directory listing',
  cardIssue: 'Lost remote / card',
  other: 'Other',
};

function isRequestKind(value: string | null): value is RequestKind {
  return value === 'phone' || value === 'hidden' || value === 'cardIssue' || value === 'other';
}

function validatePhoneRequest(
  is1812: boolean,
  phoneSlotAllowed: boolean,
  directoryCode: string,
  phone: string,
): string {
  if (is1812) {
    if (!phoneSlotAllowed) {
      return (
        validatePhone1812(phone || '1', directoryCode) ||
        'Phone numbers are only supported on directory codes 24..50.'
      );
    }
    const phoneErr = validatePhone1812(phone, directoryCode);
    if (phoneErr || !phone.trim()) {
      return phoneErr || 'Enter a phone number (up to 20 characters: digits and * # , - ( )).';
    }
    return '';
  }
  if (!parseNanpPhone(phone)) {
    return 'Enter a valid 7- or 10-digit phone number (e.g. (214) 555-0100).';
  }
  return '';
}

function phoneSupportingText(
  reqPhoneError: string,
  phoneSlotAllowed: boolean,
  is1812: boolean,
  directoryCode: string,
): string {
  if (reqPhoneError) return reqPhoneError;
  if (!phoneSlotAllowed) {
    return `Directory code ${directoryCode} cannot store a phone number on 1812 gates (slots 24..50 only).`;
  }
  if (is1812) {
    return `Up to ${PHONE_MAX_LENGTH_1812} characters: digits and * # , - ( ).`;
  }
  return 'Enter a 7- or 10-digit phone number.';
}

function requestStatusTone(status: ResidentRequest['status']): StatusChipTone {
  if (status === 'approved') return 'success';
  if (status === 'rejected') return 'error';
  return 'warning';
}

interface PortalRequestsTabProps {
  me: PortalMeReply | null;
  loadingMe: boolean;
  requests: ResidentRequest[];
  loadingRequests: boolean;
  offline: boolean;
  submitting: boolean;
  unitMismatch?: boolean;
  onRefresh: () => void;
  onSubmit: (input: { kind: RequestKind; phone: string; note: string }) => Promise<boolean>;
}

export function PortalRequestsTab({
  me,
  loadingMe,
  requests,
  loadingRequests,
  offline,
  submitting,
  unitMismatch = false,
  onRefresh,
  onSubmit,
}: PortalRequestsTabProps) {
  const [reqKind, setReqKind] = useState<RequestKind>('phone');
  const [reqPhone, setReqPhone] = useState('');
  const [reqPhoneError, setReqPhoneError] = useState('');
  const [reqNote, setReqNote] = useState('');

  if (loadingMe && !me) {
    return (
      <Surface level={1} pad={16}>
        <Stack gap={16}>
          <Skeleton variant="text" width="45%" height={30} />
          <Skeleton variant="rounded" height={40} />
          <Skeleton variant="rounded" height={80} />
        </Stack>
      </Surface>
    );
  }
  if (!me) return null;

  const caps = me.gate.capabilities;
  const is1812 = caps.systemFamily === 'series1812';
  const showHiddenOption = caps.supportsHiddenDirectory;
  const activeKind: RequestKind = reqKind === 'hidden' && !showHiddenOption ? 'phone' : reqKind;
  const phoneSlotAllowed = !is1812 || phoneAllowedForSlot1812(me.unit.directoryCode);

  const submitAllowed = canSubmitPortalRequest({ offline, submitting, unitMismatch });

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!submitAllowed) return;
    if (activeKind === 'phone') {
      const phoneErr = validatePhoneRequest(
        is1812,
        phoneSlotAllowed,
        me.unit.directoryCode,
        reqPhone,
      );
      if (phoneErr) {
        setReqPhoneError(phoneErr);
        return;
      }
    }
    setReqPhoneError('');
    if (await onSubmit({ kind: activeKind, phone: reqPhone.trim(), note: reqNote.trim() })) {
      setReqPhone('');
      setReqNote('');
    }
  };

  return (
    <Stack gap={16}>
      {me.portal.allowRequests ? (
        <Surface level={1} pad={16}>
          <form onSubmit={handleSubmit} autoComplete="off">
            <Stack gap={16}>
              <Typography variant="titleLarge" as="h2">
                Request a Change
              </Typography>
              <Select
                label="What do you need?"
                value={activeKind}
                style={{ width: '100%' }}
                onChange={(event) => {
                  const next = event.detail.value;
                  if (!isRequestKind(next)) return;
                  setReqKind(next);
                  setReqPhoneError('');
                }}
              >
                <SelectOption value="phone" label={REQUEST_KIND_LABELS.phone} />
                {showHiddenOption && (
                  <SelectOption value="hidden" label={REQUEST_KIND_LABELS.hidden} />
                )}
                <SelectOption value="cardIssue" label={REQUEST_KIND_LABELS.cardIssue} />
                <SelectOption value="other" label={REQUEST_KIND_LABELS.other} />
              </Select>

              {activeKind === 'phone' && (
                <TextField
                  type="tel"
                  label="New call-box phone number"
                  placeholder={is1812 ? '555-0100' : '(214) 555-0100'}
                  value={reqPhone}
                  required
                  disabled={!phoneSlotAllowed}
                  error={Boolean(reqPhoneError) || !phoneSlotAllowed}
                  supportingText={phoneSupportingText(
                    reqPhoneError,
                    phoneSlotAllowed,
                    is1812,
                    me.unit.directoryCode,
                  )}
                  inputmode="tel"
                  maxlength={is1812 ? PHONE_MAX_LENGTH_1812 : undefined}
                  style={{ width: '100%' }}
                  onInput={(event) => {
                    setReqPhone(event.detail.value);
                    if (reqPhoneError) setReqPhoneError('');
                  }}
                />
              )}

              <TextField
                type="multiline"
                label="Details for management (optional)"
                value={reqNote}
                style={{ width: '100%' }}
                onInput={(event) => setReqNote(event.detail.value)}
              />

              {unitMismatch && <Alert severity="info">Loading selected unit details…</Alert>}

              <div>
                <Button
                  type="submit"
                  variant="filled"
                  loading={submitting}
                  disabled={!submitAllowed}
                >
                  Send request to management
                </Button>
              </div>
            </Stack>
          </form>
        </Surface>
      ) : (
        <Surface level={1} pad={16}>
          <Stack gap={10}>
            <Typography variant="titleLarge" as="h2">
              Change Requests
            </Typography>
            <Alert severity="info">
              Online change requests are currently turned off for this community.
              {me.gate.adminPhone
                ? ` Contact management at ${fmtPhone(me.gate.adminPhone)} for updates.`
                : ' Contact management directly for updates.'}
            </Alert>
          </Stack>
        </Surface>
      )}

      <Surface level={1} pad={16}>
        <Stack gap={12}>
          <Inline gap={8} align="center" justify="space-between">
            <Typography variant="titleLarge" as="h2">
              Your Past Requests
            </Typography>
            <Button
              size="xs"
              variant="tonal"
              loading={loadingRequests}
              disabled={offline || loadingRequests}
              icon={ICON_SVG.refresh}
              onClick={onRefresh}
            >
              Refresh
            </Button>
          </Inline>
          {loadingRequests && !requests.length ? (
            <Stack gap={8}>
              <Skeleton variant="rounded" height={48} />
              <Skeleton variant="rounded" height={48} />
            </Stack>
          ) : !requests.length ? (
            <Typography variant="bodyMedium" tone="muted">
              You haven&apos;t submitted any change requests yet.
            </Typography>
          ) : (
            <Stack gap={10}>
              {requests.map((req, index) => (
                <Fragment key={req.id}>
                  {index > 0 && <Divider />}
                  <Inline gap={12} justify="space-between" align="flex-start" wrap>
                    <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                      <Typography variant="bodyMedium">
                        <strong>{REQUEST_KIND_LABELS[req.kind] || req.kind}</strong> ·{' '}
                        {fmtTime(req.createdAt)}
                      </Typography>
                      {req.note && (
                        <Typography variant="bodyMedium" tone="muted">
                          {req.note}
                        </Typography>
                      )}
                      {req.reviewNote && (
                        <Typography variant="bodySmall" tone="muted" style={{ display: 'block' }}>
                          Management: {req.reviewNote}
                        </Typography>
                      )}
                    </div>
                    <StatusChip size="sm" tone={requestStatusTone(req.status)} label={req.status} />
                  </Inline>
                </Fragment>
              ))}
            </Stack>
          )}
        </Stack>
      </Surface>
    </Stack>
  );
}
