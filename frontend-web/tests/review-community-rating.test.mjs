import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { ApiError, SessionChangedError } from '../src/lib/api-client.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as postContract from '../src/lib/place-post-contract.ts';

function ratingHarness({ request = async () => null } = {}) {
  const slots = [];
  const effects = [];
  const calls = [];
  let cursor = 0;
  let nodes = [];
  let latestProps = {};

  // Strictly ONLY useState, useRef, useEffect (Review Focus #5)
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
        value => {
          slots[i] = typeof value === 'function' ? value(slots[i]) : value;
        },
      ];
    },
    useEffect: (callback, deps) => {
      const i = cursor++;
      const old = slots[i];
      if (!old || !deps || deps.some((v, idx) => !Object.is(v, old.deps?.[idx]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => {
          slots[i].cleanup?.();
          slots[i].cleanup = callback();
        });
      }
    },
  };

  let keySeq = 0;
  const api = {
    request: (path, options) => {
      calls.push([path, options]);
      return Promise.resolve(request(path, options));
    },
  };
  const exports = {};
  const jsx = (type, props) => ({ type, props });
  runInNewContext(
    ts.transpileModule(
      readFileSync(new URL('../src/components/review-community-rating.tsx', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
    ).outputText,
    {
      exports,
      Error,
      Promise,
      Object,
      Number,
      Math,
      window: { crypto: { randomUUID: () => `rate-key-${++keySeq}` } },
      require: name => {
        if (name === 'react') return hooks;
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name.includes('lucide-react')) return new Proxy({}, { get: (_t, icon) => `icon:${String(icon)}` });
        if (name.includes('api-client')) return { api, ApiError, SessionChangedError };
        if (name.includes('place-contract')) return placeContract;
        if (name.includes('place-post-contract')) return {
          ...postContract,
          createIdempotencyKey: () => `rate-key-${++keySeq}`,
        };
        if (name.includes('lib/i18n')) return i18n;
        if (name.includes('ui/button')) return { Button: 'button' };
        return new Proxy({}, { get: (_t, k) => String(k) });
      },
    },
  );

  function flatten(tree) {
    return Array.isArray(tree)
      ? tree.flatMap(flatten)
      : tree && typeof tree === 'object'
        ? [tree, ...flatten(tree.props?.children)]
        : [];
  }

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

  async function flush() {
    for (let i = 0; i < 30; i++) await Promise.resolve();
  }

  const h = {
    calls,
    render(props = latestProps) {
      latestProps = props;
      cursor = 0;
      nodes = flatten(exports.ReviewCommunityRating(props));
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    async renderAndFlush(props = latestProps) {
      h.render(props);
      await flush();
      return h.render(props);
    },
    allText() {
      return nodes.map(textOf).join(' ');
    },
    starButtons() {
      return nodes.filter(node => node.props?.['data-community-rate-score'] !== undefined);
    },
    alerts() {
      return nodes.filter(node => node.props?.role === 'alert').map(textOf);
    },
    dialogRoot() {
      return nodes.find(node => node.type === 'Dialog');
    },
    dialogOpen() {
      return nodes.some(node => node.type === 'Dialog' && node.props?.open === true);
    },
    byTestId(id) {
      return nodes.find(node => node.props?.['data-testid'] === id);
    },
    dialogStars() {
      return nodes.filter(node => node.props?.['data-community-dialog-score'] !== undefined);
    },
    async clickStar(score) {
      const btn = h.starButtons().find(node => Number(node.props['data-community-rate-score']) === score);
      assert.ok(btn, `star button ${score} exists`);
      btn.props.onClick({ currentTarget: { focus() {} } });
      await flush();
      h.render(latestProps);
    },
    async pickInDialog(score) {
      const btn = h.dialogStars().find(node => Number(node.props['data-community-dialog-score']) === score);
      assert.ok(btn, `dialog star ${score} exists`);
      btn.props.onClick();
      await flush();
      h.render(latestProps);
    },
    async confirm() {
      h.byTestId('rating-confirm-submit').props.onClick();
      await flush();
      h.render(latestProps);
    },
    async cancel() {
      h.byTestId('rating-confirm-cancel').props.onClick();
      await flush();
      h.render(latestProps);
    },
    // Open (or reuse) the dialog, choose `score`, and confirm: the only path that sends a PUT.
    async rate(score) {
      if (h.dialogOpen()) await h.pickInDialog(score);
      else await h.clickStar(score);
      await h.confirm();
    },
  };
  return h;
}

test('loads GET /api/reviews/{id}/rating-summary with anonymous flag and renders A, C, n, P, w, and myScore', async () => {
  const h = ratingHarness({
    request: async path => {
      if (path === '/api/reviews/rev-1/rating-summary') {
        return {
          reviewId: 'rev-1',
          authorScore: 5,
          communityCount: 3,
          communityAverage: 3.5,
          reviewScore: 4.25,
          weight: 3,
          myScore: 4,
          summaryVersion: 2,
        };
      }
      return null;
    },
  });
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    authenticated: true,
    canRate: true,
    locale: 'vi',
  });
  assert.equal(h.calls[0][0], '/api/reviews/rev-1/rating-summary');
  assert.equal(h.calls[0][1]?.anonymous, false);
  const text = h.allText();
  assert.match(text, /4\.25|4\.3/);
  // #274: the author, community, effective and place scores are labelled; internal jargon (weight, n=) stays hidden.
  assert.match(text, /Tác giả.*5\.0 \/5/);
  assert.match(text, /Cộng đồng \(3\).*3\.5 \/5/);
  assert.match(text, /Điểm hiệu lực.*4\.25 \/5/);
  assert.match(text, /Điểm quán/);
  assert.doesNotMatch(text, /n=\s*\d|Trọng số|Weight/i);
  const stars = h.starButtons();
  assert.equal(stars.length, 5);
  assert.equal(stars.find(s => Number(s.props['data-community-rate-score']) === 4)?.props['aria-pressed'], 'true');
  assert.equal(stars.find(s => Number(s.props['data-community-rate-score']) === 3)?.props['aria-pressed'], 'false');
});

test('own review renders read-only summary + ownDisabled note and zero interactive star buttons', async () => {
  const h = ratingHarness({
    request: async () => ({
      reviewId: 'rev-1',
      authorScore: 5,
      communityCount: 0,
      communityAverage: null,
      reviewScore: 5,
      weight: 1,
      myScore: null,
      summaryVersion: 1,
    }),
  });
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    own: true,
    authenticated: true,
    canRate: true,
    locale: 'en',
  });
  assert.equal(h.starButtons().length, 0);
  // #274: no self-rating prompt on one's own review, and no number repeated for an empty community.
  assert.doesNotMatch(h.allText(), /cannot rate your own review|Rate this review/i);
  assert.match(h.allText(), /Community \(0\)\s*None yet/);
  assert.equal((h.allText().match(/5\.0 \/5/g) ?? []).length >= 1, true);
});

test('guest renders read-only summary with anonymous: true, omits buttons, and shows guestPrompt without myScore', async () => {
  const h = ratingHarness({
    request: async () => ({
      reviewId: 'rev-1',
      authorScore: 4,
      communityCount: 2,
      communityAverage: 5,
      reviewScore: 4.5,
      weight: 2.58,
      summaryVersion: 3,
    }),
  });
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 4,
    authenticated: false,
    canRate: false,
    locale: 'en',
  });
  assert.equal(h.calls[0][1]?.anonymous, true);
  assert.equal(h.starButtons().length, 0);
  assert.match(h.allText(), /Sign in to rate/i);
  assert.equal(h.alerts().length, 0);
});

test('placeClosed and !canRate omit interactive buttons and show respective notices', async () => {
  const closed = ratingHarness({
    request: async () => ({
      reviewId: 'rev-1', authorScore: 4, communityCount: 0, communityAverage: null, reviewScore: 4, weight: 1, summaryVersion: 1,
    }),
  });
  await closed.renderAndFlush({
    reviewId: 'rev-1', authorScore: 4, authenticated: true, canRate: true, placeClosed: true, locale: 'en',
  });
  assert.equal(closed.starButtons().length, 0);
  assert.match(closed.allText(), /closed/i);

  const denied = ratingHarness({
    request: async () => ({
      reviewId: 'rev-1', authorScore: 4, communityCount: 0, communityAverage: null, reviewScore: 4, weight: 1, summaryVersion: 1,
    }),
  });
  await denied.renderAndFlush({
    reviewId: 'rev-1', authorScore: 4, authenticated: true, canRate: false, placeClosed: false, own: false, locale: 'en',
  });
  assert.equal(denied.starButtons().length, 0);
  assert.match(denied.allText(), /permission/i);
});

test('404, 401, and 501 summary errors degrade silently with authorScore fallback and zero role="alert" nodes', async () => {
  for (const status of [404, 401, 501]) {
    const h = ratingHarness({
      request: async () => { throw new ApiError('unavailable', status); },
    });
    await h.renderAndFlush({
      reviewId: 'rev-1', authorScore: 4, authenticated: true, canRate: true, locale: 'vi',
    });
    assert.equal(h.alerts().length, 0, `HTTP ${status} must emit zero role="alert" nodes`);
    assert.match(h.allText(), /4/);
  }
});

test('clicking a star sends PUT with Idempotency-Key, reuses key on retry, rotates on IDEMPOTENCY_KEY_REUSED, and fires callbacks', async () => {
  let attempt = 0;
  const submitted = [];
  const summaryChanges = [];
  const ratedEvents = [];
  const h = ratingHarness({
    request: async path => {
      if (path === '/api/reviews/rev-1/rating-summary') {
        return { reviewId: 'rev-1', authorScore: 5, communityCount: 0, communityAverage: null, reviewScore: 5, weight: 1, myScore: null, summaryVersion: 1 };
      }
      return null;
    },
  });
  const submitRating = async (reviewId, score, idempotencyKey, placeId) => {
    attempt++;
    submitted.push({ reviewId, score, idempotencyKey, placeId });
    if (attempt === 1) throw new ApiError('temporary', 503);
    if (attempt === 2) throw new ApiError('reused', 409, 'IDEMPOTENCY_KEY_REUSED');
    return {
      reviewId,
      authorScore: 5,
      communityCount: 1,
      communityAverage: score,
      reviewScore: (5 + score) / 2,
      weight: 2,
      myScore: score,
      summaryVersion: 2,
    };
  };
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    placeId: 'place-1',
    authenticated: true,
    canRate: true,
    locale: 'vi',
    submitRating,
    onSummaryChange: s => summaryChanges.push(s),
    onRated: s => ratedEvents.push(s),
  });

  await h.rate(3); // attempt 1 -> 503
  assert.equal(submitted.length, 1);
  assert.equal(h.alerts().length, 1);

  await h.rate(3); // attempt 2 -> reuses key, gets IDEMPOTENCY_KEY_REUSED
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].idempotencyKey, submitted[0].idempotencyKey, 'transient retry reuses Idempotency-Key');

  await h.rate(3); // attempt 3 -> rotated key, succeeds
  assert.equal(submitted.length, 3);
  assert.notEqual(submitted[2].idempotencyKey, submitted[1].idempotencyKey, 'IDEMPOTENCY_KEY_REUSED rotates key');
  assert.equal(ratedEvents.length, 1);
  assert.equal(ratedEvents[0].reviewScore, 4);
  assert.equal(summaryChanges.at(-1)?.myScore, 3);
  assert.equal(h.starButtons().find(s => Number(s.props['data-community-rate-score']) === 3)?.props['aria-pressed'], 'true');
});

test('inline onSummaryChange does not trigger repeat fetches and surfaces localized SELF_RATING_NOT_ALLOWED / REVIEW_NOT_RATEABLE alerts', async () => {
  const h = ratingHarness({
    request: async (path, options) => {
      if (path === '/api/reviews/rev-1/rating-summary') {
        return { reviewId: 'rev-1', authorScore: 5, communityCount: 0, communityAverage: null, reviewScore: 5, weight: 1, myScore: null, summaryVersion: 1 };
      }
      if (path === '/api/reviews/rev-1/community-rating' && options?.method === 'PUT') {
        throw new ApiError('raw english', 403, 'SELF_RATING_NOT_ALLOWED');
      }
      return null;
    },
  });
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    authenticated: true,
    canRate: true,
    locale: 'en',
    onSummaryChange: () => {},
  });
  // Re-render with a fresh inline callback reference
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    authenticated: true,
    canRate: true,
    locale: 'en',
    onSummaryChange: () => {},
  });
  assert.equal(
    h.calls.filter(([path]) => path === '/api/reviews/rev-1/rating-summary').length,
    1,
    'inline onSummaryChange must not trigger repeat summary fetches',
  );

  await h.rate(5);
  assert.equal(h.alerts().length, 1);
  assert.match(h.alerts()[0], /own review/i);
});

test('PR108-2: unkeyed reviewId prop change resets stale summary/alert/key and ignores late PUT completions', async () => {
  const submitted = [];
  const summaryChanges = [];
  const ratedEvents = [];
  let resolveDeferredPut;
  const h = ratingHarness({
    request: async path => {
      if (path === '/api/reviews/rev-1/rating-summary') {
        return { reviewId: 'rev-1', authorScore: 5, communityCount: 4, communityAverage: 4, reviewScore: 4.5, weight: 3.32, myScore: 5, summaryVersion: 2 };
      }
      if (path === '/api/reviews/rev-2/rating-summary') {
        throw new ApiError('unavailable', 404);
      }
      if (path === '/api/reviews/rev-3/rating-summary') {
        return { reviewId: 'rev-3', authorScore: 1, communityCount: 1, communityAverage: 1, reviewScore: 1, weight: 2, myScore: null, summaryVersion: 1 };
      }
      return null;
    },
  });

  const submitRating = async (reviewId, score, idempotencyKey) => {
    submitted.push({ reviewId, score, idempotencyKey });
    if (reviewId === 'rev-1') throw new ApiError('temporary', 503);
    return new Promise(resolve => {
      resolveDeferredPut = () =>
        resolve({
          reviewId,
          authorScore: 2,
          communityCount: 1,
          communityAverage: score,
          reviewScore: (2 + score) / 2,
          weight: 2,
          myScore: score,
          summaryVersion: 2,
        });
    });
  };

  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    authenticated: true,
    canRate: true,
    locale: 'en',
    submitRating,
    onSummaryChange: s => summaryChanges.push(s),
    onRated: s => ratedEvents.push(s),
  });
  await h.rate(3);
  assert.equal(h.alerts().length, 1);

  // Switch unkeyed reviewId from rev-1 -> rev-2 (404 summary falls back cleanly to authorScore=2, n=0)
  await h.renderAndFlush({
    reviewId: 'rev-2',
    authorScore: 2,
    authenticated: true,
    canRate: true,
    locale: 'en',
    submitRating,
    onSummaryChange: s => summaryChanges.push(s),
    onRated: s => ratedEvents.push(s),
  });
  assert.equal(h.alerts().length, 0, 'stale error alert from rev-1 must clear immediately on rev-2');
  assert.match(h.allText(), /2(?:\.0)?\s*\/5/);
  assert.doesNotMatch(h.allText(), /n=\s*\d|Trọng số|Weight/i);
  assert.doesNotMatch(h.allText(), /4\.5\s*\/5/);
  assert.equal(
    h.starButtons().find(s => Number(s.props['data-community-rate-score']) === 5)?.props['aria-pressed'],
    'false',
    'stale myScore=5 from rev-1 must not appear on rev-2',
  );

  // Start in-flight PUT for rev-2 with score 3: must generate a fresh Idempotency-Key (never rev-1's key)
  const star3 = h.starButtons().find(s => Number(s.props['data-community-rate-score']) === 3);
  star3.props.onClick({ currentTarget: { focus() {} } });
  h.render();
  await h.confirm();
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].reviewId, 'rev-2');
  assert.notEqual(submitted[1].idempotencyKey, submitted[0].idempotencyKey, 'rev-2 must not reuse rev-1 Idempotency-Key');

  // Switch to rev-3 BEFORE rev-2's in-flight PUT settles
  await h.renderAndFlush({
    reviewId: 'rev-3',
    authorScore: 1,
    authenticated: true,
    canRate: true,
    locale: 'en',
    submitRating,
    onSummaryChange: s => summaryChanges.push(s),
    onRated: s => ratedEvents.push(s),
  });
  const countBeforeLateSettle = summaryChanges.length;
  resolveDeferredPut();
  for (let i = 0; i < 30; i++) await Promise.resolve();
  h.render();

  assert.equal(ratedEvents.length, 0, 'late rev-2 completion must not fire onRated when rev-3 is active');
  assert.equal(summaryChanges.length, countBeforeLateSettle, 'late rev-2 completion must not fire onSummaryChange when rev-3 is active');
  assert.match(h.allText(), /1(?:\.0)?\s*\/5/);
  assert.doesNotMatch(h.allText(), /2\.5\s*\/5/);
});

test('SE214-43 Task 12: actingFanpageId forces read-only mode, resets stale myScore, attaches query param, and orders statusHint', async () => {
  let putCalled = false;
  const h = ratingHarness({
    request: async (path, options) => {
      if (options?.method === 'PUT') {
        putCalled = true;
      }
      if (path === '/api/reviews/rev-1/rating-summary') {
        return {
          reviewId: 'rev-1',
          authorScore: 5,
          communityCount: 2,
          communityAverage: 4,
          reviewScore: 4.3,
          weight: 2.5,
          myScore: 4,
          summaryVersion: 3,
        };
      }
      if (path === '/api/reviews/rev-1/rating-summary?actingFanpageId=pg-1') {
        return {
          reviewId: 'rev-1',
          authorScore: 5,
          communityCount: 2,
          communityAverage: 4,
          reviewScore: 4.3,
          weight: 2.5,
          myScore: null,
          summaryVersion: 3,
        };
      }
      return null;
    },
  });

  // 1. Personal mode shows myScore=4 pressed and allows rating
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    authenticated: true,
    canRate: true,
    locale: 'en',
  });
  assert.equal(h.calls[0][0], '/api/reviews/rev-1/rating-summary');
  assert.equal(
    h.starButtons().find(s => Number(s.props['data-community-rate-score']) === 4)?.props['aria-pressed'],
    'true',
  );

  // 2. Switch to actingFanpageId with whitespace + own=true: fetches ?actingFanpageId=pg-1, removes star buttons, prefers fanpageModeHint over own
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    own: true,
    authenticated: true,
    canRate: true,
    actingFanpageId: '  pg-1  ',
    fanpageModeHint: 'Official Fanpage mode cannot submit community ratings.',
    locale: 'en',
  });
  const fanpageCall = h.calls.find(([path]) => path === '/api/reviews/rev-1/rating-summary?actingFanpageId=pg-1');
  assert.ok(fanpageCall, 'Attaches normalized actingFanpageId query param');
  assert.equal(fanpageCall[1]?.anonymous, false);
  assert.equal(h.starButtons().length, 0, 'Zero interactive star buttons in Fanpage mode');
  assert.doesNotMatch(h.allText(), /Your rating:\s*4\/5/, 'Switching into Fanpage mode clears stale Personal myScore');
  assert.match(h.allText(), /Official Fanpage mode cannot submit community ratings/, 'fanpageModeHint takes precedence over own');
  assert.equal(putCalled, false, 'No PUT triggered in read-only Fanpage mode');

  // 3. placeClosed takes precedence over fanpageModeHint (Nit #2)
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    own: true,
    authenticated: true,
    canRate: true,
    placeClosed: true,
    actingFanpageId: 'pg-1',
    fanpageModeHint: 'Official Fanpage mode cannot submit community ratings.',
    locale: 'en',
  });
  assert.doesNotMatch(h.allText(), /Official Fanpage mode cannot submit community ratings/);
  assert.ok(h.allText().includes(i18n.translate('en', 'rating.closedDisabled')));

  // 4. Switching back to Personal mode refetches summary without actingFanpageId and restores myScore=4
  await h.renderAndFlush({
    reviewId: 'rev-1',
    authorScore: 5,
    authenticated: true,
    canRate: true,
    locale: 'en',
  });
  assert.equal(
    h.calls.filter(([path]) => path === '/api/reviews/rev-1/rating-summary').length,
    2,
    'Switching back to Personal mode refetches personal rating summary',
  );
  assert.equal(
    h.starButtons().find(s => Number(s.props['data-community-rate-score']) === 4)?.props['aria-pressed'],
    'true',
  );
});

test('SE214-43 AC3: actingFanpageId omits rating buttons on rateable non-own reviews', async () => {
  let putCalled = false;
  const h = ratingHarness({
    request: async (path, options) => {
      if (options?.method === 'PUT') putCalled = true;
      if (path === '/api/reviews/rev-non-own/rating-summary?actingFanpageId=pg-1') {
        return {
          reviewId: 'rev-non-own',
          authorScore: 4,
          communityCount: 1,
          communityAverage: 5,
          reviewScore: 4.5,
          weight: 2,
          myScore: null,
          summaryVersion: 2,
        };
      }
      return null;
    },
  });

  await h.renderAndFlush({
    reviewId: 'rev-non-own',
    authorScore: 4,
    own: false,
    authenticated: true,
    canRate: true,
    placeClosed: false,
    actingFanpageId: 'pg-1',
    fanpageModeHint: 'Official Fanpage mode cannot submit community ratings.',
    locale: 'en',
  });

  assert.equal(
    h.starButtons().length,
    0,
    'AC3: actingFanpageId alone must suppress rating buttons when own=false and canRate=true',
  );
  assert.match(h.allText(), /Official Fanpage mode cannot submit community ratings/);
  assert.equal(putCalled, false, 'No community rating PUT request in Fanpage mode');
});

const rateableSummary = { reviewId: 'rev-1', authorScore: 5, communityCount: 1, communityAverage: 4, reviewScore: 4.5, weight: 2, myScore: 4, summaryVersion: 3 };
const baseProps = { reviewId: 'rev-1', authorScore: 5, placeId: 'place-1', placeName: 'Cà phê Roastery', authenticated: true, canRate: true, locale: 'vi' };

test('#275: choosing or changing stars only opens the dialog with place name, selected and previous score and sends nothing', async () => {
  const submitted = [];
  const h = ratingHarness({ request: async () => rateableSummary });
  const props = { ...baseProps, submitRating: async (...args) => { submitted.push(args); return rateableSummary; } };
  await h.renderAndFlush(props);
  assert.equal(h.dialogOpen(), false);
  await h.clickStar(2);
  assert.equal(h.dialogOpen(), true);
  assert.match(h.allText(), /Cà phê Roastery/);
  assert.match(h.byTestId('rating-confirm-selected') && textOfNode(h.byTestId('rating-confirm-selected')), /2\/5/);
  assert.match(textOfNode(h.byTestId('rating-confirm-previous')), /4\/5/);
  await h.pickInDialog(5);
  assert.match(textOfNode(h.byTestId('rating-confirm-selected')), /5\/5/);
  assert.equal(submitted.length, 0);
  assert.equal(h.calls.filter(([, o]) => o?.method === 'PUT').length, 0);
});

test('#275: cancel, close and confirming the saved score send nothing and keep the displayed score', async () => {
  const submitted = [];
  const h = ratingHarness({ request: async () => rateableSummary });
  const props = { ...baseProps, placeName: undefined, submitRating: async (...args) => { submitted.push(args); return rateableSummary; } };
  await h.renderAndFlush(props);
  await h.clickStar(1);
  await h.cancel();
  assert.equal(h.dialogOpen(), false);
  await h.clickStar(2);
  const root = h.dialogRoot();
  root.props.onOpenChange(false);
  await h.renderAndFlush(props);
  assert.equal(h.dialogOpen(), false);
  await h.clickStar(4); // same as saved myScore
  assert.match(h.allText(), /Điểm đã lưu/);
  assert.match(h.allText(), /địa điểm này/, 'neutral fallback when place name unknown');
  await h.confirm();
  assert.equal(h.dialogOpen(), false);
  assert.equal(submitted.length, 0);
  assert.match(h.allText(), /4\.5\/5|4\.5 \/5|4\.5\s*\/5/);
  assert.equal(h.starButtons().find(s => Number(s.props['data-community-rate-score']) === 4).props['aria-pressed'], 'true');
});

test('#275: double click on Confirm sends one PUT; dialog cannot close while pending; failure keeps dialog, shows one error and retry reuses the key', async () => {
  const submitted = [];
  let release;
  let fail = true;
  const h = ratingHarness({ request: async () => rateableSummary });
  const props = {
    ...baseProps,
    submitRating: (reviewId, score, key) => {
      submitted.push({ score, key });
      return new Promise((resolve, reject) => {
        release = () => (fail ? reject(new ApiError('slow down', 429)) : resolve({ ...rateableSummary, myScore: score, communityCount: 1 }));
      });
    },
  };
  await h.renderAndFlush(props);
  await h.clickStar(5);
  const submit = h.byTestId('rating-confirm-submit');
  submit.props.onClick();
  submit.props.onClick();
  await h.renderAndFlush(props);
  assert.equal(submitted.length, 1);
  assert.equal(h.byTestId('rating-confirm-submit').props.disabled, true);
  h.dialogRoot().props.onOpenChange(false);
  await h.renderAndFlush(props);
  assert.equal(h.dialogOpen(), true, 'cannot close while submitting');
  release();
  await h.renderAndFlush(props);
  assert.equal(h.dialogOpen(), true, 'failure keeps dialog open');
  assert.equal(h.alerts().length, 1);
  assert.match(h.alerts()[0], /quá nhanh|hơi nhanh/);
  assert.match(h.allText(), /4\.5\s*\/5/, 'saved score unchanged after failure');
  // identical retry reuses the key; no automatic resend happened
  fail = false;
  await h.confirm();
  assert.equal(submitted.length, 2);
  assert.equal(submitted[1].key, submitted[0].key);
  release();
  await h.renderAndFlush(props);
  assert.equal(h.dialogOpen(), false);
  // changing the score in the dialog after a failure gets a fresh key
  await h.clickStar(2);
  await h.confirm();
  assert.equal(submitted.length, 3);
  assert.notEqual(submitted[2].key, submitted[1].key);
});

test('#275: dialog becomes inert when permission or review changes', async () => {
  const h = ratingHarness({ request: async () => rateableSummary });
  await h.renderAndFlush(baseProps);
  await h.clickStar(3);
  assert.equal(h.dialogOpen(), true);
  await h.renderAndFlush({ ...baseProps, canRate: false });
  assert.equal(h.dialogOpen(), false);
  await h.renderAndFlush(baseProps);
  assert.equal(h.dialogOpen(), false, 'does not reopen after permission returns');
  await h.clickStar(3);
  await h.renderAndFlush({ ...baseProps, reviewId: 'rev-2' });
  assert.equal(h.dialogOpen(), false);
});

test('#275: delayed rating-summary blocks confirm until previous score is known so re-picking saved 4/5 sends zero PUT', async () => {
  const submitted = [];
  let resolveSummary;
  const h = ratingHarness({
    request: path => {
      if (path === '/api/reviews/rev-1/rating-summary') {
        return new Promise(resolve => {
          resolveSummary = () => resolve(rateableSummary);
        });
      }
      return null;
    },
  });
  const props = {
    ...baseProps,
    submitRating: async (...args) => {
      submitted.push(args);
      return { ...rateableSummary, myScore: args[1] };
    },
  };
  h.render(props);
  // Click star 4 while GET /rating-summary is still in flight
  await h.clickStar(4);
  assert.equal(h.dialogOpen(), true);
  assert.ok(h.byTestId('rating-confirm-loading'), 'shows loading status while checking saved rating');
  assert.equal(h.byTestId('rating-confirm-submit').props.disabled, true, 'Confirm stays disabled until GET settles');
  await h.confirm();
  assert.equal(submitted.length, 0, 'forced Confirm while GET pending must send zero PUT');
  assert.equal(h.dialogOpen(), true, 'dialog stays open while waiting for GET');

  // Now GET settles with saved myScore: 4
  resolveSummary();
  await h.renderAndFlush(props);
  assert.equal(h.byTestId('rating-confirm-loading'), undefined);
  assert.equal(h.byTestId('rating-confirm-submit').props.disabled, false);
  assert.match(textOfNode(h.byTestId('rating-confirm-previous')), /4\/5/);
  assert.match(h.allText(), /không có gì thay đổi|nothing will change/i);

  // Confirming saved score 4 closes dialog without sending PUT
  await h.confirm();
  assert.equal(h.dialogOpen(), false);
  assert.equal(submitted.length, 0, 'confirming saved 4/5 after delayed GET must send zero PUT');

  // Changing to 5 and confirming sends exactly 1 PUT
  await h.clickStar(5);
  await h.confirm();
  assert.equal(submitted.length, 1);
  assert.equal(submitted[0][1], 5);
});

test('#275: failed rating-summary (500) blocks confirm, offers retry in dialog, and recovers saved score', async () => {
  const submitted = [];
  let getCount = 0;
  const h = ratingHarness({
    request: async path => {
      if (path === '/api/reviews/rev-1/rating-summary') {
        getCount++;
        if (getCount === 1) throw new ApiError('upstream down', 500);
        return rateableSummary;
      }
      return null;
    },
  });
  const props = {
    ...baseProps,
    submitRating: async (...args) => {
      submitted.push(args);
      return { ...rateableSummary, myScore: args[1] };
    },
  };
  await h.renderAndFlush(props);
  assert.equal(getCount, 1);
  assert.equal(h.alerts().length, 0, 'closed dialog does not spam feed alerts');

  // Open dialog after GET failed: error + Retry visible, Confirm disabled
  await h.clickStar(4);
  assert.equal(h.dialogOpen(), true);
  assert.ok(h.byTestId('rating-confirm-summary-error'), 'shows summary load error in dialog');
  assert.equal(h.alerts().length, 1);
  assert.equal(h.byTestId('rating-confirm-submit').props.disabled, true);
  await h.confirm();
  assert.equal(submitted.length, 0, 'Confirm blocked while summary load failed');

  // Retry GET inside dialog
  h.byTestId('rating-confirm-retry-summary').props.onClick();
  await h.renderAndFlush(props);
  assert.equal(getCount, 2, 'Retry triggers a fresh GET rating-summary');
  assert.equal(h.byTestId('rating-confirm-summary-error'), undefined);
  assert.equal(h.byTestId('rating-confirm-submit').props.disabled, false);
  assert.match(textOfNode(h.byTestId('rating-confirm-previous')), /4\/5/);

  // Confirming saved score 4 still sends zero PUT
  await h.confirm();
  assert.equal(h.dialogOpen(), false);
  assert.equal(submitted.length, 0);
});

test('#274: renders aggregated placeScore/placeReviewCount when provided and omits place tile when showPlaceScore is false', async () => {
  const h = ratingHarness({ request: async () => rateableSummary });
  await h.renderAndFlush({ ...baseProps, placeScore: 4.6, placeReviewCount: 12, showPlaceScore: true });
  const tile = h.byTestId('rating-place-score');
  assert.ok(tile, 'place score tile renders when showPlaceScore is true');
  assert.match(textOfNode(tile), /4\.6\s*\/5/);
  assert.match(textOfNode(tile), /12/);

  await h.renderAndFlush({ ...baseProps, showPlaceScore: false });
  assert.equal(h.byTestId('rating-place-score'), undefined, 'place score tile is hidden when showPlaceScore is false');
});


function textOfNode(node) {
  const parts = [];
  const walk = value => {
    if (typeof value === 'string' || typeof value === 'number') parts.push(String(value));
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') walk(value.props?.children);
  };
  walk(node?.props?.children);
  return parts.join(' ');
}
