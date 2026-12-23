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

function mountPromotionsPanel({
  page,
  officialPlace = null,
  isOwner = false,
  isManager = false,
  selfId = 'u-1',
  locale = 'en',
  apiImpl = {},
}) {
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

  const exports = {};
  runInNewContext(
    ts.transpileModule(readFileSync(new URL('../src/components/fanpage-promotions-panel.tsx', import.meta.url), 'utf8'), {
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
        if (name === 'lucide-react') return new Proxy({}, { get: (_, k) => String(k) });
        if (name === './social-provider' || name === '@/components/social-provider') {
          return { useSocial: () => ({ self: selfId ? { id: selfId } : null, locale, setLocale() {} }) };
        }
        if (name === '@/lib/i18n') return i18n;
        if (name === '@/lib/fanpage-contract') return contract;
        if (name === '@/lib/admin-dashboard-contract') return adminContract;
        if (name === '@/lib/fanpage-api') return apiImpl;
        if (name === './secure-media' || name === '@/components/secure-media') return { SecureImage: 'secure-img' };
        if (name === '@/components/ui/button' || name === './ui/button') return { Button: 'button' };
        if (name === '@/components/ui/input' || name === './ui/input') return { Input: 'input' };
        if (name === '@/components/ui/textarea' || name === './ui/textarea') return { Textarea: 'textarea' };
        return new Proxy({}, { get: (_, k) => k });
      },
    },
  );

  return {
    async render(overrides = {}) {
      cursor = 0;
      const tree = exports.FanpagePromotionsPanel({
        page: overrides.page ?? page,
        officialPlace: overrides.officialPlace ?? officialPlace,
        isOwner: overrides.isOwner ?? isOwner,
        isManager: overrides.isManager ?? isManager,
        onOpenVerification: overrides.onOpenVerification,
      });
      for (const run of pendingEffects.splice(0)) run();
      await tick();
      cursor = 0;
      const nextTree = exports.FanpagePromotionsPanel({
        page: overrides.page ?? page,
        officialPlace: overrides.officialPlace ?? officialPlace,
        isOwner: overrides.isOwner ?? isOwner,
        isManager: overrides.isManager ?? isManager,
        onOpenVerification: overrides.onOpenVerification,
      });
      return { tree: nextTree, nodes: flatten(nextTree) };
    },
  };
}

const verifiedPage = {
  id: 'fp-1',
  name: 'Roastery Official',
  category: 'cafe',
  description: null,
  avatarUrl: null,
  coverUrl: null,
  ownerId: 'u-owner',
  followerCount: 12,
  verified: true,
  officialPlaceId: 'pl-1',
  verifiedAt: '2026-12-01T00:00:00Z',
  createdAt: '2026-12-01T00:00:00Z',
};

const unverifiedPage = {
  ...verifiedPage,
  id: 'fp-unverified',
  verified: false,
  officialPlaceId: null,
};

function sampleItem(overrides = {}) {
  return {
    id: 'pr-1',
    fanpageId: 'fp-1',
    fanpageName: 'Roastery Official',
    placeId: 'pl-1',
    type: 'PROMOTION',
    title: 'Weekend Special',
    summary: 'Fresh pour-over flights',
    audience: 'PUBLIC',
    status: 'ACTIVE',
    media: [],
    startAt: '2026-12-01T08:00:00Z',
    endAt: '2026-12-10T20:00:00Z',
    ctaLabel: null,
    ctaUrl: null,
    discountLabel: null,
    voucherCode: null,
    offerTerms: null,
    maxRedemptions: null,
    eventStartAt: null,
    eventEndAt: null,
    eventLocationNote: null,
    eventCapacity: null,
    createdBy: 'u-owner',
    updatedBy: 'u-owner',
    moderationReason: null,
    moderatedAt: null,
    publishedAt: '2026-12-01T08:00:00Z',
    createdAt: '2026-12-01T07:00:00Z',
    updatedAt: '2026-12-01T08:00:00Z',
    version: 1,
    ...overrides,
  };
}

test('Unverified Fanpage renders promoUnverifiedNotice and never renders create/edit composer even for OWNER', async () => {
  let verifyClicks = 0;
  let listCalled = 0;
  const panel = mountPromotionsPanel({
    page: unverifiedPage,
    isOwner: true,
    isManager: true,
    selfId: 'u-owner',
    apiImpl: {
      listFanpagePromotions: async () => {
        listCalled++;
        return { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, last: true };
      },
    },
  });

  const view = await panel.render({ onOpenVerification: () => { verifyClicks++; } });
  assert.equal(listCalled, 0, 'unverified page skips protected promotion fetch');
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-unverified'));
  assert.match(textOf(view.tree), /Only verified branch Fanpages/);
  assert.equal(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-composer'), false);
  const shortcut = view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-verify-shortcut');
  assert.ok(shortcut, 'OWNER gets direct verification shortcut');
  shortcut.props.onClick();
  assert.equal(verifyClicks, 1);
});

test('Verified Fanpage manager sees composer with conditional OFFER/EVENT fields and lifecycle buttons', async () => {
  const transitionCalls = [];
  const deletedCalls = [];
  const items = [
    sampleItem({ id: 'pr-draft', status: 'DRAFT', title: 'Draft Promo' }),
    sampleItem({ id: 'pr-active', status: 'ACTIVE', type: 'OFFER', discountLabel: '20% OFF', voucherCode: 'VIP20' }),
    sampleItem({ id: 'pr-paused', status: 'PAUSED', type: 'EVENT', eventStartAt: '2026-12-05T19:00:00Z', eventEndAt: '2026-12-05T21:00:00Z' }),
    sampleItem({ id: 'pr-removed', status: 'REMOVED', moderationReason: 'SPAM' }),
  ];

  const panel = mountPromotionsPanel({
    page: verifiedPage,
    isOwner: true,
    isManager: true,
    selfId: 'u-owner',
    apiImpl: {
      listFanpagePromotions: async () => ({ content: items, page: 0, size: 20, totalElements: items.length, totalPages: 1, last: true }),
      transitionFanpagePromotionStatus: async (fpId, id, action) => {
        transitionCalls.push({ fpId, id, action });
        return sampleItem({ id, status: 'PAUSED' });
      },
      deleteFanpagePromotion: async (fpId, id) => {
        deletedCalls.push({ fpId, id });
      },
    },
  });

  let view = await panel.render();
  const toggleBtn = view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-toggle-composer');
  assert.ok(toggleBtn);
  toggleBtn.props.onClick();
  view = await panel.render();

  const composer = view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-composer');
  assert.ok(composer, 'composer opens for verified manager');
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-type-select'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-audience-select'));

  // Switch type to OFFER -> discountLabel & voucherCode appear
  const typeSelect = view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-type-select');
  typeSelect.props.onChange({ target: { value: 'OFFER' } });
  view = await panel.render();
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-discount-input'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-voucher-input'));

  // Switch type to EVENT -> eventStartAt, eventEndAt, eventLocationNote appear
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-type-select').props.onChange({ target: { value: 'EVENT' } });
  view = await panel.render();
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-event-start-input'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-event-end-input'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-event-location-input'));

  // Lifecycle buttons & moderation notice
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-publish-pr-draft'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-delete-pr-draft'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-pause-pr-active'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-resume-pr-paused'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-end-pr-active'));
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-removed-badge-pr-removed'));

  view.nodes.find(n => n.props?.['data-testid'] === 'promo-pause-pr-active').props.onClick();
  await tick();
  assert.deepEqual(transitionCalls[0], { fpId: 'fp-1', id: 'pr-active', action: 'PAUSE' });

  view.nodes.find(n => n.props?.['data-testid'] === 'promo-delete-pr-draft').props.onClick();
  await tick();
  assert.deepEqual(deletedCalls[0], { fpId: 'fp-1', id: 'pr-draft' });
});

test('Non-manager sees no composer/lifecycle controls, sees followers-only badge, and authenticated non-manager can report', async () => {
  const reports = [];
  const items = [
    sampleItem({ id: 'pr-fol', audience: 'FOLLOWERS_ONLY', type: 'OFFER', discountLabel: '15% OFF', voucherCode: 'FOL15' }),
  ];

  const viewer = mountPromotionsPanel({
    page: verifiedPage,
    isOwner: false,
    isManager: false,
    selfId: 'u-follower',
    apiImpl: {
      listFanpagePromotions: async () => ({ content: items, page: 0, size: 20, totalElements: 1, totalPages: 1, last: true }),
      reportFanpagePromotion: async (id, reason, note) => {
        reports.push({ id, reason, note });
        return { id: 'rep-1' };
      },
    },
  });

  let view = await viewer.render();
  assert.equal(view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-toggle-composer'), false);
  assert.equal(view.nodes.some(n => n.props?.['data-testid'] === 'promo-pause-pr-fol'), false);
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-followers-badge-pr-fol'));

  const reportBtn = view.nodes.find(n => n.props?.['data-testid'] === 'promo-report-btn-pr-fol');
  assert.ok(reportBtn);
  reportBtn.props.onClick();
  view = await viewer.render();
  const submitReport = view.nodes.find(n => n.props?.['data-testid'] === 'promo-report-submit-pr-fol');
  assert.ok(submitReport);
  submitReport.props.onClick();
  await tick();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, 'pr-fol');
});

test('Editing a DRAFT OFFER with endAt null succeeds via Save changes without false publishNow error', async () => {
  const updateCalls = [];
  const draftOffer = sampleItem({
    id: 'pr-draft-offer',
    type: 'OFFER',
    status: 'DRAFT',
    title: 'Draft Offer',
    summary: 'Save without endAt',
    discountLabel: '10% OFF',
    endAt: null,
    publishedAt: null,
  });
  let serverItems = [draftOffer];

  const panel = mountPromotionsPanel({
    page: verifiedPage,
    isOwner: true,
    isManager: true,
    selfId: 'u-owner',
    apiImpl: {
      listFanpagePromotions: async () => ({
        content: serverItems,
        page: 0,
        size: 20,
        totalElements: serverItems.length,
        totalPages: 1,
        last: true,
      }),
      updateFanpagePromotion: async (fpId, id, body) => {
        updateCalls.push({ fpId, id, body });
        const updated = { ...draftOffer, ...body, title: body.title ?? draftOffer.title };
        serverItems = [updated];
        return updated;
      },
    },
  });

  let view = await panel.render();
  const editBtn = view.nodes.find(n => n.props?.['data-testid'] === 'promo-edit-pr-draft-offer');
  assert.ok(editBtn);
  editBtn.props.onClick();
  view = await panel.render();

  const titleInput = view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-title-input');
  assert.ok(titleInput);
  titleInput.props.onChange({ target: { value: 'Draft Offer Updated' } });
  view = await panel.render();

  const form = view.nodes.find(n => n.type === 'form');
  assert.ok(form);
  await form.props.onSubmit({ preventDefault() {} });
  await tick();
  view = await panel.render();

  assert.equal(view.nodes.some(n => n.props?.role === 'alert'), false, 'should not raise publishNow validation error for DRAFT OFFER');
  assert.equal(updateCalls.length, 1);
  assert.equal(updateCalls[0].fpId, 'fp-1');
  assert.equal(updateCalls[0].id, 'pr-draft-offer');
  assert.equal(updateCalls[0].body.title, 'Draft Offer Updated');
  assert.equal(updateCalls[0].body.endAt, null);
  assert.equal('publishNow' in updateCalls[0].body, false);

  // Editing an ACTIVE OFFER with cleared endAt still enforces required endAt
  const activeOffer = sampleItem({
    id: 'pr-active-offer',
    type: 'OFFER',
    status: 'ACTIVE',
    title: 'Active Offer',
    summary: 'Published offer',
    discountLabel: '20% OFF',
    endAt: null,
  });
  const activePanel = mountPromotionsPanel({
    page: verifiedPage,
    isOwner: true,
    isManager: true,
    selfId: 'u-owner',
    apiImpl: {
      listFanpagePromotions: async () => ({
        content: [activeOffer],
        page: 0,
        size: 20,
        totalElements: 1,
        totalPages: 1,
        last: true,
      }),
      updateFanpagePromotion: async (fpId, id, body) => {
        updateCalls.push({ fpId, id, body });
        return activeOffer;
      },
    },
  });
  view = await activePanel.render();
  const editActiveBtn = view.nodes.find(n => n.props?.['data-testid'] === 'promo-edit-pr-active-offer');
  assert.ok(editActiveBtn);
  editActiveBtn.props.onClick();
  view = await activePanel.render();
  const activeForm = view.nodes.find(n => n.type === 'form');
  await activeForm.props.onSubmit({ preventDefault() {} });
  await tick();
  view = await activePanel.render();
  const alertNode = view.nodes.find(n => n.props?.role === 'alert');
  assert.ok(alertNode, 'editing ACTIVE OFFER without endAt still raises validation error');
  assert.match(textOf(alertNode), /End time is required/);
  assert.equal(updateCalls.length, 1);
});

test('Active type and status filters stay consistent after create, update, and status transition', async () => {
  let store = [
    sampleItem({ id: 'pr-draft', type: 'PROMOTION', status: 'DRAFT', title: 'Draft Notice', publishedAt: null }),
    sampleItem({ id: 'pr-offer', type: 'OFFER', status: 'ACTIVE', title: 'Active Offer', discountLabel: '10% OFF' }),
  ];
  const listQueries = [];

  const panel = mountPromotionsPanel({
    page: verifiedPage,
    isOwner: true,
    isManager: true,
    selfId: 'u-owner',
    apiImpl: {
      listFanpagePromotions: async (_fpId, opts) => {
        listQueries.push({ type: opts?.type, status: opts?.status });
        const filtered = store.filter(it =>
          (!opts?.type || it.type === opts.type) &&
          (!opts?.status || it.status === opts.status));
        return {
          content: filtered,
          page: 0,
          size: 20,
          totalElements: filtered.length,
          totalPages: filtered.length ? 1 : 0,
          last: true,
        };
      },
      transitionFanpagePromotionStatus: async (_fpId, id, action) => {
        const nextStatus = action === 'PUBLISH' ? 'ACTIVE' : action === 'PAUSE' ? 'PAUSED' : 'ENDED';
        store = store.map(it => (it.id === id ? { ...it, status: nextStatus } : it));
        return store.find(it => it.id === id);
      },
      createFanpagePromotion: async (_fpId, input) => {
        const created = sampleItem({
          id: 'pr-new-promo',
          type: input.type,
          status: input.publishNow ? 'ACTIVE' : 'DRAFT',
          title: input.title,
          summary: input.summary,
        });
        store = [created, ...store];
        return created;
      },
      updateFanpagePromotion: async (_fpId, id, patch) => {
        store = store.map(it => (it.id === id ? { ...it, title: patch.title ?? it.title } : it));
        return store.find(it => it.id === id);
      },
    },
  });

  // 1. Filter by DRAFT -> publish pr-draft -> it should disappear from DRAFT list
  let view = await panel.render();
  view.nodes.find(n => n.props?.['data-testid'] === 'promo-status-filter-DRAFT').props.onClick();
  view = await panel.render();
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-card-pr-draft'));

  await view.nodes.find(n => n.props?.['data-testid'] === 'promo-publish-pr-draft').props.onClick();
  await tick();
  view = await panel.render();
  assert.equal(
    view.nodes.some(n => n.props?.['data-testid'] === 'promo-card-pr-draft'),
    false,
    'transitioned ACTIVE item must not stay visible under DRAFT filter',
  );

  // 2. Filter by OFFER + ALL status -> create PROMOTION -> must not stay visible under OFFER filter
  view.nodes.find(n => n.props?.['data-testid'] === 'promo-status-filter-ALL').props.onClick();
  view.nodes.find(n => n.props?.['data-testid'] === 'promo-type-filter-OFFER').props.onClick();
  view = await panel.render();
  assert.ok(view.nodes.some(n => n.props?.['data-testid'] === 'promo-card-pr-offer'));

  // Edit existing pr-offer triggers reload too
  const queriesBeforeUpdate = listQueries.length;
  view.nodes.find(n => n.props?.['data-testid'] === 'promo-edit-pr-offer').props.onClick();
  view = await panel.render();
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-title-input').props.onChange({ target: { value: 'Offer Reloaded' } });
  view = await panel.render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();
  view = await panel.render();
  assert.ok(listQueries.length > queriesBeforeUpdate, 'update triggers list reload');
  assert.match(textOf(view.tree), /Offer Reloaded/);

  // Create PROMOTION while OFFER filter is active -> must not appear in OFFER list
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-toggle-composer').props.onClick();
  view = await panel.render();
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-title-input').props.onChange({ target: { value: 'New Promo Hidden' } });
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-summary-input').props.onChange({ target: { value: 'Summary' } });
  view = await panel.render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();
  view = await panel.render();
  assert.equal(
    view.nodes.some(n => n.props?.['data-testid'] === 'promo-card-pr-new-promo'),
    false,
    'newly created PROMOTION must not appear under active OFFER filter',
  );
});

test('Create form reuses Idempotency-Key on retry and regenerates key when payload changes', async () => {
  const keys = [];
  let failOnce = true;
  const panel = mountPromotionsPanel({
    page: verifiedPage,
    isOwner: true,
    isManager: true,
    selfId: 'u-owner',
    apiImpl: {
      listFanpagePromotions: async () => ({
        content: [],
        page: 0,
        size: 20,
        totalElements: 0,
        totalPages: 0,
        last: true,
      }),
      createFanpagePromotion: async (_fpId, input, idempotencyKey) => {
        keys.push(idempotencyKey);
        if (failOnce) {
          failOnce = false;
          throw new Error('Temporary failure');
        }
        return sampleItem({ id: `pr-${keys.length}`, title: input.title, summary: input.summary });
      },
    },
  });

  let view = await panel.render();
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-toggle-composer').props.onClick();
  view = await panel.render();
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-title-input').props.onChange({ target: { value: 'Retry Promo' } });
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-summary-input').props.onChange({ target: { value: 'Retry Summary' } });
  view = await panel.render();

  // First attempt fails -> retry with identical payload reuses same key
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();
  view = await panel.render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();
  view = await panel.render();

  assert.equal(keys.length, 2);
  assert.ok(keys[0]);
  assert.equal(keys[1], keys[0]);

  // Opening a fresh create form with edited payload generates a new key
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-toggle-composer').props.onClick();
  view = await panel.render();
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-title-input').props.onChange({ target: { value: 'Different Promo' } });
  view.nodes.find(n => n.props?.['data-testid'] === 'fanpage-promo-summary-input').props.onChange({ target: { value: 'Different Summary' } });
  view = await panel.render();
  await view.nodes.find(n => n.type === 'form').props.onSubmit({ preventDefault() {} });
  await tick();

  assert.equal(keys.length, 3);
  assert.notEqual(keys[2], keys[0]);
});

test('#229: Fanpage OWNER keeps promotion management controls and never sees Report even when isManager prop is false', async () => {
  const panel = mountPromotionsPanel({
    page: verifiedPage,
    isOwner: true,
    isManager: false,
    selfId: 'u-owner',
    apiImpl: {
      listFanpagePromotions: async () => ({
        content: [sampleItem({ id: 'pr-owner-1', status: 'ACTIVE', title: 'Owner Promo' })],
        page: 0,
        size: 20,
        totalElements: 1,
        totalPages: 1,
        last: true,
      }),
    },
  });

  const view = await panel.render();
  assert.ok(
    view.nodes.some(n => n.props?.['data-testid'] === 'fanpage-promo-toggle-composer'),
    'OWNER retains create-promotion button when isManager is false',
  );
  assert.ok(
    view.nodes.some(n => n.props?.['data-testid'] === 'promo-pause-pr-owner-1'),
    'OWNER retains lifecycle controls on own promotions',
  );
  assert.equal(
    view.nodes.some(n => n.props?.['data-testid'] === 'promo-report-pr-owner-1'),
    false,
    'OWNER must never see Report button on their own page promotion',
  );
});
