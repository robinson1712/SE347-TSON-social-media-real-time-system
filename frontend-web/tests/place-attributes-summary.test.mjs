import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test as nodeTest } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as uiError from '../src/lib/ui-error.ts';

const test = (name, run) => nodeTest(name, { timeout: 1500 }, run);
const jsx = (type, props) => ({ type, props });
const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? [tree, ...flatten(tree.props?.children)]
      : [];
const tick = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function textOf(node) {
  const parts = [];
  const walk = value => {
    if (typeof value === 'string' || typeof value === 'number') parts.push(String(value));
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') walk(value.props?.children);
  };
  walk(node?.props?.children);
  return parts.join(' ');
}

function mountSummary({ request = async () => null } = {}) {
  const slots = [];
  const effects = [];
  const calls = [];
  const listeners = new Set();
  let cursor = 0;
  let version = 1;
  let nodes = [];
  let latestProps = {};

  const hooks = {
    useRef: initial => {
      const i = cursor++;
      return (slots[i] ??= { current: initial });
    },
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [
        slots[i],
        next => {
          slots[i] = typeof next === 'function' ? next(slots[i]) : next;
        },
      ];
    },
    useSyncExternalStore: (subscribe, getSnapshot) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { unsub: subscribe(() => {}) };
      return getSnapshot();
    },
    useEffect: (callback, deps) => {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        slots[i] = { deps, cleanup: prev?.cleanup };
        effects.push(() => {
          slots[i].cleanup?.();
          slots[i].cleanup = callback();
        });
      }
    },
  };

  class ApiError extends Error {
    constructor(message, status, code) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  class SessionChangedError extends Error {}

  const api = {
    getVersion: () => version,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    request: (path, options) => {
      calls.push([path, options]);
      return Promise.resolve(request(path, options));
    },
  };

  const exports = {};
  runInNewContext(
    ts.transpileModule(
      readFileSync(new URL('../src/components/place-attributes-summary.tsx', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
    ).outputText,
    {
      exports,
      AbortController,
      Error,
      Promise,
      Object,
      Number,
      Math,
      String,
      encodeURIComponent,
      require: name => {
        if (name === 'react') return hooks;
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name.includes('lucide-react')) return new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` });
        if (name.includes('api-client')) return { api, ApiError, SessionChangedError };
        if (name.includes('place-contract')) return placeContract;
        if (name.includes('ui-error')) return uiError;
        if (name.includes('lib/i18n')) return i18n;
        if (name.includes('ui/button')) return { Button: 'button' };
        if (name.includes('ui/skeleton')) return { Skeleton: 'skeleton' };
        return new Proxy({}, { get: (_t, k) => String(k) });
      },
    },
  );

  const h = {
    calls,
    ApiError,
    SessionChangedError,
    bumpVersion: () => {
      version++;
      listeners.forEach(fn => fn());
    },
    render(props = latestProps) {
      latestProps = props;
      cursor = 0;
      nodes = flatten(exports.PlaceAttributesSummary(props));
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    async renderAndFlush(props = latestProps) {
      h.render(props);
      await tick();
      return h.render(props);
    },
    allText() {
      return nodes.map(textOf).join(' ');
    },
    alerts() {
      return nodes.filter(n => n.props?.role === 'alert').map(textOf);
    },
    items(group) {
      return nodes.filter(
        n =>
          n.props?.['data-testid'] === 'place-attribute-item' &&
          (!group || n.props?.['data-attribute-group'] === group),
      );
    },
  };
  return h;
}

const pro = (id, name, positiveRatio = 0.9, respondents = 20, averageScore = 4.6) => ({
  attributeId: id,
  name,
  averageScore,
  respondents,
  positiveRatio,
});

const con = (id, name, negativeRatio = 0.75, respondents = 4, averageScore = 2.25) => ({
  attributeId: id,
  name,
  averageScore,
  respondents,
  negativeRatio,
});

test('fetches encoded placeId with anonymous flag and renders max 5 Pros / 2 Cons with score, respondents, and %', async () => {
  const pros7 = Array.from({ length: 7 }, (_, i) => pro(`drink-${i + 1}`, `Ưu ${i + 1}`, 0.9 - i * 0.02, 20 - i, 4.6));
  const cons3 = Array.from({ length: 3 }, (_, i) => con(`con-${i + 1}`, `Nhược ${i + 1}`, 0.8 - i * 0.05, 4 + i, 2.2));

  const guest = mountSummary({
    request: async () => ({
      placeId: 'place/a b',
      advantages: pros7,
      disadvantages: cons3,
      hasMore: true,
    }),
  });
  await guest.renderAndFlush({ placeId: 'place/a b', authenticated: false, locale: 'vi' });
  assert.equal(guest.calls[0][0], '/api/places/place%2Fa%20b/attributes');
  assert.equal(guest.calls[0][1]?.anonymous, true);
  assert.equal(guest.items('pro').length, 5);
  assert.equal(guest.items('con').length, 2);
  const viText = guest.allText();
  assert.match(viText, /4\.6\/5/);
  assert.match(viText, /20 người phản hồi/);
  assert.match(viText, /90% tích cực/);
  assert.match(viText, /75% tiêu cực|80% tiêu cực/);

  const auth = mountSummary({
    request: async () => ({
      placeId: 'place/a b',
      advantages: [pro('drink-quality', 'Chất lượng đồ uống', 0.9, 20, 4.6)],
      disadvantages: [],
      hasMore: false,
    }),
  });
  await auth.renderAndFlush({ placeId: 'place/a b', authenticated: true, locale: 'en' });
  assert.equal(auth.calls[0][1]?.anonymous, false);
  const enText = auth.allText();
  assert.match(enText, /Drink quality/);
  assert.match(enText, /20 respondents/);
  assert.match(enText, /90% positive/);
});

test('degrades silently on 404, 501, and guest 401; surfaces Retry alert on authenticated 401 or 500', async () => {
  for (const [status, authenticated] of [
    [404, false],
    [404, true],
    [501, false],
    [501, true],
    [401, false],
  ]) {
    const h = mountSummary({
      request: async () => {
        throw new h.ApiError('unavailable', status);
      },
    });
    const nodes = await h.renderAndFlush({ placeId: 'place-1', authenticated, locale: 'vi' });
    assert.equal(nodes.length, 0, `status=${status} auth=${authenticated} must render null`);
    assert.equal(h.alerts().length, 0);
  }

  for (const status of [401, 500]) {
    let fail = true;
    const h = mountSummary({
      request: async () => {
        if (fail) throw new h.ApiError('Server failure', status);
        return {
          placeId: 'place-1',
          advantages: [pro('drink-quality', 'Chất lượng đồ uống')],
          disadvantages: [],
          hasMore: false,
        };
      },
    });
    await h.renderAndFlush({ placeId: 'place-1', authenticated: true, locale: 'en' });
    assert.equal(h.alerts().length, 1, `authenticated status=${status} emits role="alert"`);
    const retry = h.render().find(n => n.props?.['data-testid'] === 'place-attributes-retry');
    assert.ok(retry, 'Retry button exists');
    fail = false;
    retry.props.onClick();
    await h.renderAndFlush({ placeId: 'place-1', authenticated: true, locale: 'en' });
    assert.equal(h.alerts().length, 0);
    assert.equal(h.items('pro').length, 1);
  }
});

test('AT-28/29 expand button loads ?expanded=true with strictly 2 groups and collapses back to summary', async () => {
  const pros7 = Array.from({ length: 7 }, (_, i) => pro(`pro-${i + 1}`, `Ưu ${i + 1}`, 0.9 - i * 0.02));
  const cons3 = Array.from({ length: 3 }, (_, i) => con(`con-${i + 1}`, `Nhược ${i + 1}`, 0.8 - i * 0.05));
  const h = mountSummary({
    request: async path => {
      if (path.endsWith('?expanded=true')) {
        return { placeId: 'place-1', advantages: pros7, disadvantages: cons3, hasMore: false };
      }
      return {
        placeId: 'place-1',
        advantages: pros7.slice(0, 5),
        disadvantages: cons3.slice(0, 2),
        hasMore: true,
      };
    },
  });

  await h.renderAndFlush({ placeId: 'place-1', authenticated: false, locale: 'vi' });
  const expandBtn = h.render().find(n => n.props?.['data-testid'] === 'place-attributes-expand-btn');
  assert.ok(expandBtn);
  assert.equal(String(expandBtn.props['aria-expanded']), 'false');

  expandBtn.props.onClick();
  await h.renderAndFlush({ placeId: 'place-1', authenticated: false, locale: 'vi' });
  assert.equal(h.calls.at(-1)[0], '/api/places/place-1/attributes?expanded=true');
  assert.equal(h.items('pro').length, 7);
  assert.equal(h.items('con').length, 3);
  const nodes = h.render();
  assert.equal(nodes.filter(n => n.props?.['data-testid'] === 'place-pros-group').length, 1);
  assert.equal(nodes.filter(n => n.props?.['data-testid'] === 'place-cons-group').length, 1);
  assert.ok(
    nodes
      .filter(n => n.props?.['data-attribute-group'])
      .every(n => ['pro', 'con'].includes(n.props['data-attribute-group'])),
  );

  const collapseBtn = nodes.find(n => n.props?.['data-testid'] === 'place-attributes-expand-btn');
  assert.equal(String(collapseBtn?.props['aria-expanded']), 'true');
  collapseBtn.props.onClick();
  await h.renderAndFlush({ placeId: 'place-1', authenticated: false, locale: 'vi' });
  assert.equal(h.calls.at(-1)[0], '/api/places/place-1/attributes');
  assert.equal(h.items('pro').length, 5);
  assert.equal(h.items('con').length, 2);
});

test('empty classified payload renders data-attributes-empty="true" without expand button', async () => {
  const h = mountSummary({
    request: async () => ({ placeId: 'place-empty', advantages: [], disadvantages: [], hasMore: false }),
  });
  const nodes = await h.renderAndFlush({ placeId: 'place-empty', authenticated: false, locale: 'en' });
  const root = nodes.find(n => n.props?.['data-testid'] === 'place-attributes-summary');
  assert.equal(root?.props?.['data-attributes-empty'], 'true');
  assert.equal(nodes.some(n => n.props?.['data-testid'] === 'place-attributes-expand-btn'), false);
  assert.match(h.allText(), /Not enough review data yet/);
});

test('Review Focus #3 & #5: rejects mismatched placeId, resets expanded on place change, discards stale/epoch responses, and refreshes on revision', async () => {
  const mismatch = mountSummary({
    request: async () => ({ placeId: 'other-place', advantages: [], disadvantages: [], hasMore: false }),
  });
  await mismatch.renderAndFlush({ placeId: 'place-1', authenticated: false, locale: 'en' });
  assert.equal(mismatch.alerts().length, 1);
  assert.ok(mismatch.render().some(n => n.props?.['data-testid'] === 'place-attributes-retry'));

  let resolvePlaceA;
  let revisionCalls = 0;
  const race = mountSummary({
    request: async path => {
      if (path.startsWith('/api/places/place-a/attributes')) {
        if (path.endsWith('?expanded=true')) {
          return new Promise(r => {
            resolvePlaceA = r;
          });
        }
        return {
          placeId: 'place-a',
          advantages: Array.from({ length: 6 }, (_, i) => pro(`a-${i}`, `A ${i}`)),
          disadvantages: [],
          hasMore: true,
        };
      }
      revisionCalls++;
      return {
        placeId: 'place-b',
        advantages: [pro('drink-quality', `Quán B v${revisionCalls}`)],
        disadvantages: [],
        hasMore: false,
      };
    },
  });

  await race.renderAndFlush({ placeId: 'place-a', authenticated: false, revision: 0, locale: 'vi' });
  race.render().find(n => n.props?.['data-testid'] === 'place-attributes-expand-btn').props.onClick();
  race.render({ placeId: 'place-a', authenticated: false, revision: 0, locale: 'vi' });

  // Switch to place-b while place-a expanded fetch is still pending -> resets expanded to false
  await race.renderAndFlush({ placeId: 'place-b', authenticated: false, revision: 0, locale: 'vi' });
  assert.equal(race.calls.at(-1)[0], '/api/places/place-b/attributes');
  assert.match(race.allText(), /Quán B v1/);

  // Late place-a response must be discarded
  resolvePlaceA({
    placeId: 'place-a',
    advantages: [pro('service-quality', 'Stale Place A')],
    disadvantages: [],
    hasMore: false,
  });
  await race.renderAndFlush({ placeId: 'place-b', authenticated: false, revision: 0, locale: 'vi' });
  assert.equal(race.allText().includes('Stale Place A'), false);

  // Incrementing revision triggers fresh fetch
  await race.renderAndFlush({ placeId: 'place-b', authenticated: false, revision: 1, locale: 'vi' });
  assert.match(race.allText(), /Quán B v2/);

  // Mid-flight epoch bump discards stale response
  let resolveEpoch;
  const epochRace = mountSummary({
    request: async () =>
      new Promise(r => {
        resolveEpoch = r;
      }),
  });
  epochRace.render({ placeId: 'place-z', authenticated: false, revision: 0, locale: 'vi' });
  epochRace.bumpVersion();
  resolveEpoch({ placeId: 'place-z', advantages: [pro('drink-quality', 'Stale Epoch')], disadvantages: [], hasMore: false });
  await epochRace.renderAndFlush({ placeId: 'place-z', authenticated: false, revision: 0, locale: 'vi' });
  assert.equal(epochRace.allText().includes('Stale Epoch'), false);
});

test('F7 & F8: sanitizes 500 trace errors, removes >50% subtitle jargon, hides empty cons card, and renders loading skeletons', async () => {
  const pending = mountSummary({
    request: () => new Promise(() => {}),
  });
  const loadingNodes = pending.render({ placeId: 'place-load', authenticated: true, locale: 'vi' });
  assert.ok(loadingNodes.some(n => n.type === 'skeleton'), 'renders Skeleton primitives while loading');

  const leaky = mountSummary({
    request: async () => {
      throw new leaky.ApiError('Internal error: No fallback available.', 500);
    },
  });
  await leaky.renderAndFlush({ placeId: 'place-err', authenticated: true, locale: 'vi' });
  const alertText = leaky.alerts().join(' ');
  assert.match(alertText, /Không thể tải ưu\/nhược điểm/);
  assert.equal(alertText.includes('No fallback available'), false);

  const prosOnly = mountSummary({
    request: async () => ({
      placeId: 'place-pros',
      advantages: [pro('drink-quality', 'Chất lượng đồ uống', 0.92, 14, 4.7)],
      disadvantages: [],
      hasMore: false,
    }),
  });
  const nodes = await prosOnly.renderAndFlush({ placeId: 'place-pros', authenticated: true, locale: 'vi' });
  const text = prosOnly.allText();
  assert.match(text, /Tổng hợp từ đánh giá chi tiết của cộng đồng/);
  assert.equal(text.includes('ngưỡng >50%'), false);
  assert.equal(nodes.some(n => n.props?.['data-testid'] === 'place-pros-group'), true);
  assert.equal(nodes.some(n => n.props?.['data-testid'] === 'place-cons-group'), false);
  assert.equal(nodes.some(n => n.props?.['data-testid'] === 'place-cons-empty-note'), true);
});
