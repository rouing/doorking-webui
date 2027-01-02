/** Minimal DOM for mounting a hook under Node; it renders nothing and has no layout or events. */
interface FakeNode {
  nodeType: number;
  tagName?: string;
  ownerDocument?: FakeDocument;
  childNodes: FakeNode[];
  parentNode: FakeNode | null;
  style: Record<string, string>;
  namespaceURI: string;
  appendChild(child: FakeNode): FakeNode;
  removeChild(child: FakeNode): FakeNode;
  insertBefore(child: FakeNode, before: FakeNode | null): FakeNode;
  setAttribute(): void;
  removeAttribute(): void;
  addEventListener(): void;
  removeEventListener(): void;
}

interface FakeDocument {
  nodeType: number;
  defaultView: Record<string, unknown>;
  createElement(tag: string): FakeNode;
  createElementNS(ns: string, tag: string): FakeNode;
  createTextNode(): FakeNode;
  createComment(): FakeNode;
  addEventListener(): void;
  removeEventListener(): void;
}

function makeFakeDom(): { doc: FakeDocument; container: FakeNode } {
  const makeNode = (nodeType: number, tagName?: string): FakeNode => ({
    nodeType,
    tagName,
    childNodes: [],
    parentNode: null,
    style: {},
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    appendChild(child: FakeNode) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    removeChild(child: FakeNode) {
      this.childNodes = this.childNodes.filter((n) => n !== child);
      child.parentNode = null;
      return child;
    },
    insertBefore(child: FakeNode, before: FakeNode | null) {
      child.parentNode = this;
      const idx = before ? this.childNodes.indexOf(before) : -1;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    },
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    removeEventListener() {},
  });
  const doc: FakeDocument = {
    nodeType: 9,
    defaultView: {
      event: undefined,
      navigator: { userAgent: 'node' },
      document: undefined,
      HTMLIFrameElement: class {},
      ShadowRoot: class {},
    },
    createElement: (tag: string) => {
      const node = makeNode(1, tag.toUpperCase());
      node.ownerDocument = doc;
      return node;
    },
    createElementNS: (_ns: string, tag: string) => {
      const node = makeNode(1, tag.toUpperCase());
      node.ownerDocument = doc;
      return node;
    },
    createTextNode: () => {
      const node = makeNode(3);
      node.ownerDocument = doc;
      return node;
    },
    createComment: () => {
      const node = makeNode(8);
      node.ownerDocument = doc;
      return node;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  doc.defaultView['document'] = doc;
  const container = doc.createElement('div');
  return { doc, container };
}

/**
 * Installs the fake DOM globals React needs. Call before `react-dom` is imported, and call `restore` when done.
 */
export function installFakeDom(): { container: Element; restore: () => void } {
  const { doc, container } = makeFakeDom();
  const values: Record<string, unknown> = {
    window: doc.defaultView,
    document: doc,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = Object.keys(values).map(
    (name) => [name, Reflect.get(globalThis, name) as unknown] as const,
  );
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { value, configurable: true });
  for (const [name, value] of Object.entries(values)) define(name, value);
  return {
    container: container as unknown as Element,
    restore: () => {
      for (const [name, value] of previous) define(name, value);
    },
  };
}
