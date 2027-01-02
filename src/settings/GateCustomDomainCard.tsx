/**
 * @module web/ui/settings/GateCustomDomainCard
 *
 * Admin-only System Settings section for binding a custom HTTPS domain to a gate
 * with CNAME or A/AAAA DNS instructions, optional TXT ownership verification,
 * on-demand DNS verification, and safe removal with active-host warnings.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Divider, TextField } from 'material/react';
import type { GateDomainRecord, GateDomainReply, GateDomainVerifyReply } from '../types.ts';
import { errorText, useIsAdmin, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';
import { isDottedHostname, isHostLabel } from '../lib/shared.ts';
import { usePhone } from '../phone.ts';
import {
  Alert,
  ICON_SVG,
  Icon,
  Inline,
  Link,
  Stack,
  StatusChip,
  Surface,
  Typography,
  usePageDisabled,
} from '../ui/index.ts';
import { DormantValuesNote } from './DormantValuesNote.tsx';

/** Formats the preserved hostname notice shown when custom domains are disabled on the server. */
export function formatDormantDomainMessage(
  domain: Pick<GateDomainRecord, 'domain' | 'status'>,
): string {
  const statusText =
    domain.status === 'verified'
      ? 'verified, HTTPS inactive while custom domains are disabled on this server'
      : 'pending DNS verification';
  return `Stored custom domain ${domain.domain} (${statusText}) is preserved while custom domains are disabled on this server.`;
}

function isNumericDottedHost(value: string): boolean {
  const parts = value.split('.');
  return parts.length >= 2 && parts.every((part) => part.length > 0 && /^\d+$/.test(part));
}
const RESERVED_TLDS = new Set(['local', 'internal', 'arpa', 'localhost']);

interface DomainValidation {
  valid: boolean;
  normalized: string;
  error: string;
}

function validateDomainInput(raw: string): DomainValidation {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, normalized: '', error: '' };
  if (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ||
    trimmed.includes('/') ||
    trimmed.includes(':') ||
    /\s/.test(trimmed)
  ) {
    return {
      valid: false,
      normalized: '',
      error:
        'Enter a hostname only, without https://, ports, or paths (for example gate.yourcommunity.com).',
    };
  }
  const normalized = trimmed.toLowerCase().replace(/\.+$/, '');
  if (!normalized || normalized.length > 253) {
    return { valid: false, normalized, error: 'Domain name must be 253 characters or fewer.' };
  }
  if (isNumericDottedHost(normalized)) {
    return { valid: false, normalized, error: 'Enter a domain name, not an IP address.' };
  }
  const labels = normalized.split('.');
  if (labels.length < 2) {
    return {
      valid: false,
      normalized,
      error:
        'Enter a full domain name with at least two labels (for example gate.yourcommunity.com).',
    };
  }
  for (const label of labels) {
    if (!isHostLabel(label)) {
      return {
        valid: false,
        normalized,
        error:
          'Domain labels may only contain letters, numbers, and hyphens (not at the start or end).',
      };
    }
    if (label.startsWith('xn--')) {
      return {
        valid: false,
        normalized,
        error: 'Punycode (xn--) internationalized domain names are not supported.',
      };
    }
  }
  const tld = labels[labels.length - 1];
  if (tld && RESERVED_TLDS.has(tld)) {
    return {
      valid: false,
      normalized,
      error: `Domains ending in .${tld} cannot be used for public HTTPS.`,
    };
  }
  return { valid: true, normalized, error: '' };
}

function isDomainReply(value: unknown): value is GateDomainReply {
  return Boolean(
    value &&
    typeof value === 'object' &&
    'enabled' in value &&
    'domain' in value &&
    'expected' in value,
  );
}

interface DnsCopyRowProps {
  label: string;
  value: string;
  copyKey: string;
  copiedKey: string;
  disabled: boolean;
  onCopy: (key: string, value: string) => void;
}

function DnsCopyRow({ label, value, copyKey, copiedKey, disabled, onCopy }: DnsCopyRowProps) {
  const isCopied = copiedKey === copyKey;
  return (
    <Surface level={2} radius="md" pad="6px 10px">
      <Inline gap={8} align="center" justify="space-between">
        <div style={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="labelSmall"
            tone="muted"
            style={{ display: 'block', fontWeight: 600 }}
          >
            {label}
          </Typography>
          <code
            style={{
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              fontSize: '0.8rem',
              wordBreak: 'break-all',
              display: 'block',
            }}
          >
            {value}
          </code>
        </div>
        <Button
          size="s"
          variant="tonal"
          className={isCopied ? 'dk-tone-success' : undefined}
          disabled={disabled}
          aria-label={`Copy ${label}`}
          style={{ flexShrink: 0 }}
          onClick={() => onCopy(copyKey, value)}
        >
          <Inline gap={6} align="center" as="span">
            <Icon name={isCopied ? 'check' : 'contentCopyOutlined'} size={16} />
            <span>{isCopied ? 'Copied' : 'Copy'}</span>
          </Inline>
        </Button>
      </Inline>
    </Surface>
  );
}

export interface GateCustomDomainCardProps {
  gapi: GateApi;
  domainReply: GateDomainReply | null;
  loading: boolean;
  loadError: string;
  onReloadDomain: () => Promise<void>;
  onDomainUpdated: (next: GateDomainReply) => void;
  onReloadSso: () => Promise<void>;
}

/**
 * Admin-only per-gate Custom Domain configuration and DNS verification section (flat inside System Settings accordion).
 */
export function GateCustomDomainCard({
  gapi,
  domainReply,
  loading,
  loadError,
  onReloadDomain,
  onDomainUpdated,
  onReloadSso,
}: GateCustomDomainCardProps) {
  const isAdmin = useIsAdmin();
  const isPhone = usePhone();
  const pageDisabled = usePageDisabled();
  const [domainInput, setDomainInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(
    null,
  );
  const [copiedKey, setCopiedKey] = useState('');
  const [copyError, setCopyError] = useState('');
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [dialog, confirm] = useConfirm();

  const savedDomain = domainReply?.domain?.domain ?? '';

  useEffect(
    () => () => {
      clearTimeout(copiedTimer.current);
    },
    [],
  );

  useEffect(() => {
    setDomainInput(savedDomain);
  }, [savedDomain]);

  useEffect(() => {
    setFeedback(null);
    setCopyError('');
    setCopiedKey('');
  }, [gapi]);

  if (!isAdmin) return null;

  const busy = saving || verifying || removing || pageDisabled;
  const domain = domainReply?.domain ?? null;
  const expected = domainReply?.expected ?? null;
  const validation = validateDomainInput(domainInput);
  const isUnchanged = Boolean(savedDomain) && validation.normalized === savedDomain.toLowerCase();
  const replacingVerified = Boolean(
    domain?.status === 'verified' &&
    validation.valid &&
    validation.normalized !== domain.domain.toLowerCase(),
  );
  const browsingDomain = Boolean(
    domain?.domain &&
    typeof window !== 'undefined' &&
    window.location.hostname.toLowerCase() === domain.domain.toLowerCase(),
  );

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyError('');
      setCopiedKey(key);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      setCopyError('Copy failed — select and copy the DNS value manually.');
    }
  };

  const handleSave = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy || !validation.valid || isUnchanged) return;

    if (domain?.status === 'verified' && validation.normalized !== domain.domain.toLowerCase()) {
      const confirmed = await confirm({
        title: `Replace verified custom domain "${domain.domain}"?`,
        action: 'Replace domain',
        color: 'red',
        body: (
          <Stack gap={10}>
            <Typography variant="bodyMedium">
              Replacing <strong>{domain.domain}</strong> with{' '}
              <strong>{validation.normalized}</strong> will immediately stop serving the old domain.
              You will need to update and verify DNS for the new domain.
            </Typography>
            {browsingDomain && (
              <Alert severity="warning">
                You are currently browsing on this domain. Replacing it will immediately disconnect
                this URL; sign back in on the primary server URL.
              </Alert>
            )}
          </Stack>
        ),
      });
      if (!confirmed) return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const reply = await gapi<GateDomainReply>('PUT', '/domain', {
        domain: validation.normalized,
      });
      if (isDomainReply(reply)) {
        onDomainUpdated(reply);
      }
      if (!isDomainReply(reply) && !browsingDomain) {
        await onReloadDomain();
      }
      if (browsingDomain && domain?.status === 'verified') {
        setFeedback({
          severity: 'success',
          text: 'Custom domain updated. The previous domain is now disconnected — sign back in on the primary server URL to complete verification.',
        });
        return;
      }
      await Promise.allSettled([onReloadSso()]);
      setFeedback({
        severity: 'success',
        text: 'Domain saved. Configure the DNS records below, then click Verify DNS.',
      });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleVerify = async () => {
    if (busy || !domain) return;
    setVerifying(true);
    setFeedback(null);
    try {
      const reply = await gapi<GateDomainVerifyReply>('POST', '/domain/verify', {});
      if (isDomainReply(reply)) onDomainUpdated(reply);
      if (!isDomainReply(reply)) await onReloadDomain();
      if (reply.ok) {
        await Promise.allSettled([onReloadSso()]);
        const activeHost = reply.domain?.domain ?? domain.domain;
        setFeedback({
          severity: 'success',
          text: `DNS verified! https://${activeHost} is now active and HTTPS will be provisioned automatically.`,
        });
        return;
      }
      setFeedback({
        severity: 'error',
        text:
          reply.error ||
          reply.domain?.lastError ||
          'DNS verification failed. Check your DNS records and try again.',
      });
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
      void onReloadDomain().catch(() => {});
    } finally {
      setVerifying(false);
    }
  };

  const handleRemove = async () => {
    if (busy || !domain) return;
    const confirmed = await confirm({
      title: `Remove custom domain "${domain.domain}"?`,
      action: 'Remove domain',
      color: 'red',
      body: browsingDomain ? (
        <Stack gap={10}>
          <Alert severity="warning">
            You are currently browsing on this domain. Removing it will immediately disconnect this
            URL; sign back in on the primary server URL.
          </Alert>
          <Typography variant="bodyMedium">
            Removing this domain stops serving requests on <strong>{domain.domain}</strong>{' '}
            immediately.
          </Typography>
        </Stack>
      ) : (
        `This immediately disconnects https://${domain.domain} from this gate and stops serving requests on that hostname. Your gate remains accessible on the primary server URL.`
      ),
    });
    if (!confirmed) return;

    setRemoving(true);
    setFeedback(null);
    try {
      await gapi('DELETE', '/domain');
      setDomainInput('');
      if (domainReply) {
        onDomainUpdated({
          ...domainReply,
          domain: null,
          expected: {
            ...domainReply.expected,
            txtName: null,
            txtValue: null,
          },
        });
      }
      setFeedback({
        severity: 'success',
        text: browsingDomain
          ? 'Custom domain removed. This URL is now disconnected — sign back in on the primary server URL.'
          : 'Custom domain removed.',
      });
      if (!browsingDomain) {
        await Promise.allSettled([onReloadDomain(), onReloadSso()]);
      }
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
    } finally {
      setRemoving(false);
    }
  };

  const showStoredLastError = Boolean(
    domain?.lastError && (!feedback || feedback.severity !== 'error'),
  );
  const canLinkVerifiedDomain = Boolean(
    domain?.status === 'verified' && domain.domain && isDottedHostname(domain.domain),
  );
  const recordTypeLabel =
    domain?.recordType === 'cname' ? 'CNAME' : domain?.recordType === 'a' ? 'A record' : null;

  return (
    <Stack gap={16}>
      {dialog}
      <Inline gap={12} align="flex-start" justify="space-between" wrap>
        <div style={{ flex: '1 1 18rem', minWidth: 0 }}>
          <Inline gap={8} align="center">
            <Icon
              name="languageOutlined"
              size={20}
              style={{ color: 'var(--mtrl-sys-color-primary)' }}
            />
            <Typography variant="titleSmall" as="h3" style={{ fontWeight: 600 }}>
              Custom domain
            </Typography>
          </Inline>
          <Typography variant="bodyMedium" tone="muted" style={{ marginTop: 4 }}>
            Serve this gate&apos;s sign-in screen, resident portal, and admin console on your own
            HTTPS hostname.
          </Typography>
        </div>

        {domainReply?.enabled && (
          <Inline gap={6} align="center" wrap>
            {domain?.status === 'verified' ? (
              <>
                <StatusChip size="sm" tone="success" icon="check" label="Verified · HTTPS active" />
                {recordTypeLabel && <StatusChip size="sm" label={recordTypeLabel} />}
              </>
            ) : domain?.status === 'pending' ? (
              <StatusChip
                size="sm"
                tone="warning"
                icon="hourglassTop"
                label="Pending DNS verification"
              />
            ) : (
              <StatusChip size="sm" label="Not configured" />
            )}
          </Inline>
        )}
      </Inline>

      {loading && !domainReply && (
        <Typography variant="bodyMedium" tone="muted">
          Loading custom domain settings…
        </Typography>
      )}

      {loadError && !domainReply && (
        <Alert
          severity="error"
          action={
            <Button
              size="s"
              variant="text"
              onClick={() => {
                void onReloadDomain();
              }}
            >
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {domainReply && !domainReply.enabled && (
        <Stack gap={10}>
          <Typography variant="bodyMedium" tone="muted">
            Custom domains are not enabled on this server. Ask your server operator to configure
            custom domain support if you want to bind a dedicated hostname to this gate.
          </Typography>
          {domainReply.domain && (
            <DormantValuesNote message={formatDormantDomainMessage(domainReply.domain)} />
          )}
        </Stack>
      )}

      {domainReply?.enabled && expected && (
        <>
          {loadError && <Alert severity="error">{loadError}</Alert>}

          {canLinkVerifiedDomain && domain && (
            <Inline gap={12} align="center" wrap>
              <Link
                href={`https://${domain.domain}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}
              >
                {`https://${domain.domain}`}
                <Icon name="openInNew" size={15} />
              </Link>
              {domain.verifiedAt && (
                <Typography as="span" variant="labelSmall" tone="muted">
                  Verified {fmtTime(domain.verifiedAt)}
                </Typography>
              )}
            </Inline>
          )}

          {!expected.requireTxt && (
            <Alert severity="warning">
              TXT ownership verification is currently disabled on this server (recommended only for
              single-operator deployments).
            </Alert>
          )}

          <form
            onSubmit={(event) => {
              void handleSave(event);
            }}
          >
            <Inline gap={10} align={isPhone ? 'stretch' : 'flex-start'} wrap={isPhone}>
              <TextField
                variant="filled"
                density={isPhone ? 'default' : 'compact'}
                label="Custom domain"
                placeholder="gate.yourcommunity.com"
                value={domainInput}
                disabled={busy}
                error={Boolean(validation.error)}
                supportingText={
                  validation.error ||
                  (domain?.lastCheckedAt
                    ? `Last DNS check: ${fmtTime(domain.lastCheckedAt)}`
                    : 'Use a subdomain like gate.yourcommunity.com or an apex domain.')
                }
                onInput={(event) => setDomainInput(event.detail.value)}
                maxlength={253}
                style={{ flex: 1, width: '100%' }}
              />
              <Button
                type="submit"
                variant={domain?.status === 'pending' && isUnchanged ? 'tonal' : 'filled'}
                loading={saving}
                disabled={pageDisabled || verifying || removing || !validation.valid || isUnchanged}
                style={{ flexShrink: 0 }}
              >
                Save domain
              </Button>
            </Inline>
          </form>

          {replacingVerified && domain && (
            <Alert severity="warning">
              Saving a new domain will replace <strong>{domain.domain}</strong> and stop serving the
              old host immediately.
            </Alert>
          )}

          {domain && (
            <>
              <Divider />
              <Stack gap={14}>
                <div>
                  <Typography variant="titleSmall" style={{ fontWeight: 600 }}>
                    DNS setup instructions
                  </Typography>
                  <Typography variant="labelSmall" tone="muted">
                    Add the DNS record(s) below at your DNS provider, then click Verify DNS.
                  </Typography>
                </div>

                <Stack gap={12}>
                  <Typography variant="bodyMedium" style={{ fontWeight: 600 }}>
                    Routing (choose one)
                  </Typography>

                  {expected.cnameTarget && (
                    <Stack gap={6}>
                      <Inline gap={6} align="center" wrap>
                        <StatusChip size="sm" tone="primary" label="CNAME" />
                        <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                          Option 1 — CNAME record
                        </Typography>
                        <Typography as="span" variant="labelSmall" tone="muted">
                          (recommended for subdomains like gate.example.com)
                        </Typography>
                      </Inline>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                          gap: 8,
                        }}
                      >
                        <DnsCopyRow
                          label="Host / Name"
                          value={domain.domain}
                          copyKey="cname-host"
                          copiedKey={copiedKey}
                          disabled={pageDisabled}
                          onCopy={(k, v) => {
                            void handleCopy(k, v);
                          }}
                        />
                        <DnsCopyRow
                          label="Target"
                          value={expected.cnameTarget}
                          copyKey="cname-target"
                          copiedKey={copiedKey}
                          disabled={pageDisabled}
                          onCopy={(k, v) => {
                            void handleCopy(k, v);
                          }}
                        />
                      </div>
                    </Stack>
                  )}

                  {expected.aTargets.length > 0 && (
                    <Stack gap={6}>
                      <Inline gap={6} align="center" wrap>
                        <StatusChip size="sm" label="A / AAAA" />
                        <Typography as="span" variant="bodyMedium" style={{ fontWeight: 500 }}>
                          Option 2 — A / AAAA record
                        </Typography>
                        <Typography as="span" variant="labelSmall" tone="muted">
                          (for apex domains or DNS providers without CNAME flattening)
                        </Typography>
                      </Inline>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                          gap: 8,
                        }}
                      >
                        <DnsCopyRow
                          label="Host / Name"
                          value={domain.domain}
                          copyKey="a-host"
                          copiedKey={copiedKey}
                          disabled={pageDisabled}
                          onCopy={(k, v) => {
                            void handleCopy(k, v);
                          }}
                        />
                        <DnsCopyRow
                          label={expected.aTargets.length > 1 ? 'Values' : 'Value'}
                          value={expected.aTargets.join(', ')}
                          copyKey="a-values"
                          copiedKey={copiedKey}
                          disabled={pageDisabled}
                          onCopy={(k, v) => {
                            void handleCopy(k, v);
                          }}
                        />
                      </div>
                    </Stack>
                  )}
                </Stack>

                {expected.requireTxt && expected.txtName && expected.txtValue && (
                  <>
                    <Divider />
                    <Stack gap={6}>
                      <Inline gap={6} align="center" wrap>
                        <StatusChip size="sm" tone="primary" label="TXT" />
                        <Typography as="span" variant="bodyMedium" style={{ fontWeight: 600 }}>
                          Ownership verification (TXT record)
                        </Typography>
                      </Inline>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))',
                          gap: 8,
                        }}
                      >
                        <DnsCopyRow
                          label="Host / Name"
                          value={expected.txtName}
                          copyKey="txt-host"
                          copiedKey={copiedKey}
                          disabled={pageDisabled}
                          onCopy={(k, v) => {
                            void handleCopy(k, v);
                          }}
                        />
                        <DnsCopyRow
                          label="Value"
                          value={expected.txtValue}
                          copyKey="txt-value"
                          copiedKey={copiedKey}
                          disabled={pageDisabled}
                          onCopy={(k, v) => {
                            void handleCopy(k, v);
                          }}
                        />
                      </div>
                    </Stack>
                  </>
                )}

                <Typography variant="labelSmall" tone="muted">
                  If using Cloudflare, set the record to DNS only (grey cloud) so automatic HTTPS
                  can be provisioned.
                </Typography>

                {copyError && (
                  <Typography variant="labelSmall" tone="error">
                    {copyError}
                  </Typography>
                )}
              </Stack>
            </>
          )}

          {domain && (
            <Inline gap={10} align="center" wrap>
              <Button
                variant={domain.status === 'pending' && isUnchanged ? 'filled' : 'tonal'}
                loading={verifying}
                disabled={pageDisabled || saving || removing}
                onClick={() => {
                  void handleVerify();
                }}
              >
                Verify DNS
              </Button>
              <Button
                variant="tonal"
                className="dk-tone-error"
                icon={ICON_SVG.deleteOutlined}
                loading={removing}
                disabled={pageDisabled || saving || verifying}
                onClick={() => {
                  void handleRemove();
                }}
              >
                Remove domain
              </Button>
            </Inline>
          )}

          <Typography variant="labelSmall" tone="muted">
            Passkeys are bound to each domain — register a passkey on your custom domain after
            switching.
          </Typography>

          {showStoredLastError && domain?.lastError && (
            <Alert severity={domain.status === 'verified' ? 'warning' : 'error'}>
              Last DNS check failed: {domain.lastError}
            </Alert>
          )}

          {feedback && (
            <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
              {feedback.text}
            </Alert>
          )}
        </>
      )}
    </Stack>
  );
}
