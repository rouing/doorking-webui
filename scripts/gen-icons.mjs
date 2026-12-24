#!/usr/bin/env node
/**
 * Deterministic Material Symbols SVG generator for `web-ui/src/ui/icons.tsx`.
 *
 * Reads glyphs from `@iconify-json/material-symbols/icons.json` (devDependency only),
 * resolves Iconify `aliases` -> `parent` chains recursively, and emits:
 * - `ICON_PATHS` (parsed `<path d="..." />` tuples)
 * - `ICON_SVG` (raw `<svg ...>` markup strings for `material/react` and `setIcons`)
 * - `<Icon />` React component (renders `<path>` tuples without `dangerouslySetInnerHTML`)
 * - `registerMaterialIcons()` helper wiring `material/core/icons` `setIcons(...)`
 *
 * Usage:
 *   node scripts/gen-icons.mjs          # write src/ui/icons.tsx
 *   node scripts/gen-icons.mjs --check  # exit non-zero if src/ui/icons.tsx is out of date
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICONSET_PATH = resolve(ROOT, 'node_modules/@iconify-json/material-symbols/icons.json');
const OUTPUT_PATH = resolve(ROOT, 'src/ui/icons.tsx');

/**
 * Fixed manifest of all 83 unique icons used across web-ui, plus `menu`/`menuOpen`
 * for `material/core/icons` `setIcons(...)` and `infoOutline`/`errorOutline` for `Alert`.
 */
const ICON_MANIFEST = {
  // Core Navigation & Chrome (20)
  arrowBack: 'arrow-back-rounded',
  chevronRight: 'chevron-right-rounded',
  close: 'close-rounded',
  expandLess: 'expand-less-rounded',
  expandMore: 'expand-more-rounded',
  keyboardArrowDown: 'keyboard-arrow-down-rounded',
  moreHoriz: 'more-horiz-rounded',
  search: 'search-rounded',
  fence: 'fence-rounded',
  fenceOutlined: 'fence-outline-rounded',
  people: 'group-rounded',
  peopleOutlined: 'group-outline-rounded',
  work: 'work-rounded',
  workOutlined: 'work-outline-rounded',
  listAlt: 'list-alt-rounded',
  listAltOutlined: 'list-alt-outline-rounded',
  history: 'history-rounded',
  historyOutlined: 'history-rounded',
  person: 'person-rounded',
  personOutlined: 'person-outline-rounded',

  // Portal & Gate Actions (16)
  doorFront: 'door-front-rounded',
  meetingRoomOutlined: 'meeting-room-outline-rounded',
  lockOpen: 'lock-open-rounded',
  lockOpenOutlined: 'lock-open-outline-rounded',
  lockOutlined: 'lock-outline-rounded',
  key: 'key-rounded',
  keyOutlined: 'key-outline-rounded',
  creditCard: 'credit-card-rounded',
  creditCardOutlined: 'credit-card-outline-rounded',
  sensors: 'sensors-rounded',
  sensorsOutlined: 'sensors-rounded',
  schedule: 'schedule-rounded',
  scheduleOutlined: 'schedule-outline-rounded',
  editNote: 'edit-note-rounded',
  flag: 'flag-rounded',
  swapHorizOutlined: 'swap-horiz-rounded',

  // CRUD, Forms & Selection (16)
  add: 'add-rounded',
  addBoxOutlined: 'add-box-outline-rounded',
  check: 'check-rounded',
  checkCircle: 'check-circle-rounded',
  radioButtonUnchecked: 'radio-button-unchecked-rounded',
  contentCopy: 'content-copy-rounded',
  contentCopyOutlined: 'content-copy-outline-rounded',
  deleteOutlined: 'delete-outline-rounded',
  editOutlined: 'edit-outline-rounded',
  refresh: 'refresh-rounded',
  restartAlt: 'restart-alt-rounded',
  restoreOutlined: 'settings-backup-restore-rounded',
  remove: 'remove-rounded',
  openInFull: 'open-in-full-rounded',
  visibility: 'visibility-rounded',
  visibilityOff: 'visibility-off-rounded',

  // Media, Camera & Files (9)
  videocam: 'videocam-rounded',
  videocamOutlined: 'videocam-outline-rounded',
  photoCamera: 'photo-camera-rounded',
  stop: 'stop-rounded',
  downloadOutlined: 'download-rounded',
  uploadOutlined: 'upload-rounded',
  uploadFileOutlined: 'upload-file-outline-rounded',
  pictureAsPdfOutlined: 'picture-as-pdf-outline-rounded',
  print: 'print-rounded',

  // Settings, Hardware, Auth & Platform (22)
  accountCircleOutlined: 'account-circle-outline-rounded',
  analyticsOutlined: 'analytics-outline-rounded',
  brightness6Outlined: 'brightness-6-outline-rounded',
  cloudOff: 'cloud-off-rounded',
  desktopWindowsOutlined: 'desktop-windows-outline-rounded',
  emailOutlined: 'mail-outline-rounded',
  helpOutlineOutlined: 'help-outline-rounded',
  hourglassTop: 'hourglass-top-rounded',
  iosShareOutlined: 'ios-share-rounded',
  languageOutlined: 'language-rounded',
  logout: 'logout-rounded',
  logoutOutlined: 'logout-rounded',
  notificationsActiveOutlined: 'notifications-active-outline-rounded',
  openInNew: 'open-in-new-rounded',
  phoneAndroidOutlined: 'phone-android-outline-rounded',
  sendOutlined: 'send-outline-rounded',
  settingsOutlined: 'settings-outline-rounded',
  shopOutlined: 'shop-outline-rounded',
  systemUpdateAlt: 'system-update-alt-rounded',
  tuneOutlined: 'tune-rounded',
  usb: 'usb-rounded',
  warningAmberOutlined: 'warning-outline-rounded',

  // Material core icon overrides & Alert primitives
  menu: 'menu-rounded',
  menuOpen: 'menu-open-rounded',
  infoOutline: 'info-outline-rounded',
  errorOutline: 'error-outline-rounded',
};

const UNSUPPORTED_ICON_KEYS = ['width', 'height', 'rotate', 'hFlip', 'vFlip'];

function resolveIconEntry(iconset, key, visited = new Set()) {
  if (visited.has(key)) {
    throw new Error(`Circular Iconify alias detected for "${key}"`);
  }
  visited.add(key);
  const direct = iconset.icons?.[key];
  if (direct) {
    const unsupported = UNSUPPORTED_ICON_KEYS.filter((prop) => prop in direct);
    if (unsupported.length > 0) {
      throw new Error(
        `Icon "${key}" has unsupported transform/dimension keys: ${unsupported.join(', ')}`,
      );
    }
    return direct;
  }
  const alias = iconset.aliases?.[key];
  if (alias) {
    const extraKeys = Object.keys(alias).filter((prop) => prop !== 'parent');
    if (extraKeys.length > 0) {
      throw new Error(`Alias "${key}" has unsupported keys: ${extraKeys.join(', ')}`);
    }
    if (alias.parent) {
      return resolveIconEntry(iconset, alias.parent, visited);
    }
  }
  throw new Error(`Missing Material Symbols glyph "${key}" in @iconify-json/material-symbols`);
}

function parsePathElement(key, rawAttrs) {
  const attrRegex = /([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"]*)"/g;
  const attrs = new Map();
  let match = attrRegex.exec(rawAttrs);
  while (match !== null) {
    const [, name, value] = match;
    if (attrs.has(name)) {
      throw new Error(`Duplicate attribute "${name}" in SVG path for "${key}"`);
    }
    attrs.set(name, value);
    match = attrRegex.exec(rawAttrs);
  }
  const leftover = rawAttrs.replace(attrRegex, '').trim();
  if (leftover.length > 0) {
    throw new Error(`Unparsed path attributes for "${key}": ${leftover}`);
  }
  for (const [name, value] of attrs) {
    if (name === 'd') continue;
    if (name === 'fill' && value === 'currentColor') continue;
    throw new Error(`Unsupported path attribute ${name}="${value}" in "${key}"`);
  }
  const d = attrs.get('d');
  if (!d) {
    throw new Error(`Missing "d" attribute in SVG path for "${key}"`);
  }
  return d;
}

function extractPaths(key, body) {
  const pathTagRegex = /<path\b([^>]*)\/>/g;
  const paths = [];
  let match = pathTagRegex.exec(body);
  while (match !== null) {
    paths.push(parsePathElement(key, match[1]));
    match = pathTagRegex.exec(body);
  }
  const remainder = body.replace(pathTagRegex, '').trim();
  if (paths.length === 0 || remainder.length > 0) {
    throw new Error(`Unexpected SVG body for "${key}": ${body}`);
  }
  return paths;
}

function buildModuleSource(entries) {
  const pathLines = entries.map(([name, paths]) => {
    const serialized = paths.map((d) => JSON.stringify(d)).join(', ');
    return `  ${name}: [${serialized}],`;
  });
  return [
    '/**',
    ' * Generated by `scripts/gen-icons.mjs` from `@iconify-json/material-symbols`.',
    ' * Do not edit manually; run `npm run gen:icons` after modifying the manifest.',
    ' */',
    "import type { CSSProperties } from 'react';",
    "import { setIcons } from 'material/core/icons';",
    '',
    'export const ICON_PATHS = {',
    ...pathLines,
    '} as const satisfies Record<string, readonly string[]>;',
    '',
    'export type IconName = keyof typeof ICON_PATHS;',
    '',
    'function buildSvgMarkup(paths: readonly string[]): string {',
    '  const body = paths.map((d) => `<path d="${d}"/>`).join(\'\');',
    '  return `<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${body}</svg>`;',
    '}',
    '',
    'export const ICON_SVG: Record<IconName, string> = Object.fromEntries(',
    '  (Object.keys(ICON_PATHS) as IconName[]).map((name) => [name, buildSvgMarkup(ICON_PATHS[name])]),',
    ') as Record<IconName, string>;',
    '',
    'export interface IconProps {',
    '  name: IconName;',
    '  size?: number;',
    '  className?: string;',
    '  style?: CSSProperties;',
    '  label?: string;',
    '}',
    '',
    'export function Icon({ name, size = 20, className, style, label }: IconProps) {',
    '  const paths = ICON_PATHS[name];',
    '  return (',
    '    <svg',
    '      width={size}',
    '      height={size}',
    '      viewBox="0 0 24 24"',
    '      fill="currentColor"',
    '      aria-hidden={label ? undefined : true}',
    '      aria-label={label}',
    "      role={label ? 'img' : undefined}",
    '      className={className}',
    "      style={{ flexShrink: 0, display: 'inline-block', verticalAlign: 'middle', ...style }}",
    '    >',
    '      {paths.map((d, index) => <path key={index} d={d} />)}',
    '    </svg>',
    '  );',
    '}',
    '',
    'export function registerMaterialIcons(): void {',
    '  setIcons({',
    '    menu: ICON_SVG.menu,',
    "    'menu-open': ICON_SVG.menuOpen,",
    '    close: ICON_SVG.close,',
    "    'expand-more': ICON_SVG.expandMore,",
    '  });',
    '}',
    '',
  ].join('\n');
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const iconset = JSON.parse(readFileSync(ICONSET_PATH, 'utf8'));
  const entries = Object.keys(ICON_MANIFEST)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const key = ICON_MANIFEST[name];
      const entry = resolveIconEntry(iconset, key);
      return [name, extractPaths(key, entry.body)];
    });
  const generated = buildModuleSource(entries);

  if (checkOnly) {
    let existing = '';
    try {
      existing = readFileSync(OUTPUT_PATH, 'utf8');
    } catch {
      console.error(`Missing generated icon module at ${OUTPUT_PATH}. Run "npm run gen:icons".`);
      process.exit(1);
    }
    if (existing !== generated) {
      console.error(`Icon module ${OUTPUT_PATH} is out of date. Run "npm run gen:icons".`);
      process.exit(1);
    }
    console.log(`check:icons OK (${entries.length} icons verified)`);
    return;
  }

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, generated, 'utf8');
  console.log(`gen:icons wrote ${entries.length} icons to ${OUTPUT_PATH}`);
}

main();
