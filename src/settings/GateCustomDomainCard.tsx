/**
 * @module web/ui/settings/GateCustomDomainCard
 *
 * Admin-only System Settings card for binding a custom HTTPS domain to a gate
 * with CNAME or A/AAAA DNS instructions, optional TXT ownership verification,
 * on-demand DNS verification, and safe removal with active-host warnings.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  Link,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import DeleteOutlinedIcon from '@mui/icons-material/DeleteOutlined';
import HourglassTopIcon from '@mui/icons-material/HourglassTop';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import type { GateDomainReply, GateDomainVerifyReply } from '../types.ts';
import { errorText, useIsAdmin, type GateApi } from '../api.ts';
import { useConfirm } from '../Confirm.tsx';
import { fmtTime } from '../format.ts';

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_RE = /^\d+(?:\.\d+)+$/;
const SAFE_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const RESERVED_TLDS = new Set(['local', 'internal', 'arpa', 'localhost']);

interface DomainValidation {
  valid: boolean;
  normalized: string;
  error: string;
}

function validateDomainInput(raw: string): DomainValidation {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, normalized: '', error: '' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || trimmed.includes('/') || trimmed.includes(':') || /\s/.test(trimmed)) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter a hostname only, without https://, ports, or paths (for example gate.yourcommunity.com).',
    };
  }
  const normalized = trimmed.toLowerCase().replace(/\.+$/, '');
  if (!normalized || normalized.length > 253) {
    return { valid: false, normalized, error: 'Domain name must be 253 characters or fewer.' };
  }
  if (IPV4_RE.test(normalized)) {
    return { valid: false, normalized, error: 'Enter a domain name, not an IP address.' };
  }
  const labels = normalized.split('.');
  if (labels.length < 2) {
    return {
      valid: false,
      normalized,
      error: 'Enter a full domain name with at least two labels (for example gate.yourcommunity.com).',
    };
  }
  for (const label of labels) {
    if (!LABEL_RE.test(label)) {
      return {
        valid: false,
        normalized,
        error: 'Domain labels may only contain letters, numbers, and hyphens (not at the start or end).',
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
  if (RESERVED_TLDS.has(tld)) {
    return { valid: false, normalized, error: `Domains ending in .${tld} cannot be used for public HTTPS.` };
  }
  return { valid: true, normalized, error: '' };
}

function isDomainReply(value: unknown): value is GateDomainReply {
  return Boolean(
    value
    && typeof value === 'object'
    && 'enabled' in value
    && 'domain' in value
    && 'expected' in value,
  );
}

function isBrowsingDomain(domain: string | null | undefined): boolean {
  if (!domain || typeof window === 'undefined') return false;
  return window.location.hostname.toLowerCase() === domain.toLowerCase();
}

interface DnsCopyRowProps {
  label: string;
  value: string;
  copyKey: string;
  copiedKey: string;
  onCopy: (key: string, value: string) => void;
}

function DnsCopyRow({ label, value, copyKey, copiedKey, onCopy }: DnsCopyRowProps) {
  const isCopied = copiedKey === copyKey;
  return (
    <Paper
      elevation={0}
      sx={{
        px: 1.25,
        py: 0.75,
        borderRadius: 1.5,
        bgcolor: 'var(--md-surface-lowest)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 1,
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontWeight: 600 }}>
          {label}
        </Typography>
        <Typography
          variant="body2"
          component="code"
          sx={{
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '0.8rem',
            wordBreak: 'break-all',
            display: 'block',
          }}
        >
          {value}
        </Typography>
      </Box>
      <Button
        size="small"
        variant="outlined"
        color={isCopied ? 'success' : 'primary'}
        startIcon={isCopied ? <CheckIcon fontSize="small" /> : <ContentCopyOutlinedIcon fontSize="small" />}
        aria-label={`Copy ${label}`}
        sx={{ flexShrink: 0, py: 0.25, px: 1.25, minWidth: 'auto' }}
        onClick={() => onCopy(copyKey, value)}
      >
        {isCopied ? 'Copied' : 'Copy'}
      </Button>
    </Paper>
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
 * Admin-only per-gate Custom Domain configuration and DNS verification card.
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
  const [domainInput, setDomainInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [feedback, setFeedback] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState('');
  const [copyError, setCopyError] = useState('');
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [dialog, confirm] = useConfirm();

  const savedDomain = domainReply?.domain?.domain ?? '';

  useEffect(() => () => { clearTimeout(copiedTimer.current); }, []);

  useEffect(() => {
    setDomainInput(savedDomain);
  }, [savedDomain]);

  useEffect(() => {
    setFeedback(null);
    setCopyError('');
    setCopiedKey('');
  }, [gapi]);

  if (!isAdmin) return null;

  const busy = saving || verifying || removing;
  const domain = domainReply?.domain ?? null;
  const expected = domainReply?.expected ?? null;
  const validation = validateDomainInput(domainInput);
  const isUnchanged = Boolean(savedDomain) && validation.normalized === savedDomain.toLowerCase();
  const replacingVerified = Boolean(
    domain?.status === 'verified' && validation.valid && validation.normalized !== domain.domain.toLowerCase(),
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

    const browsingCurrent = isBrowsingDomain(domain?.domain);
    if (domain?.status === 'verified' && validation.normalized !== domain.domain.toLowerCase()) {
      const confirmed = await confirm({
        title: `Replace verified custom domain "${domain.domain}"?`,
        action: 'Replace domain',
        color: 'red',
        body: (
          <Stack spacing={1.25}>
            <Typography variant="body2">
              Replacing <strong>{domain.domain}</strong> with <strong>{validation.normalized}</strong> will immediately
              stop serving the old domain. You will need to update and verify DNS for the new domain.
            </Typography>
            {browsingCurrent && (
              <Alert severity="warning">
                You are currently browsing on this domain. Replacing it will immediately disconnect this URL; sign back
                in on the primary server URL.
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
      const reply = await gapi<GateDomainReply>('PUT', '/domain', { domain: validation.normalized });
      if (isDomainReply(reply)) {
        onDomainUpdated(reply);
      } else if (!browsingCurrent) {
        await onReloadDomain();
      }
      if (browsingCurrent && domain?.status === 'verified') {
        setFeedback({
          severity: 'success',
          text: 'Custom domain updated. The previous domain is now disconnected — sign back in on the primary server URL to complete verification.',
        });
      } else {
        await Promise.allSettled([onReloadSso()]);
        setFeedback({
          severity: 'success',
          text: 'Domain saved. Configure the DNS records below, then click Verify DNS.',
        });
      }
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
      if (isDomainReply(reply)) {
        onDomainUpdated(reply);
      } else {
        await onReloadDomain();
      }
      if (reply.ok) {
        await Promise.allSettled([onReloadSso()]);
        const activeHost = reply.domain?.domain ?? domain.domain;
        setFeedback({
          severity: 'success',
          text: `DNS verified! https://${activeHost} is now active and HTTPS will be provisioned automatically.`,
        });
      } else {
        setFeedback({
          severity: 'error',
          text: reply.error || reply.domain?.lastError || 'DNS verification failed. Check your DNS records and try again.',
        });
      }
    } catch (err) {
      setFeedback({ severity: 'error', text: errorText(err) });
      void onReloadDomain().catch(() => {});
    } finally {
      setVerifying(false);
    }
  };

  const handleRemove = async () => {
    if (busy || !domain) return;
    const browsingCurrent = isBrowsingDomain(domain.domain);
    const confirmed = await confirm({
      title: `Remove custom domain "${domain.domain}"?`,
      action: 'Remove domain',
      color: 'red',
      body: browsingCurrent ? (
        <Stack spacing={1.25}>
          <Alert severity="warning">
            You are currently browsing on this domain. Removing it will immediately disconnect this URL; sign back in on
            the primary server URL.
          </Alert>
          <Typography variant="body2">
            Removing this domain stops serving requests on <strong>{domain.domain}</strong> immediately.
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
        text: browsingCurrent
          ? 'Custom domain removed. This URL is now disconnected — sign back in on the primary server URL.'
          : 'Custom domain removed.',
      });
      if (!browsingCurrent) {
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
  const canLinkVerifiedDomain = Boolean(domain?.status === 'verified' && SAFE_DOMAIN_RE.test(domain.domain));
  const recordTypeLabel = domain?.recordType === 'cname'
    ? 'CNAME'
    : domain?.recordType === 'a'
      ? 'A record'
      : null;

  return (
    <Card>
      {dialog}
      <CardContent>
        <Stack spacing={2}>
          <Stack
            direction="row"
            spacing={1.5}
            useFlexGap
            sx={{ alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}
          >
            <Box sx={{ flex: '1 1 18rem', minWidth: 0 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <LanguageOutlinedIcon fontSize="small" color="primary" />
                <Typography variant="h6" component="h2">Custom domain</Typography>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Serve this gate&apos;s sign-in screen, resident portal, and admin console on your own HTTPS hostname.
              </Typography>
            </Box>

            {domainReply?.enabled && (
              <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                {domain?.status === 'verified' ? (
                  <>
                    <Chip
                      size="small"
                      color="success"
                      icon={<CheckIcon fontSize="small" />}
                      label="Verified · HTTPS active"
                    />
                    {recordTypeLabel && (
                      <Chip size="small" variant="outlined" label={recordTypeLabel} />
                    )}
                  </>
                ) : domain?.status === 'pending' ? (
                  <Chip
                    size="small"
                    color="warning"
                    icon={<HourglassTopIcon fontSize="small" />}
                    label="Pending DNS verification"
                  />
                ) : (
                  <Chip size="small" label="Not configured" />
                )}
              </Stack>
            )}
          </Stack>

          {loading && !domainReply && (
            <Typography variant="body2" color="text.secondary">
              Loading custom domain settings…
            </Typography>
          )}

          {loadError && !domainReply && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={() => void onReloadDomain()}>
                  Retry
                </Button>
              }
            >
              {loadError}
            </Alert>
          )}

          {domainReply && !domainReply.enabled && (
            <Typography variant="body2" color="text.secondary">
              Custom domains are not enabled on this server. Ask your server operator to configure custom domain support
              if you want to bind a dedicated hostname to this gate.
            </Typography>
          )}

          {domainReply?.enabled && expected && (
            <>
              {loadError && <Alert severity="error">{loadError}</Alert>}

              {canLinkVerifiedDomain && domain && (
                <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Link
                    href={`https://${domain.domain}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    underline="hover"
                    variant="body2"
                    sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontWeight: 600 }}
                  >
                    {`https://${domain.domain}`}
                    <OpenInNewIcon sx={{ fontSize: 15 }} />
                  </Link>
                  {domain.verifiedAt && (
                    <Typography variant="caption" color="text.secondary">
                      Verified {fmtTime(domain.verifiedAt)}
                    </Typography>
                  )}
                </Stack>
              )}

              {!expected.requireTxt && (
                <Alert severity="warning" sx={{ py: 0.5 }}>
                  TXT ownership verification is currently disabled on this server (recommended only for single-operator
                  deployments).
                </Alert>
              )}

              <Box component="form" onSubmit={(event) => void handleSave(event)}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ alignItems: { sm: 'flex-start' } }}>
                  <TextField
                    label="Custom domain"
                    placeholder="gate.yourcommunity.com"
                    value={domainInput}
                    disabled={busy}
                    error={Boolean(validation.error)}
                    helperText={
                      validation.error
                      || (domain?.lastCheckedAt ? `Last DNS check: ${fmtTime(domain.lastCheckedAt)}` : 'Use a subdomain like gate.yourcommunity.com or an apex domain.')
                    }
                    onChange={(event) => setDomainInput(event.target.value)}
                    fullWidth
                    sx={{ flex: 1 }}
                    slotProps={{ htmlInput: { maxLength: 253, autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false } }}
                  />
                  <Button
                    type="submit"
                    variant={domain?.status === 'pending' && isUnchanged ? 'outlined' : 'contained'}
                    loading={saving}
                    disabled={verifying || removing || !validation.valid || isUnchanged}
                    sx={{ flexShrink: 0, minHeight: { sm: 40 } }}
                  >
                    Save domain
                  </Button>
                </Stack>
              </Box>

              {replacingVerified && domain && (
                <Alert severity="warning" sx={{ py: 0.5 }}>
                  Saving a new domain will replace <strong>{domain.domain}</strong> and stop serving the old host
                  immediately.
                </Alert>
              )}

              {domain && (
                <Paper elevation={0} sx={{ p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
                  <Stack spacing={1.75}>
                    <Box>
                      <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                        DNS setup instructions
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Add the DNS record(s) below at your DNS provider, then click Verify DNS.
                      </Typography>
                    </Box>

                    <Stack spacing={1.5}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        Routing (choose one)
                      </Typography>

                      {expected.cnameTarget && (
                        <Stack spacing={0.75}>
                          <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                            <Chip size="small" color="primary" label="CNAME" />
                            <Typography variant="body2" sx={{ fontWeight: 500 }}>
                              Option 1 — CNAME record
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              (recommended for subdomains like gate.example.com)
                            </Typography>
                          </Stack>
                          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <DnsCopyRow
                                label="Host / Name"
                                value={domain.domain}
                                copyKey="cname-host"
                                copiedKey={copiedKey}
                                onCopy={(k, v) => void handleCopy(k, v)}
                              />
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <DnsCopyRow
                                label="Target"
                                value={expected.cnameTarget}
                                copyKey="cname-target"
                                copiedKey={copiedKey}
                                onCopy={(k, v) => void handleCopy(k, v)}
                              />
                            </Box>
                          </Stack>
                        </Stack>
                      )}

                      {expected.aTargets.length > 0 && (
                        <Stack spacing={0.75}>
                          <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                            <Chip size="small" label="A / AAAA" />
                            <Typography variant="body2" sx={{ fontWeight: 500 }}>
                              Option 2 — A / AAAA record
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              (for apex domains or DNS providers without CNAME flattening)
                            </Typography>
                          </Stack>
                          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <DnsCopyRow
                                label="Host / Name"
                                value={domain.domain}
                                copyKey="a-host"
                                copiedKey={copiedKey}
                                onCopy={(k, v) => void handleCopy(k, v)}
                              />
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <DnsCopyRow
                                label={expected.aTargets.length > 1 ? 'Values' : 'Value'}
                                value={expected.aTargets.join(', ')}
                                copyKey="a-values"
                                copiedKey={copiedKey}
                                onCopy={(k, v) => void handleCopy(k, v)}
                              />
                            </Box>
                          </Stack>
                        </Stack>
                      )}
                    </Stack>

                    {expected.requireTxt && expected.txtName && expected.txtValue && (
                      <>
                        <Divider />
                        <Stack spacing={0.75}>
                          <Stack direction="row" spacing={0.75} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                            <Chip size="small" color="primary" label="TXT" />
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                              Ownership verification (TXT record)
                            </Typography>
                          </Stack>
                          <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <DnsCopyRow
                                label="Host / Name"
                                value={expected.txtName}
                                copyKey="txt-host"
                                copiedKey={copiedKey}
                                onCopy={(k, v) => void handleCopy(k, v)}
                              />
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <DnsCopyRow
                                label="Value"
                                value={expected.txtValue}
                                copyKey="txt-value"
                                copiedKey={copiedKey}
                                onCopy={(k, v) => void handleCopy(k, v)}
                              />
                            </Box>
                          </Stack>
                        </Stack>
                      </>
                    )}

                    <Typography variant="caption" color="text.secondary">
                      If using Cloudflare, set the record to DNS only (grey cloud) so automatic HTTPS can be provisioned.
                    </Typography>

                    {copyError && <Typography variant="caption" color="error">{copyError}</Typography>}
                  </Stack>
                </Paper>
              )}

              {domain && (
                <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Button
                    variant={domain.status === 'pending' && isUnchanged ? 'contained' : 'outlined'}
                    loading={verifying}
                    disabled={saving || removing}
                    onClick={() => void handleVerify()}
                  >
                    Verify DNS
                  </Button>
                  <Button
                    variant="outlined"
                    color="error"
                    startIcon={<DeleteOutlinedIcon />}
                    loading={removing}
                    disabled={saving || verifying}
                    onClick={() => void handleRemove()}
                  >
                    Remove domain
                  </Button>
                </Stack>
              )}

              <Typography variant="caption" color="text.secondary">
                Passkeys are bound to each domain — register a passkey on your custom domain after switching.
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
      </CardContent>
    </Card>
  );
}
