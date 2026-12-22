import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/fanpage-contract.ts';

const jsx = (type, props) => ({ type, props });
const flatten = tree =>
  Array.isArray(tree)
    ? tree.flatMap(flatten)
    : tree && typeof tree === 'object'
      ? [tree, ...flatten(tree.props?.children)]
      : [];

const textOf = node =>
  flatten(node)
    .flatMap(n => {
      const c = n.props?.children;
      if (typeof c === 'string' || typeof c === 'number') return [String(c)];
      if (Array.isArray(c)) return c.filter(x => typeof x === 'string' || typeof x === 'number').map(String);
      return [];
    })
    .join(' ');

function makeHarness(initialStates = []) {
  let stateIdx = 0;
  let refIdx = 0;
  const states = [...initialStates];
  const refs = [];
  const useState = init => {
    const i = stateIdx++;
    if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
    return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
  };
  const useRef = init => {
    const i = refIdx++;
    if (!(i in refs)) refs[i] = { current: init };
    return refs[i];
  };
  return {
    reset() {
      stateIdx = 0;
      refIdx = 0;
    },
    states,
    react: { useState, useRef },
  };
}

function loadComponent(mocks = {}) {
  const source = readFileSync(new URL('../src/components/fanpage-review-replies.tsx', import.meta.url), 'utf8');
  const exports = {};
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      process: { env: {} },
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name in mocks) return mocks[name];
        return new Proxy({}, { get: (_, key) => key });
      },
    },
  );
  return { source, ...exports };
}

const sampleReply1 = {
  id: 'rep-1',
  reviewId: 'rev-1',
  placeId: 'pl-1',
  fanpageId: 'pg-1',
  fanpageName: 'Roastery Official',
  official: true,
  content: 'Thank you for visiting our flagship store!',
  createdAt: '2026-11-28T08:00:00.000Z',
  updatedAt: '2026-11-28T08:00:00.000Z',
};

const sampleReply2 = {
  id: 'rep-2',
  reviewId: 'rev-1',
  placeId: 'pl-1',
  fanpageId: 'pg-1',
  fanpageName: 'Roastery Official',
  official: true,
  content: 'Updated: fresh beans arrived today.',
  createdAt: '2026-11-28T09:00:00.000Z',
  updatedAt: '2026-11-28T09:00:00.000Z',
};

test('mergeFanpageReply appends and deduplicates without mutating input array', () => {
  const harness = makeHarness();
  const mod = loadComponent({
    react: harness.react,
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
  });

  const existing = [sampleReply1];
  const appended = mod.mergeFanpageReply(existing, sampleReply2);
  assert.equal(existing.length, 1);
  assert.deepEqual([...appended.map(r => r.id)], ['rep-1', 'rep-2']);

  const updated = mod.mergeFanpageReply(appended, { ...sampleReply1, content: 'Edited reply' });
  assert.equal(updated.length, 2);
  assert.equal(updated.find(r => r.id === 'rep-1')?.content, 'Edited reply');
});

test('FanpageRepliesList renders Tailwind-only official badge, fanpage link, <time>, and wrapped content', () => {
  const harness = makeHarness();
  const mod = loadComponent({
    react: harness.react,
    'next/link': { __esModule: true, default: 'a' },
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
  });

  assert.equal(/fanpage\.css/.test(mod.source), false, 'Must NOT import fanpage.css');
  assert.equal(/\bfanpage-card\b|\bfanpage-badge\b|\bfanpage-wrap\b/.test(mod.source), false, 'Must NOT use .fanpage-* CSS classes');

  assert.equal(mod.FanpageRepliesList({ replies: [], locale: 'en' }), null);

  const tree = mod.FanpageRepliesList({ replies: [sampleReply1], locale: 'en' });
  const nodes = flatten(tree);
  assert.ok(textOf(tree).includes(i18n.translate('en', 'fanpage.replyOfficialBadge')));
  assert.ok(textOf(tree).includes(sampleReply1.content));
  const link = nodes.find(n => n.type === 'a' && n.props?.href === '/pages/pg-1');
  assert.ok(link, 'Renders /pages/{fanpageId} link when authenticated');
  const time = nodes.find(n => n.type === 'time' && n.props?.dateTime === sampleReply1.createdAt);
  assert.ok(time, 'Renders <time dateTime={createdAt}>');

  const guestTree = mod.FanpageRepliesList({ replies: [sampleReply1], locale: 'en', authenticated: false });
  const guestNodes = flatten(guestTree);
  assert.equal(
    guestNodes.some(n => n.type === 'a' && String(n.props?.href ?? '').startsWith('/pages/')),
    false,
    'Guest view renders static fanpage name without /pages/ link',
  );
  assert.ok(textOf(guestTree).includes(sampleReply1.fanpageName));
});

test('FanpageReplyComposer validates, caches/rotates Idempotency-Key, and locks on 409 PLACE_CLOSED', async () => {
  const harness = makeHarness();
  let keyCounter = 0;
  const submittedCalls = [];
  let nextResult = async (reviewId, input, idempKey) => ({
    ...sampleReply1,
    id: 'rep-new',
    reviewId,
    fanpageId: input.fanpageId,
    content: input.content,
    idempKey,
  });

  const mod = loadComponent({
    react: harness.react,
    'lucide-react': new Proxy({}, { get: (_, k) => String(k) }),
    '@/lib/i18n': i18n,
    '@/lib/fanpage-contract': contract,
    '@/lib/fanpage-api': {
      createFanpageReviewReply: async (reviewId, input, idempKey) => {
        submittedCalls.push({ reviewId, input, idempKey });
        return nextResult(reviewId, input, idempKey);
      },
    },
    '@/lib/place-post-contract': {
      createIdempotencyKey: () => `idemp-${++keyCounter}`,
    },
    '@/components/ui/button': { Button: 'button' },
    '@/components/ui/textarea': { Textarea: 'textarea' },
  });

  const render = (props = {}) => {
    harness.reset();
    const tree = mod.FanpageReplyComposer({
      reviewId: 'rev-1',
      fanpageId: 'pg-1',
      locale: 'en',
      placeClosed: false,
      onReplyCreated: props.onReplyCreated,
      onPlaceClosed: props.onPlaceClosed,
      ...props,
    });
    return { tree, nodes: flatten(tree) };
  };

  // Closed lock hides/disables form and renders notice
  const closedView = render({ placeClosed: true });
  assert.ok(closedView.nodes.find(n => n.props?.['data-testid'] === 'fanpage-reply-closed-notice'));

  // Blank input validation
  let view = render();
  const form0 = view.nodes.find(n => n.type === 'form');
  await form0.props.onSubmit({ preventDefault() {} });
  assert.equal(submittedCalls.length, 0);
  view = render();
  assert.ok(view.nodes.find(n => n.props?.role === 'alert'), 'Shows blank validation error');

  // Over-length validation
  const textarea1 = view.nodes.find(n => n.type === 'textarea');
  textarea1.props.onChange({ target: { value: 'a'.repeat(contract.FANPAGE_REPLY_MAX_CHARS + 1) } });
  view = render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(submittedCalls.length, 0);

  // Same trimmed content retries with identical Idempotency-Key until edited or 409 IDEMPOTENCY_KEY_REUSED
  nextResult = async () => {
    const err = new Error('transient');
    err.status = 500;
    throw err;
  };
  view = render();
  view.nodes.find(n => n.type === 'textarea').props.onChange({ target: { value: '  Hello branch  ' } });
  view = render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  view = render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(submittedCalls.length, 2);
  assert.equal(submittedCalls[0].idempKey, 'idemp-1');
  assert.equal(submittedCalls[1].idempKey, 'idemp-1', 'Retry of same content reuses Idempotency-Key');

  // 409 IDEMPOTENCY_KEY_REUSED clears cached key so next submit generates fresh key
  nextResult = async () => {
    const err = new Error('reused');
    err.status = 409;
    err.code = 'IDEMPOTENCY_KEY_REUSED';
    throw err;
  };
  view = render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  view = render();

  const createdReplies = [];
  nextResult = async (reviewId, input) => ({
    ...sampleReply1,
    id: 'rep-ok',
    reviewId,
    fanpageId: input.fanpageId,
    content: input.content,
  });
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(submittedCalls[3].idempKey, 'idemp-2', '409 IDEMPOTENCY_KEY_REUSED rotated key');

  // Successful submit clears input and invokes onReplyCreated
  view = render({ onReplyCreated: r => createdReplies.push(r) });
  view.nodes.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Second reply' } });
  view = render({ onReplyCreated: r => createdReplies.push(r) });
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(createdReplies.length, 1);
  assert.equal(createdReplies[0].content, 'Second reply');
  assert.equal(submittedCalls[4].idempKey, 'idemp-3', 'Different content after success uses fresh key');

  // 409 PLACE_CLOSED triggers onPlaceClosed and renders error alert
  let closedCalled = 0;
  nextResult = async () => {
    const err = new Error('closed');
    err.status = 409;
    err.code = 'PLACE_CLOSED';
    throw err;
  };
  view = render({ onPlaceClosed: () => { closedCalled += 1; } });
  view.nodes.find(n => n.type === 'textarea').props.onChange({ target: { value: 'Late reply' } });
  view = render({ onPlaceClosed: () => { closedCalled += 1; } });
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  assert.equal(closedCalled, 1);
  view = render({ onPlaceClosed: () => { closedCalled += 1; } });
  const closedErrText = textOf(view.nodes.find(n => n.props?.role === 'alert'));
  assert.ok(closedErrText.includes('permanently closed') || closedErrText.includes('PLACE_CLOSED'));
});
