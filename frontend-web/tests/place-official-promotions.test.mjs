import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as i18n from '../src/lib/i18n.ts';
import * as contract from '../src/lib/fanpage-contract.ts';
import * as adminContract from '../src/lib/admin-dashboard-contract.ts';

const jsx = (type, props, key) => ({ type, props, key });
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

const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

function mountPlacePromotions({ items = [], authenticated = false, locale = 'vi', reportHandler }) {
  const slots = [];
  const pendingEffects = [];
  let cursor = 0;
  const hooks = {
    useRef: v => (slots[cursor++] ??= { current: v }),
    useState: init => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }];
    },
    useEffect: (cb, deps) => {
      const i = cursor++;
      const prev = slots[i];
      if (!prev || !deps || deps.some((d, idx) => !Object.is(d, prev.deps[idx]))) {
        slots[i] = { deps, cleanup: prev?.cleanup };
        pendingEffects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = cb(); });
      }
    },
  };

  const source = readFileSync(new URL('../src/components/place-official-promotions.tsx', import.meta.url), 'utf8');
  const exports = {};
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText,
    {
      exports,
      process: { env: {} },
      AbortController,
      setTimeout,
      clearTimeout,
      require: name => {
        if (name === 'react') return hooks;
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === 'next/link') return { __esModule: true, default: 'a' };
        if (name === 'lucide-react') return new Proxy({}, { get: (_, k) => String(k) });
        if (name === '@/lib/i18n') return i18n;
        if (name === '@/lib/fanpage-contract') return contract;
        if (name === '@/lib/admin-dashboard-contract') return adminContract;
        if (name === '@/lib/fanpage-api') {
          return {
            listPlacePromotions: async () => ({
              content: items,
              page: 0,
              size: 10,
              totalElements: items.length,
              totalPages: items.length ? 1 : 0,
              last: true,
            }),
            reportFanpagePromotion: reportHandler ?? (async () => ({ id: 'rep-1' })),
          };
        }
        if (name === './secure-media' || name === '@/components/secure-media') return { SecureImage: 'secure-img' };
        if (name === '@/components/ui/button' || name === './ui/button') return { Button: 'button' };
        return new Proxy({}, { get: (_, k) => k });
      },
    },
  );

  return {
    source,
    async render() {
      cursor = 0;
      const t1 = exports.PlaceOfficialPromotionsSection({
        placeId: 'pl-1',
        placeBusinessStatus: 'ACTIVE',
        authenticated,
        locale,
      });
      for (const run of pendingEffects.splice(0)) run();
      await tick();
      cursor = 0;
      const t2 = exports.PlaceOfficialPromotionsSection({
        placeId: 'pl-1',
        placeBusinessStatus: 'ACTIVE',
        authenticated,
        locale,
      });
      return { tree: t2, nodes: flatten(t2) };
    },
  };
}

test('PlaceOfficialPromotionsSection returns null when empty', async () => {
  const empty = mountPlacePromotions({ items: [], authenticated: false, locale: 'vi' });
  const view = await empty.render();
  assert.equal(view.tree, null);
});

test('PlaceOfficialPromotionsSection displays disclaimer badge, uses Tailwind-only styling, and excludes rating controls', async () => {
  const reported = [];
  const activeOffer = {
    id: 'pr-offer-1',
    fanpageId: 'fp-1',
    fanpageName: 'Roastery Official',
    placeId: 'pl-1',
    type: 'OFFER',
    title: 'Giảm 20% Cold Brew',
    summary: 'Ưu đãi dành cho khách ghé quán buổi sáng',
    audience: 'PUBLIC',
    status: 'ACTIVE',
    media: [{ mediaId: 'm-1', url: '/api/media/m-1/content/offer.png' }],
    startAt: '2026-12-01T00:00:00Z',
    endAt: '2026-12-10T00:00:00Z',
    ctaLabel: 'Đặt bàn',
    ctaUrl: 'https://example.test/book',
    discountLabel: 'Giảm 20%',
    voucherCode: 'COLD20',
    offerTerms: 'Áp dụng trước 11h',
    maxRedemptions: 100,
    eventStartAt: null,
    eventEndAt: null,
    eventLocationNote: null,
    eventCapacity: null,
    createdBy: null,
    updatedBy: null,
    moderationReason: null,
    moderatedAt: null,
    publishedAt: '2026-12-01T00:00:00Z',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    version: null,
  };

  const guestMounted = mountPlacePromotions({ items: [activeOffer], authenticated: false, locale: 'vi' });
  assert.equal(/fanpage\.css/.test(guestMounted.source), false);
  assert.equal(/\bfanpage-card\b|\bfanpage-badge\b|\bfanpage-wrap\b/.test(guestMounted.source), false);
  const guestView = await guestMounted.render();
  const guestText = textOf(guestView.tree);
  assert.match(guestText, /Ưu đãi & Sự kiện chính thức/);
  assert.match(guestText, /Không tham gia điểm đánh giá cộng đồng/);
  assert.equal(/authorScore|communityRating|ReviewCommunityRating/i.test(guestText + guestMounted.source), false);
  assert.equal(guestView.nodes.some(n => n.type === 'secure-img'), false, 'guest strips /api/media/ image');
  assert.equal(
    guestView.nodes.some(n => n.type === 'a' && String(n.props?.href ?? '').startsWith('/pages/')),
    false,
    'guest hides /pages/ fanpage link',
  );
  assert.equal(guestView.nodes.some(n => n.props?.['data-testid'] === 'place-promo-report-pr-offer-1'), false);

  const authMounted = mountPlacePromotions({
    items: [activeOffer],
    authenticated: true,
    locale: 'en',
    reportHandler: async (id, reason) => { reported.push({ id, reason }); },
  });
  let authView = await authMounted.render();
  const fanpageLink = authView.nodes.find(n => n.type === 'a' && n.props?.href === '/pages/fp-1');
  assert.ok(fanpageLink, 'authenticated viewer renders /pages/{fanpageId} link');
  assert.equal(fanpageLink.props?.style?.color, 'var(--accent-ink)', 'A-13: fanpage link uses var(--accent-ink)');
  const ctaLink = authView.nodes.find(n => n.type === 'a' && n.props?.href === 'https://example.test/book');
  assert.equal(ctaLink?.props?.style?.color, 'var(--accent-ink)', 'A-13: promo CTA link uses var(--accent-ink)');
  assert.equal(/color:\s*["']var\(--accent\)["']/.test(authMounted.source), false, 'A-13: zero var(--accent) text links remain');
  assert.ok(authView.nodes.some(n => n.type === 'secure-img'), 'authenticated viewer renders SecureImage');
  const reportTrigger = authView.nodes.find(n => n.props?.['data-testid'] === 'place-promo-report-pr-offer-1');
  assert.ok(reportTrigger);
  reportTrigger.props.onClick();
  authView = await authMounted.render();
  const reasonOptions = authView.nodes.filter(n => n.type === 'option');
  assert.equal(reasonOptions.length, adminContract.REPORT_REASONS.length);
  const misinfoOpt = reasonOptions.find(n => n.props?.value === 'MISINFORMATION');
  assert.equal(textOf(misinfoOpt), 'Misinformation');
  const confirmReport = authView.nodes.find(n => n.props?.['data-testid'] === 'place-promo-report-submit-pr-offer-1');
  confirmReport.props.onClick();
  await tick();
  assert.deepEqual(reported, [{ id: 'pr-offer-1', reason: 'MISINFORMATION' }]);
});

test('PlaceOfficialPromotionsSection surfaces localized error when report submission fails', async () => {
  const activeOffer = {
    id: 'pr-offer-err',
    fanpageId: 'fp-1',
    fanpageName: 'Roastery Official',
    placeId: 'pl-1',
    type: 'OFFER',
    title: 'Weekend Deal',
    summary: '20% off espresso',
    audience: 'PUBLIC',
    status: 'ACTIVE',
    media: [],
    startAt: '2026-12-01T00:00:00Z',
    endAt: '2026-12-10T00:00:00Z',
    ctaLabel: null,
    ctaUrl: null,
    discountLabel: '20%',
    voucherCode: null,
    offerTerms: null,
    maxRedemptions: null,
    eventStartAt: null,
    eventEndAt: null,
    eventLocationNote: null,
    eventCapacity: null,
    createdBy: null,
    updatedBy: null,
    moderationReason: null,
    moderatedAt: null,
    publishedAt: '2026-12-01T00:00:00Z',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    version: null,
  };

  for (const [locale, expected] of [
    ['vi', /Không thể gửi báo cáo/],
    ['en', /Could not submit.*report/i],
  ]) {
    const mounted = mountPlacePromotions({
      items: [activeOffer],
      authenticated: true,
      locale,
      reportHandler: async () => {
        throw new Error('Request failed');
      },
    });
    let view = await mounted.render();
    view.nodes.find(n => n.props?.['data-testid'] === 'place-promo-report-pr-offer-err').props.onClick();
    view = await mounted.render();
    view.nodes.find(n => n.props?.['data-testid'] === 'place-promo-report-submit-pr-offer-err').props.onClick();
    await tick();
    view = await mounted.render();

    const errorNode = view.nodes.find(
      n => n.props?.['data-testid'] === 'place-promo-report-error-pr-offer-err' && n.props?.role === 'alert',
    );
    assert.ok(errorNode, `${locale} report error alert should render`);
    assert.match(textOf(errorNode), expected);
    assert.doesNotMatch(textOf(view.tree), /Đã gửi báo cáo|Violation report submitted/);
  }
});
