import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as postContract from '../src/lib/place-post-contract.ts';

const copy = value => JSON.parse(JSON.stringify(value));

function deepReviewHarness({ categoryId = 'cafe', rows = [], disabled = false } = {}) {
  const slots = [], effects = [], changes = [];
  let cursor = 0, nodes = [], props = { categoryId, rows, disabled };
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useEffect: (callback, deps) => {
      const i = cursor++, old = slots[i];
      if (!old || deps.some((value, index) => !Object.is(value, old.deps[index]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = callback(); });
      }
    },
  };
  const exports = {}, jsx = (type, value) => ({ type, props: value });
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/deep-review-section.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, Error,
    require: name => name === 'react' ? hooks
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('place-post-contract') ? postContract
      : name.includes('lib/i18n') ? i18n
      : name.includes('ui/button') ? { Button: 'button' }
      : name.includes('lucide-react') ? { ChevronDown: 'icon', Plus: 'icon', Star: 'icon', X: 'icon' }
      : {},
  });
  function flatten(tree) { return Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : []; }
  const h = {
    changes,
    get rows() { return props.rows; },
    render(next = {}) {
      props = { ...props, ...next };
      // Settle controlled-state updates triggered by effects (category switch, suggestion) before assertions.
      for (let pass = 0; pass < 4; pass++) {
        cursor = 0;
        const before = props.rows;
        nodes = flatten(exports.DeepReviewSection({ ...props, onChange: value => { changes.push(value); props = { ...props, rows: value }; } }));
        for (const run of effects.splice(0)) run();
        if (props.rows === before) break;
      }
      return nodes;
    },
    toggle() {
      nodes.find(node => node.props?.id === 'deepReviewToggle').props.onClick();
      h.render();
    },
    add() {
      nodes.find(node => node.props?.id === 'deepReviewAdd').props.onClick();
      h.render();
    },
    remove(attributeId) {
      nodes.find(node => node.props?.['data-attribute-id'] === attributeId)
        .props.children.flat().find(child => child?.type === 'button' && child.props?.['aria-label']?.startsWith('Bỏ')).props.onClick();
      h.render();
    },
    score(attributeId, value) {
      const row = nodes.find(node => node.props?.['data-attribute-id'] === attributeId);
      const buttons = row.props.children.flat().find(child => child?.props?.role === 'group').props.children.flat();
      buttons.find(button => button?.props?.['data-score'] === value).props.onClick();
      h.render();
    },
    attributeRows() { return nodes.filter(node => node.props?.['data-attribute-id']); },
    scoreButtons() { return nodes.filter(node => typeof node.props?.['data-score'] === 'number'); },
    addButton() { return nodes.find(node => node.props?.id === 'deepReviewAdd'); },
  };
  h.render(); h.render();
  return h;
}

test('AC4 / BR-41: deep review is collapsed by default and suggests exactly one unset attribute on open', () => {
  const h = deepReviewHarness({ categoryId: 'cafe', rows: [] });
  const toggle = h.render().find(node => node.props?.id === 'deepReviewToggle');
  assert.equal(toggle.props['aria-expanded'], false);
  assert.equal(h.attributeRows().length, 0);
  assert.equal(h.scoreButtons().length, 0, 'collapsed section renders no score controls');

  h.toggle();
  assert.equal(h.changes.length, 1);
  assert.deepEqual(copy(h.changes[0]), [{ attributeId: 'drink-quality', score: null }]);
  assert.equal(h.attributeRows().length, 1);
  assert.equal(h.scoreButtons().length, 5, 'one suggested attribute exposes 5 star buttons');
  assert.equal(h.scoreButtons().filter(button => button.props['aria-pressed']).length, 0, 'no score is pre-selected (never a default 3)');
  const unratedRows = nodes => nodes.filter(node => node.props?.['data-attribute-unrated'] === 'true');
  const summaryNode = nodes => nodes.find(node => node.props?.['data-testid'] === 'deep-review-unrated-summary');
  const currentNodes = h.render();
  assert.equal(unratedRows(currentNodes).length, 1, 'unrated attribute shows inline hint');
  assert.match(String(summaryNode(currentNodes)?.props?.children), /1 thuộc tính chưa chọn sao/);

  h.score('drink-quality', 4);
  const scoredNodes = h.render();
  assert.equal(unratedRows(scoredNodes).length, 0, 'inline hint disappears once scored');
  assert.equal(summaryNode(scoredNodes), undefined, 'summary notice disappears when all rows are scored');
});

test('AC4: attributes are added one at a time up to 4 and can be removed individually or entirely', () => {
  const h = deepReviewHarness({ categoryId: 'cafe', rows: [] });
  h.toggle();
  assert.equal(h.rows.length, 1);

  h.add();
  assert.deepEqual(copy(h.rows.map(row => row.attributeId)), ['drink-quality', 'quiet-space']);
  h.add();
  h.add();
  assert.equal(h.rows.length, 4);
  assert.equal(h.addButton().props.disabled, true, 'add button disables once all 4 category attributes are shown');

  h.score('drink-quality', 5);
  assert.equal(h.rows.find(row => row.attributeId === 'drink-quality').score, 5);
  assert.equal(h.changes.at(-1).find(row => row.attributeId === 'drink-quality').score, 5);

  h.remove('quiet-space');
  assert.deepEqual(copy(h.rows.map(row => row.attributeId)), ['drink-quality', 'study-work-friendly', 'service-quality']);
  assert.equal(h.addButton().props.disabled, false);

  for (const attributeId of ['drink-quality', 'study-work-friendly', 'service-quality']) h.remove(attributeId);
  assert.deepEqual(copy(h.rows), []);
  assert.deepEqual(copy(h.changes.at(-1)), []);
});

test('AC4 / Review Focus #1: switching category clears incompatible attributes and suggests the new first attribute', () => {
  const h = deepReviewHarness({ categoryId: 'cafe', rows: [] });
  h.toggle();
  h.score('drink-quality', 4);
  assert.equal(h.rows.length, 1);

  h.render({ categoryId: 'restaurant-food' });
  assert.deepEqual(copy(h.rows), [{ attributeId: 'food-quality', score: null }]);
  assert.equal(h.attributeRows().length, 1);
  assert.equal(h.attributeRows()[0].props['data-attribute-id'], 'food-quality');
  assert.ok(h.changes.at(-1).every(row => row.attributeId !== 'drink-quality'));
});

test('collapsed category switch drops incompatible rows without suggesting until reopened', () => {
  const h = deepReviewHarness({ categoryId: 'cafe', rows: [{ attributeId: 'drink-quality', score: 5 }] });
  h.render({ categoryId: 'fashion-store' });
  assert.deepEqual(copy(h.rows), []);
  assert.equal(h.attributeRows().length, 0);
  h.toggle();
  assert.deepEqual(copy(h.rows), [{ attributeId: 'style-variety', score: null }]);
});

test('a parent can open an empty deep review without adding a suggestion', () => {
  const h = deepReviewHarness();
  h.render({ expanded: false });
  const nodes = h.render({ expanded: true });
  assert.equal(nodes.find(node => node.props?.id === 'deepReviewToggle').props['aria-expanded'], true);
  assert.equal(h.attributeRows().length, 0);
  assert.deepEqual(h.changes, []);
});
