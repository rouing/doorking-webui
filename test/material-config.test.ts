import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { parseAst } from 'vite';

interface AstNode {
  type?: string;
  start?: number;
  [key: string]: unknown;
}

const DIALOG_STATIC_PROPS: Record<string, true> = {
  noCloseOnScrimClick: true,
  'no-close-on-scrim-click': true,
  noCloseOnEscape: true,
  'no-close-on-escape': true,
};
const STRICT_STATIC_ARIA_LABEL_COMPONENTS: Record<string, true> = {
  Progress: true,
};
const NON_REACTIVE_ARIA_LABEL_COMPONENTS: Record<string, true> = {
  Switch: true,
  Checkbox: true,
  ExtendedFab: true,
};
const NAMED_CONTROL_COMPONENTS: Record<string, true> = {
  Switch: true,
  Checkbox: true,
};
const STATIC_ARIA_LABEL_PROPS: Record<string, true> = {
  ariaLabel: true,
  'aria-label': true,
};
const ACCESSIBLE_NAME_PROPS: Record<string, true> = {
  ariaLabel: true,
  'aria-label': true,
  label: true,
};

function collectTsxFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectTsxFiles(full, out);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isAstNode(value: unknown): value is AstNode {
  return typeof value === 'object' && value !== null && typeof (value as AstNode).type === 'string';
}

function walkAst(node: unknown, visit: (node: AstNode) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit);
    return;
  }
  if (!isAstNode(node)) return;
  visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'type' || key === 'start' || key === 'end' || key === 'loc') continue;
    if (typeof value === 'object' && value !== null) walkAst(value, visit);
  }
}

function collectMaterialImports(program: AstNode): Map<string, string> {
  const localToExported = new Map<string, string>();
  const body = Array.isArray(program.body) ? program.body : [];
  for (const stmt of body) {
    if (!isAstNode(stmt) || stmt.type !== 'ImportDeclaration') continue;
    if (stmt.importKind === 'type') continue;
    const src = isAstNode(stmt.source) ? stmt.source.value : null;
    if (src !== 'material/react') continue;
    const specifiers = Array.isArray(stmt.specifiers) ? stmt.specifiers : [];
    for (const spec of specifiers) {
      if (!isAstNode(spec) || spec.type !== 'ImportSpecifier' || spec.importKind === 'type')
        continue;
      const imported =
        isAstNode(spec.imported) && typeof spec.imported.name === 'string'
          ? spec.imported.name
          : null;
      const local =
        isAstNode(spec.local) && typeof spec.local.name === 'string' ? spec.local.name : null;
      if (imported && local) localToExported.set(local, imported);
    }
  }
  return localToExported;
}

function jsxAttrName(attr: AstNode): string | null {
  if (attr.type !== 'JSXAttribute' || !isAstNode(attr.name)) return null;
  if (attr.name.type === 'JSXIdentifier' && typeof attr.name.name === 'string')
    return attr.name.name;
  return null;
}

function isStaticStringValue(value: unknown): boolean {
  if (!isAstNode(value)) return false;
  if (value.type === 'Literal' && typeof value.value === 'string') return true;
  if (value.type !== 'JSXExpressionContainer' || !isAstNode(value.expression)) return false;
  const expr = value.expression;
  if (expr.type === 'Literal' && typeof expr.value === 'string') return true;
  if (
    expr.type === 'TemplateLiteral' &&
    Array.isArray(expr.expressions) &&
    expr.expressions.length === 0
  )
    return true;
  return false;
}

function hasReactiveLabelExpression(node: AstNode): boolean {
  if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression') return true;
  if (node.type === 'TemplateLiteral' && Array.isArray(node.expressions)) {
    return node.expressions.some((expr) => isAstNode(expr) && hasReactiveLabelExpression(expr));
  }
  return false;
}

function isNonReactiveAriaLabelValue(value: unknown): boolean {
  if (!isAstNode(value)) return false;
  if (value.type === 'Literal' && typeof value.value === 'string') return true;
  if (value.type !== 'JSXExpressionContainer' || !isAstNode(value.expression)) return false;
  const expr = value.expression;
  if (expr.type === 'Literal' && typeof expr.value === 'string') return true;
  if (expr.type === 'Identifier' || expr.type === 'MemberExpression') return true;
  if (expr.type === 'TemplateLiteral') {
    const exprs = Array.isArray(expr.expressions) ? expr.expressions : [];
    return exprs.every((sub) => isAstNode(sub) && !hasReactiveLabelExpression(sub));
  }
  return false;
}

function hasNonEmptyNameValue(value: unknown): boolean {
  if (!isAstNode(value)) return false;
  if (value.type === 'Literal') return typeof value.value === 'string' && value.value.trim() !== '';
  if (value.type !== 'JSXExpressionContainer' || !isAstNode(value.expression)) return false;
  const expr = value.expression;
  if (expr.type === 'Literal') return typeof expr.value === 'string' && expr.value.trim() !== '';
  return (
    expr.type !== 'JSXElement' && expr.type !== 'JSXFragment' && expr.type !== 'JSXEmptyExpression'
  );
}

function collectFieldRowNamedControls(ast: AstNode): WeakSet<AstNode> {
  const namedControls = new WeakSet<AstNode>();
  walkAst(ast, (node) => {
    if (node.type !== 'JSXOpeningElement') return;
    if (
      !isAstNode(node.name) ||
      node.name.type !== 'JSXIdentifier' ||
      node.name.name !== 'FieldRow'
    )
      return;
    const attrs = Array.isArray(node.attributes) ? node.attributes : [];
    let labelAttr: AstNode | null = null;
    let controlAttr: AstNode | null = null;
    for (const attr of attrs) {
      if (!isAstNode(attr)) continue;
      const name = jsxAttrName(attr);
      if (name === 'label') labelAttr = attr;
      if (name === 'control') controlAttr = attr;
    }
    if (
      !labelAttr ||
      !controlAttr ||
      !hasNonEmptyNameValue(labelAttr.value) ||
      !isNonReactiveAriaLabelValue(labelAttr.value)
    )
      return;
    if (!isAstNode(controlAttr.value) || controlAttr.value.type !== 'JSXExpressionContainer')
      return;
    const controlExpr = controlAttr.value.expression;
    if (
      isAstNode(controlExpr) &&
      controlExpr.type === 'JSXElement' &&
      isAstNode(controlExpr.openingElement)
    ) {
      namedControls.add(controlExpr.openingElement);
    }
  });
  return namedControls;
}

function isStaticBooleanValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (!isAstNode(value) || value.type !== 'JSXExpressionContainer' || !isAstNode(value.expression))
    return false;
  return value.expression.type === 'Literal' && typeof value.expression.value === 'boolean';
}

function isAllowedButtonIcon(value: unknown): boolean {
  if (isStaticStringValue(value)) return true;
  if (!isAstNode(value) || value.type !== 'JSXExpressionContainer' || !isAstNode(value.expression))
    return false;
  const expr = value.expression;
  if (expr.type === 'CallExpression') return true;
  if (expr.type === 'MemberExpression' && !expr.computed && isAstNode(expr.object)) {
    return expr.object.type === 'Identifier' && expr.object.name === 'ICON_SVG';
  }
  return false;
}

function checkOpeningElement(
  file: string,
  source: string,
  node: AstNode,
  imports: Map<string, string>,
  fieldRowNamedControls: WeakSet<AstNode>,
  violations: string[],
): void {
  if (
    !isAstNode(node.name) ||
    node.name.type !== 'JSXIdentifier' ||
    typeof node.name.name !== 'string'
  )
    return;
  const component = imports.get(node.name.name);
  if (!component) return;
  const attrs = Array.isArray(node.attributes) ? node.attributes : [];
  let hasAccessibleName = fieldRowNamedControls.has(node);
  for (const attr of attrs) {
    if (!isAstNode(attr)) continue;
    const name = jsxAttrName(attr);
    if (!name) continue;
    if (Object.hasOwn(ACCESSIBLE_NAME_PROPS, name) && hasNonEmptyNameValue(attr.value)) {
      hasAccessibleName = true;
    }
    const line = lineAt(source, typeof attr.start === 'number' ? attr.start : 0);
    if (
      component === 'Dialog' &&
      Object.hasOwn(DIALOG_STATIC_PROPS, name) &&
      !isStaticBooleanValue(attr.value)
    ) {
      violations.push(
        `${file}:${line} <Dialog ${name}={...}> must be static (use static noCloseOnScrimClick + onCancel preventDefault)`,
      );
    }
    if (
      Object.hasOwn(STRICT_STATIC_ARIA_LABEL_COMPONENTS, component) &&
      Object.hasOwn(STATIC_ARIA_LABEL_PROPS, name) &&
      !isStaticStringValue(attr.value)
    ) {
      violations.push(
        `${file}:${line} <${component} ${name}={...}> must be a static string literal (no dynamic expressions)`,
      );
    }
    if (
      Object.hasOwn(NON_REACTIVE_ARIA_LABEL_COMPONENTS, component) &&
      Object.hasOwn(STATIC_ARIA_LABEL_PROPS, name) &&
      !isNonReactiveAriaLabelValue(attr.value)
    ) {
      violations.push(
        `${file}:${line} <${component} ${name}={...}> must not use a reactive ConditionalExpression/LogicalExpression (per-instance string/template/identifier/member allowed)`,
      );
    }
    if (component === 'Button' && name === 'icon' && !isAllowedButtonIcon(attr.value)) {
      violations.push(
        `${file}:${line} <Button icon={...}> must be static (render <Icon /> inside the label for reactive icons)`,
      );
    }
  }
  if (Object.hasOwn(NAMED_CONTROL_COMPONENTS, component) && !hasAccessibleName) {
    const line = lineAt(source, typeof node.start === 'number' ? node.start : 0);
    violations.push(
      `${file}:${line} <${component}> must have an accessible name (aria-label, ariaLabel, label, or FieldRow control with string label)`,
    );
  }
}

test('material/react components follow static-config invariants (A-8)', () => {
  const srcRoot = join(import.meta.dirname, '..', 'src');
  const files = collectTsxFiles(srcRoot);
  const violations: string[] = [];

  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    if (!source.includes('material/react')) continue;
    const ast = parseAst(source, { lang: 'tsx' }) as unknown as AstNode;
    const imports = collectMaterialImports(ast);
    if (imports.size === 0) continue;
    const fieldRowNamedControls = collectFieldRowNamedControls(ast);
    const rel = relative(join(import.meta.dirname, '..'), file);
    walkAst(ast, (node) => {
      if (node.type === 'JSXOpeningElement') {
        checkOpeningElement(rel, source, node, imports, fieldRowNamedControls, violations);
      }
    });
  }

  assert.deepEqual(violations, []);
});
