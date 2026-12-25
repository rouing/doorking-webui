import { useRef, useState, type CSSProperties } from 'react';
import { Button, Menu, MenuItem } from 'material/react';
import type { GateInfo } from '../types.ts';
import { api, errorText, normalizeGateInfo } from '../api.ts';
import { useBackLayer } from '../back.ts';
import { GateBrandHeader } from '../components/GateBrandHeader.tsx';
import { roleLabel } from '../format.ts';
import { gateLabel } from '../Gates.tsx';
import { ICON_SVG } from '../ui/index.ts';

const ALL_GATES_VALUE = '__dk_all_gates__';
const BLANK_ICON_SVG = '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true"></svg>';

interface GateSwitcherProps {
  gate: GateInfo; // the open gate
  onSwitch: (to: GateInfo) => void;
  onAllGates: () => void;
}

/**
 * The gate's name in the sidebar (and the phone's menu): opens a list of the user's gates to switch to, and All gates.
 *
 * @param props - Component props.
 * @param props.gate - Currently open gate summary (`GateInfo`).
 * @param props.onSwitch - On switch.
 * @param props.onAllGates - On all gates.
 * @returns Rendered React element.
 */
export function GateSwitcher({ gate, onSwitch, onAllGates }: GateSwitcherProps) {
  const [triggerEl, setTriggerEl] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [gates, setGates] = useState<GateInfo[] | null>(null);
  const [error, setError] = useState('');
  const reqId = useRef(0);
  const close = () => setOpen(false);
  useBackLayer(open, close);

  const loadGates = () => {
    const id = ++reqId.current;
    api<{ gates: GateInfo[] }>('GET', '/api/gates').then(
      (reply) => {
        if (reqId.current === id) {
          setGates(reply.gates.map(normalizeGateInfo));
          setError('');
        }
      },
      (err) => {
        if (reqId.current === id) setError(errorText(err));
      },
    );
  };

  const handleOpen = () => {
    setOpen(true);
    loadGates();
  };

  const handleSelect = (event: CustomEvent<{ value: string }>) => {
    const selected = event.detail.value;
    close();
    if (selected === ALL_GATES_VALUE) {
      onAllGates();
      return;
    }
    const target = gates?.find((other) => other.phoneNumber === selected);
    if (!target || target.phoneNumber === gate.phoneNumber) return;
    onSwitch(target);
  };

  return (
    <>
      <Button
        ref={setTriggerEl}
        type="button"
        variant="text"
        size="s"
        className="dk-btn-full dk-btn-between"
        icon={ICON_SVG.keyboardArrowDown}
        iconPosition="end"
        aria-label={`${gateLabel(gate)}: switch gate`}
        aria-haspopup="menu"
        aria-expanded={open ? 'true' : undefined}
        style={
          {
            '--mtrl-button-text-color': 'var(--mtrl-sys-color-on-surface)',
            textAlign: 'left',
            minHeight: 40,
          } as CSSProperties
        }
      >
        <GateBrandHeader
          siteName={gateLabel(gate)}
          logoUrl={gate.logoUrl}
          logoDarkUrl={gate.logoDarkUrl}
          bannerUrl={gate.bannerUrl}
          bannerDarkUrl={gate.bannerDarkUrl}
          logoMode={gate.logoMode}
          surface="compact"
          maxHeight={gate.logoMode === 'replace_name' ? 32 : 28}
          maxWidth={gate.logoMode === 'replace_name' ? 160 : 68}
          titleVariant="titleSmall"
          titleAs="span"
          titleStyle={{ fontWeight: 700, overflowWrap: 'anywhere', textAlign: 'left' }}
          style={{ flex: 1 }}
        />
      </Button>
      {triggerEl && (
        <Menu
          anchor={triggerEl}
          open={open}
          position="bottom-start"
          aria-label="Your Gates"
          onOpen={handleOpen}
          onClose={close}
          onSelect={handleSelect}
        >
          <MenuItem sectionLabel label="Your Gates" />
          {!gates && !error && <MenuItem disabled label="Loading…" />}
          {error && <MenuItem disabled label={error} />}
          {gates?.map((other) => (
            <MenuItem
              key={other.phoneNumber}
              value={other.phoneNumber}
              label={gateLabel(other)}
              supportingText={other.role !== 'admin' ? roleLabel(other.role) : undefined}
              icon={other.phoneNumber === gate.phoneNumber ? ICON_SVG.check : BLANK_ICON_SVG}
            />
          ))}
          <MenuItem divider />
          <MenuItem value={ALL_GATES_VALUE} label="Switch Gate" />
        </Menu>
      )}
    </>
  );
}
