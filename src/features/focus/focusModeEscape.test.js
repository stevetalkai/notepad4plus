import test from 'node:test';
import assert from 'node:assert/strict';
import { hasFocusModeLayer, installFocusModeEscape } from './focusModeEscape.js';

function keyEvent(properties = {}) {
  return { key: 'Escape', isComposing: false, defaultPrevented: false,
    propagationStopped: false, preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; }, ...properties };
}
function target() {
  const listeners = { capture: [], bubble: [] };
  return { listeners, addEventListener(_type, fn, capture) { listeners[capture ? 'capture' : 'bubble'].push(fn); },
    removeEventListener(_type, fn, capture) {
      const list = listeners[capture ? 'capture' : 'bubble']; list.splice(list.indexOf(fn), 1);
    }, dispatch(event, editorAction = () => {}) {
      listeners.capture.forEach(fn => fn(event));
      if (!event.propagationStopped) { editorAction(event); listeners.bubble.forEach(fn => fn(event)); }
    } };
}

test('one Escape that closes an editor layer cannot also exit the mode', () => {
  const page = target(); let open = true; let exits = 0;
  const dispose = installFocusModeEscape(page, { root: () => ({}), enabled: () => true,
    hasLayer: () => open, exit: () => { exits++; } });
  page.dispatch(keyEvent(), () => { open = false; });
  assert.equal(exits, 0);
  page.dispatch(keyEvent());
  assert.equal(exits, 1);
  dispose();
  assert.deepEqual(page.listeners, { capture: [], bubble: [] });
});

test('previous handling, composing and a paused dialog all keep the current mode', () => {
  const page = target(); let enabled = true; let exits = 0;
  installFocusModeEscape(page, { root: () => ({}), enabled: () => enabled,
    hasLayer: () => false, exit: () => { exits++; } });
  page.dispatch(keyEvent({ defaultPrevented: true }));
  page.dispatch(keyEvent({ isComposing: true }));
  enabled = false;
  page.dispatch(keyEvent());
  // A dialog closing during this event must not make the event exit the mode.
  page.dispatch(keyEvent(), () => { enabled = true; });
  assert.equal(exits, 0);
  page.dispatch(keyEvent());
  assert.equal(exits, 1);
});

test('mode exits before Monaco consumes Escape and preserves the editor selection', () => {
  const page = target(); let exits = 0; let editorCalled = false;
  installFocusModeEscape(page, { root: () => ({}), enabled: () => true,
    hasLayer: () => false, exit: () => { exits++; } });
  const event = keyEvent();
  page.dispatch(event, event => { editorCalled = true; event.preventDefault(); event.stopPropagation(); });
  assert.equal(exits, 1);
  assert.equal(editorCalled, false);
  assert.equal(event.defaultPrevented, true);
});

test('unrelated keys and a mode enabled during the same event do not cause an exit', () => {
  const page = target(); let enabled = false; let exits = 0;
  installFocusModeEscape(page, { root: () => ({}), enabled: () => enabled,
    hasLayer: () => false, exit: () => { exits++; } });
  page.dispatch(keyEvent(), () => { enabled = true; });
  page.dispatch(keyEvent({ key: 'Enter' }));
  assert.equal(exits, 0);
});

// DOM-shaped scopes preserve the ShadowRoot boundary: light-DOM queries do
// not see shadow children. Rectangles and inherited visibility are explicit.
function domNode(tag = 'div', classes = '', width = 0, height = 0) {
  const node = { tag, classes: new Set(classes.split(' ').filter(Boolean)), children: [],
    width, height, visibility: 'visible', nodeType: 1,
    getBoundingClientRect() { return { width: this.width, height: this.height }; },
    append(child) { child.parent = this; this.children.push(child); return child; },
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; },
    querySelectorAll(selectors) {
      const matches = (candidate, selector) => {
        const parts = selector.trim().split(/\s+/);
        if (parts.length > 1) {
          if (!matches(candidate, parts.at(-1))) return false;
          for (let parent = candidate.parent; parent; parent = parent.parent) {
            if (matches(parent, parts.slice(0, -1).join(' '))) return true;
          }
          return false;
        }
        const tagName = selector.match(/^[a-z-]+/)?.[0];
        if (tagName && candidate.tag !== tagName) return false;
        if (selector.includes('[role="menu"]') && candidate.role !== 'menu') return false;
        if (selector.includes('[open]') && !candidate.open) return false;
        return [...selector.matchAll(/\.([a-z-]+)/g)].every((match) => candidate.classes.has(match[1]));
      };
      const descendants = [];
      const visit = (scope) => { for (const child of scope.children) { descendants.push(child); visit(child); } };
      visit(this);
      return descendants.filter((candidate) => selectors.split(',').some((selector) => matches(candidate, selector)));
    },
  };
  return node;
}

function shadowMenu(page) {
  const host = page.append(domNode('div', 'shadow-root-host'));
  const shadow = domNode('#shadow-root'); shadow.nodeType = 11; shadow.host = host; host.shadowRoot = shadow;
  const container = shadow.append(domNode('div', 'context-view monaco-menu-container'));
  const menu = container.append(domNode('div', 'monaco-menu'));
  const actions = menu.append(domNode('ul', 'actions-container', 275, 151)); actions.role = 'menu';
  return { host, shadow, container, actions };
}

function styles(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle');
  Object.defineProperty(globalThis, 'getComputedStyle', { configurable: true, value: (node) => ({ visibility: node.visibility }) });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'getComputedStyle', previous); else delete globalThis.getComputedStyle; });
}

function dispatchEscape(pageTarget, editorTarget) {
  const event = new Event('keydown', { bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(event, 'key', { value: 'Escape' });
  pageTarget.dispatchEvent(event);
  if (!event.defaultPrevented) editorTarget.dispatchEvent(event);
  return event;
}

test('visible Monaco menu in a zero-sized open shadow host receives the first dispatched Escape; the next exits', (t) => {
  styles(t);
  const root = domNode(), page = domNode('#document'); page.nodeType = 9;
  page.append(domNode('div', 'context-view')); // Only a hidden view is visible to page queries.
  const { host, shadow, actions } = shadowMenu(page);
  assert.equal(host.getBoundingClientRect().width, 0);
  assert.equal(page.querySelectorAll('.actions-container[role="menu"]').length, 0);
  assert.equal(shadow.querySelectorAll('.actions-container[role="menu"]').length, 1);
  const pageTarget = new EventTarget(), editorTarget = new EventTarget();
  let exits = 0, menuEscapes = 0;
  const dispose = installFocusModeEscape(pageTarget, { root: () => root, enabled: () => true,
    hasLayer: (scope) => hasFocusModeLayer(scope, page), exit: () => exits++ });
  editorTarget.addEventListener('keydown', (event) => { menuEscapes++; actions.width = 0; actions.height = 0; event.preventDefault(); });
  dispatchEscape(pageTarget, editorTarget);
  assert.equal(menuEscapes, 1);
  assert.equal(exits, 0);
  assert.equal(hasFocusModeLayer(root, page), false);
  dispatchEscape(pageTarget, editorTarget);
  assert.equal(menuEscapes, 1);
  assert.equal(exits, 1);
  dispose();
});

test('hidden or closed Monaco shadow menus do not keep a focus mode active', (t) => {
  styles(t);
  const root = domNode(), page = domNode('#document');
  const { host, actions } = shadowMenu(page);
  actions.visibility = 'hidden';
  assert.equal(hasFocusModeLayer(root, page), false);
  actions.visibility = 'visible'; actions.width = 0;
  assert.equal(hasFocusModeLayer(root, page), false);
  actions.width = 275; host.shadowRoot = null; // A closed ShadowRoot is not accessible.
  assert.equal(hasFocusModeLayer(root, page), false);
});

test('dispatched Escape preserves menu, suggestions, find and parameter-layer handling before exiting', (t) => {
  styles(t);
  const root = domNode(), page = domNode('#document');
  const menu = shadowMenu(page).actions;
  const suggest = page.append(domNode('div', 'suggest-widget visible', 300, 200));
  const find = page.append(domNode('div', 'find-widget visible', 300, 34));
  const parameter = page.append(domNode('div', 'parameter-hints-widget visible', 300, 50));
  const pending = [['menu', menu], ['suggest', suggest], ['find', find], ['parameter', parameter]];
  const order = [], pageTarget = new EventTarget(), editorTarget = new EventTarget();
  installFocusModeEscape(pageTarget, { root: () => root, enabled: () => true,
    hasLayer: (scope) => hasFocusModeLayer(scope, page), exit: () => order.push('exit') });
  editorTarget.addEventListener('keydown', (event) => {
    const [name, layer] = pending.shift(); layer.width = 0; layer.height = 0;
    order.push(name); event.preventDefault();
  });
  for (let index = 0; index < 5; index++) dispatchEscape(pageTarget, editorTarget);
  assert.deepEqual(order, ['menu', 'suggest', 'find', 'parameter', 'exit']);
});

test('only Monaco shadow hosts are traversed; nested Monaco hosts remain discoverable', (t) => {
  styles(t);
  const root = domNode(), page = domNode('#document');
  const unrelated = page.append(domNode('div', 'application-shadow-host'));
  unrelated.shadowRoot = domNode('#shadow-root');
  const otherMenu = unrelated.shadowRoot.append(domNode('div', 'monaco-menu-container', 200, 100));
  assert.equal(hasFocusModeLayer(root, page), false);
  const first = shadowMenu(page); first.actions.width = 0;
  const nested = shadowMenu(first.shadow);
  assert.equal(hasFocusModeLayer(root, page), true);
  nested.actions.visibility = 'hidden';
  assert.equal(hasFocusModeLayer(root, page), false);
  assert.equal(otherMenu.width, 200);
});
