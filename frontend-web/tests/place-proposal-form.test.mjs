import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { ApiError, SessionChangedError } from '../src/lib/api-client.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as proposalContract from '../src/lib/proposal-contract.ts';
import * as placePostContract from '../src/lib/place-post-contract.ts';
import * as uiError from '../src/lib/ui-error.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const A = { latitude: 10.75, longitude: 106.66 }, B = { latitude: 10.77, longitude: 106.69 };
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const copy = value => JSON.parse(JSON.stringify(value));
const proposal = (body = {}) => ({
  id: 'proposal-1',
  status: 'PENDING',
  name: 'Branch B',
  primaryCategoryId: 'cafe',
  secondaryCategoryIds: [],
  imageIds: ['media-1'],
  createdAt: '2026-11-22T00:00:00Z',
  ...body,
});
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function memoryStorage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    size: () => data.size,
  };
}

// Execute the production component's handlers with explicit React render boundaries.
function formHarness(
  respond,
  decode = async () => ({ width: 1, height: 1, close() {} }),
  { accountId = 'user-1', sessionStorage = memoryStorage(), nextUuid, locale = 'en', pickerControls = null } = {},
) {
  const slots = [], effects = [], calls = [], inputs = new Map(), createdUrls = [], openedComposerDrafts = [];
  let cursor = 0, nodes = [], uuidSeq = 0, version = 1, composerOpened = 0;
  let composerDraft = { text: '', attachments: [], audience: 'Public' };
  const hooks = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useCallback: fn => fn,
    useEffect: (callback, deps) => {
      const i = cursor++, old = slots[i];
      if (!old || deps.some((value, index) => !Object.is(value, old.deps[index]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = callback(); });
      }
    },
  };
  const api = {
    getVersion: () => version,
    getSession: () => (accountId ? { accountId } : null),
    async request(path, options = {}) {
      calls.push({ path, ...options });
      if (respond) { const result = await respond(path, options); if (result !== undefined) return result; }
      if (path.startsWith('/api/place-proposals/me')) return [];
      if (path === '/api/media/upload') return { id: 'media-1', url: '/api/media/media-1/content/tiny.png' };
      return proposal(options.body);
    },
  };
  const exports = {}, jsx = (type, props) => ({ type, props });
  const icon = name => `icon:${name}`;
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/place-proposal-form.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
    exports, Error, createImageBitmap: decode, setTimeout, clearTimeout,
    URL: { createObjectURL: file => { const url = 'blob:' + file.name; createdUrls.push(url); return url; }, revokeObjectURL() {} }, Uint8Array, FormData,
    window: { crypto: { randomUUID: nextUuid ?? (() => `draft-${++uuidSeq}`) }, sessionStorage },
    require: name => name === 'react' ? hooks
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name === 'next/link' ? { default: 'a' }
      : name === 'lucide-react' ? new Proxy({}, { get: (_, k) => icon(String(k)) })
      : name.includes('api-client') ? { api, ApiError, SessionChangedError }
      : name.includes('social-provider') ? {
          useSocial: () => ({
            locale,
            setLocale() {},
            setComposerDraft(updater) {
              composerDraft = typeof updater === 'function' ? updater(composerDraft) : updater;
              openedComposerDrafts.push(composerDraft);
            },
            openComposer() { composerOpened += 1; },
          }),
        }
      : name.includes('lib/i18n') ? i18n
      : name.includes('lib/ui-error') ? uiError
      : name.includes('proposal-contract') ? proposalContract
      : name.includes('place-post-contract') ? placePostContract
      : name.includes('ui/button') ? { Button: 'button' }
      : { ProposalLocationPicker: 'picker' },
  });
  function flatten(tree) { return Array.isArray(tree) ? tree.flatMap(flatten) : tree && typeof tree === 'object' ? [tree, ...flatten(tree.props?.children)] : []; }
  const h = {
    calls,
    writeCalls: () => calls.filter(c => c.method === 'POST'),
    createdUrls,
    sessionStorage,
    openedComposerDrafts,
    get composerOpened() { return composerOpened; },
    changeIdentity() { version++; },
    close() { for (const slot of slots) slot?.cleanup?.(); },
    render() {
      cursor = 0; nodes = flatten(exports.PlaceProposalForm());
      for (const node of nodes.filter(node => node.type === 'input')) {
        const input = inputs.get(node.props.name) ?? { value: '', files: [] };
        inputs.set(node.props.name, input);
        if (node.props.ref) node.props.ref.current = input;
      }
      const pickerNode = nodes.find(node => node.type === 'picker');
      if (pickerNode?.props?.controlsRef && pickerControls) {
        pickerNode.props.controlsRef.current = pickerControls;
      }
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    node: predicate => nodes.find(predicate),
    nodes: predicate => nodes.filter(predicate),
    set(name, value) {
      nodes.find(node => (node.type === 'input' || node.type === 'select') && node.props.name === name).props.onChange({ target: { value } });
      h.render();
    },
    select(file) { const input = inputs.get('image'); input.files = file ? [file] : []; input.value = file?.name ?? ''; return nodes.find(node => node.props?.name === 'image').props.onChange({ currentTarget: input }); },
    pin(point) { nodes.find(node => node.type === 'picker').props.onChange(point); },
    setPickerReady() {
      nodes.find(node => node.type === 'picker').props.onStatusChange({ phase: 'ready', message: 'Ready' });
      h.render();
    },
    reverseGeocode(addr, point) {
      nodes.find(node => node.type === 'picker').props.onReverseGeocode(addr, point);
      h.render();
    },
    submit() { return nodes.find(node => node.type === 'form').props.onSubmit({ preventDefault() {} }); },
    text(role) { return nodes.filter(node => node.props?.role === role).map(node => node.props.children).join(' '); },
    async fill({ address = 'Street address for B' } = {}) {
      h.set('name', 'Branch B'); h.set('primaryCategoryId', 'cafe'); h.set('address', address);
      h.select(new File([PNG], 'tiny.png', { type: 'image/png' })); await tick(); h.render();
    },
  };
  h.render(); h.render(); return h;
}

test('form submits the latest B pin with flat payload, POST upload purpose, Idempotency-Key, and local preview', async () => {
  const h = formHarness();
  const options = h.nodes(node => node.type === 'option').map(node => node.props.value);
  assert.deepEqual(options, ['', 'cafe', 'restaurant-food', 'fashion-store']);
  await h.fill(); h.pin(A); h.render();
  assert.equal(h.node(node => node.type === 'img').props.src, 'blob:tiny.png');
  h.pin(B); await h.submit();
  const upload = h.calls.find(call => call.path === '/api/media/upload');
  assert.equal(upload.body.get('purpose'), 'POST');
  const create = h.calls.find(call => call.path === '/api/place-proposals');
  assert.equal(create.headers['Idempotency-Key'], 'draft-1');
  assert.deepEqual(copy(create.body), {
    name: 'Branch B',
    primaryCategoryId: 'cafe',
    imageIds: ['media-1'],
    address: 'Street address for B',
    latitude: B.latitude,
    longitude: B.longitude,
  });
  assert.equal(h.calls.some(call => call.path.includes('/mine')), false);
});

test('pin-only omits address and address-only omits latitude and longitude', async () => {
  const pinOnly = formHarness();
  await pinOnly.fill({ address: '' }); pinOnly.pin({ latitude: 12, longitude: 34 }); pinOnly.render();
  await pinOnly.submit();
  const pinBody = copy(pinOnly.calls.find(call => call.path === '/api/place-proposals').body);
  assert.equal('address' in pinBody, false);
  assert.equal(pinBody.latitude, 12);
  assert.equal(pinBody.longitude, 34);

  const addrOnly = formHarness();
  await addrOnly.fill({ address: '42 Sample Road' });
  await addrOnly.submit();
  const addrBody = copy(addrOnly.calls.find(call => call.path === '/api/place-proposals').body);
  assert.equal(addrBody.address, '42 Sample Road');
  assert.equal('latitude' in addrBody, false);
  assert.equal('longitude' in addrBody, false);
});

test('preview img always uses local ObjectURL even after upload succeeds and create fails', async () => {
  const h = formHarness(path => {
    if (path === '/api/place-proposals') throw new ApiError('Server error', 502);
  });
  await h.fill(); h.pin(B); h.render();
  await h.submit(); h.render();
  assert.equal(h.node(node => node.type === 'img').props.src, 'blob:tiny.png');
});

for (const [name, result] of [
  ['gateway 502', () => { throw new ApiError('Gateway timeout', 502); }],
  ['network loss', () => { throw new ApiError('offline', 0); }],
  ['successful status with unreadable JSON', () => { throw new ApiError('invalid JSON', 201); }],
  ['successful envelope without DTO', () => null],
  ['malformed DTO', () => ({})],
  ['incomplete identity-only DTO', () => ({ id: 'partial', status: 'PENDING' })],
  ['swapped axes DTO', body => proposal({ ...body, latitude: body.longitude, longitude: body.latitude })],
  ['mismatched name DTO', body => proposal({ ...body, name: 'Different place' })],
]) {
  test(name + ' freezes draft and replays identical POST with exact Idempotency-Key until 201 confirms', async () => {
    let creates = 0;
    const h = formHarness((path, options) => {
      if (path === '/api/place-proposals' && ++creates === 1) return result(options.body);
    });
    await h.fill(); h.pin(B); h.render(); await h.submit(); h.render();
    assert.match(h.text('alert'), /draft is preserved/);
    assert.match(h.text('status'), /temporarily locked/);
    for (const field of ['name', 'primaryCategoryId', 'address', 'image']) {
      assert.equal(h.node(node => node.props?.name === field).props.disabled, true, field + ' must be locked');
    }
    await h.submit(); h.render();
    assert.equal(h.calls.filter(call => call.path === '/api/media/upload').length, 1);
    assert.equal(h.calls.some(call => call.path.includes('/mine')), false);
    const requests = h.calls.filter(call => call.path === '/api/place-proposals');
    assert.equal(requests.length, 2);
    assert.equal(requests[1].headers['Idempotency-Key'], requests[0].headers['Idempotency-Key']);
    assert.deepEqual(copy(requests[1].body), copy(requests[0].body));
    assert.equal(h.node(node => node.props?.name === 'name').props.value, '');
    assert.equal(h.node(node => node.type === 'picker').props.value, null);
    assert.match(h.text('status'), /Proposal submitted/);
  });
}

for (const replayStatus of [409, 408, 429, 503]) {
  test(`replay ${replayStatus} cannot unlock an earlier unknown create or change its frozen body/key`, async () => {
    let creates = 0;
    const h = formHarness(path => {
      if (path === '/api/place-proposals') {
        if (++creates === 1) throw new ApiError('Unknown original result', 502);
        if (creates === 2) throw new ApiError(`Replay unresolved ${replayStatus}`, replayStatus);
      }
    });
    await h.fill(); h.pin(B); h.render(); await h.submit(); h.render();
    await h.submit(); h.render();
    assert.match(h.text('status'), /temporarily locked/);
    if (replayStatus === 409) assert.match(h.text('alert'), /different data/);
    for (const field of ['name', 'primaryCategoryId', 'address', 'image']) {
      assert.equal(h.node(node => node.props?.name === field).props.disabled, true, field + ' remains locked after replay ' + replayStatus);
    }
    // Even synthetic input/pin changes bypassing disabled controls cannot mutate the frozen replay.
    h.set('name', 'Different draft'); h.pin(A); h.render(); await h.submit(); h.render();
    const requests = h.calls.filter(call => call.path === '/api/place-proposals');
    assert.equal(requests.length, 3);
    assert.equal(requests[1].headers['Idempotency-Key'], requests[0].headers['Idempotency-Key']);
    assert.equal(requests[2].headers['Idempotency-Key'], requests[0].headers['Idempotency-Key']);
    assert.deepEqual(copy(requests[1].body), copy(requests[0].body));
    assert.deepEqual(copy(requests[2].body), copy(requests[0].body));
    assert.equal(requests[2].body.name, 'Branch B');
    assert.equal(requests[2].body.latitude, B.latitude);
    assert.equal(requests[2].body.longitude, B.longitude);
    assert.equal(h.calls.some(call => call.path.includes('/mine')), false);
    assert.match(h.text('status'), /Proposal submitted/);
  });
}

for (const replayStatus of [422, 400]) {
  test(`deterministic replay ${replayStatus} after in-flight reload clears lock/storage so user can replace image and resubmit`, async () => {
    const storage = memoryStorage();
    let seq = 0;
    const nextUuid = () => `draft-${++seq}`;
    const inFlightGate = deferred();
    const first = formHarness(async path => {
      if (path === '/api/place-proposals') await inFlightGate.promise;
    }, undefined, { accountId: 'user-1', sessionStorage: storage, nextUuid });
    await first.fill();
    const inFlightSubmit = first.submit();
    await tick();
    const persisted = JSON.parse(storage.getItem('vibesocial.proposal.pending.user-1'));
    assert.equal(persisted.key, 'draft-1');
    assert.deepEqual(persisted.body.imageIds, ['media-1']);

    // Reload mid-flight -> retry returns deterministic 422/400 (e.g. invalid uploaded media)
    let uploadSeq = 0;
    const reloaded = formHarness(path => {
      if (path === '/api/media/upload') return { id: `replacement-${++uploadSeq}`, url: `/api/media/replacement-${uploadSeq}/content/new.png` };
      if (path === '/api/place-proposals' && reloaded.calls.filter(c => c.path === '/api/place-proposals').length === 1) {
        throw new ApiError('Uploaded image is no longer valid', replayStatus);
      }
    }, undefined, { accountId: 'user-1', sessionStorage: storage, nextUuid });
    await tick(); reloaded.render();
    assert.equal(reloaded.node(node => node.props?.name === 'image').props.disabled, true);

    await reloaded.submit(); reloaded.render();
    assert.match(reloaded.text('alert'), /Uploaded image is no longer valid/);
    assert.equal(storage.getItem('vibesocial.proposal.pending.user-1'), null);
    for (const field of ['name', 'primaryCategoryId', 'address', 'image']) {
      assert.equal(reloaded.node(node => node.props?.name === field).props.disabled, false, field + ' must unlock on deterministic ' + replayStatus);
    }
    assert.equal(reloaded.node(node => node.props?.['data-action'] === 'submit-proposal').props.children, 'Submit proposal');

    // A subsequent reload sees clean storage and keeps image selection enabled
    const secondReload = formHarness(undefined, undefined, { accountId: 'user-1', sessionStorage: storage, nextUuid });
    await tick(); secondReload.render();
    assert.equal(secondReload.node(node => node.props?.name === 'image').props.disabled, false);

    // Selecting a different image drops stale uploadedMedia, uploads the replacement, and rotates Idempotency-Key
    reloaded.select(new File([PNG], 'replacement.png', { type: 'image/png' })); await tick(); reloaded.render();
    assert.equal(reloaded.node(node => node.type === 'img').props.src, 'blob:replacement.png');
    await reloaded.submit(); reloaded.render();
    const posts = reloaded.calls.filter(call => call.path === '/api/place-proposals');
    assert.equal(posts.length, 2);
    assert.equal(posts[0].headers['Idempotency-Key'], 'draft-1');
    assert.deepEqual(copy(posts[0].body.imageIds), ['media-1']);
    assert.equal(posts[1].headers['Idempotency-Key'], 'draft-2');
    assert.deepEqual(copy(posts[1].body.imageIds), ['replacement-1']);
    assert.equal(storage.getItem('vibesocial.proposal.pending.user-1'), null);
    assert.match(reloaded.text('status'), /Proposal submitted/);

    inFlightGate.resolve({}); await inFlightSubmit;
  });
}

for (const status of [400, 422]) {
  test(`deterministic first-attempt ${status} keeps File, uploaded media, and editable fields; editing rotates key`, async () => {
    let creates = 0;
    const h = formHarness(path => {
      if (path === '/api/place-proposals' && ++creates === 1) throw new ApiError('Known rejection', status);
    });
    await h.fill(); h.pin(B); h.render(); await h.submit(); h.render();
    assert.match(h.text('alert'), /Known rejection/);
    assert.equal(h.node(node => node.props?.name === 'image').props.disabled, false);
    assert.equal(h.node(node => node.props?.name === 'name').props.disabled, false);
    assert.equal(h.node(node => node.props?.name === 'primaryCategoryId').props.disabled, false);
    h.set('name', 'Corrected branch'); await h.submit();
    assert.equal(h.calls.filter(call => call.path === '/api/media/upload').length, 1);
    const requests = h.calls.filter(call => call.path === '/api/place-proposals');
    assert.equal(requests.length, 2);
    assert.equal(requests[1].body.name, 'Corrected branch');
    assert.notEqual(requests[1].headers['Idempotency-Key'], requests[0].headers['Idempotency-Key']);
  });
}

test('a late image validation cannot replace a newer selected File', async () => {
  const h = formHarness(), gate = deferred();
  h.set('name', 'Branch B'); h.set('primaryCategoryId', 'cafe'); h.set('address', 'Address');
  const older = new File([PNG], 'older.png', { type: 'image/png' });
  older.slice = () => ({ arrayBuffer: () => gate.promise });
  h.select(older);
  h.select(new File([PNG], 'newer.png', { type: 'image/png' })); await tick(); h.render();
  gate.resolve(PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength)); await tick(); h.render();
  await h.submit();
  assert.equal(h.calls.find(call => call.path === '/api/media/upload').body.get('file').name, 'newer.png');
});

test('selecting a replacement image blocks same-tick submit until validation finishes', async () => {
  const h = formHarness(), gate = deferred(); await h.fill();
  const replacement = new File([PNG], 'replacement.png', { type: 'image/png' });
  replacement.slice = () => ({ arrayBuffer: () => gate.promise });
  h.select(replacement); await h.submit();
  assert.equal(h.writeCalls().length, 0, 'must not upload the old File from the previous render');
  gate.resolve(PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength)); await tick(); h.render();
  await h.submit();
  assert.equal(h.calls.find(call => call.path === '/api/media/upload').body.get('file').name, 'replacement.png');
});

test('two same-tick submits perform one upload and one create', async () => {
  const gate = deferred();
  const h = formHarness(async path => { if (path === '/api/media/upload') await gate.promise; });
  await h.fill();
  const first = h.submit(), second = h.submit();
  gate.resolve(); await Promise.all([first, second]);
  assert.equal(h.calls.filter(call => call.path === '/api/media/upload').length, 1);
  assert.equal(h.calls.filter(call => call.path === '/api/place-proposals').length, 1);
});

test('closing and reopening the picker retains image, address, and B in the parent draft', async () => {
  const h = formHarness(); await h.fill(); h.pin(B); h.render();
  h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.onClick(); h.render();
  assert.equal(h.node(node => node.type === 'picker'), undefined);
  h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.onClick(); h.render();
  assert.deepEqual(copy(h.node(node => node.type === 'picker').props.value), B);
  assert.equal(h.node(node => node.props?.name === 'address').props.value, 'Street address for B');
  await h.submit();
  assert.equal(h.calls.find(call => call.path === '/api/media/upload').body.get('file').name, 'tiny.png');
});

test('clearing an image cannot submit the old File in the same tick', async () => {
  const h = formHarness(); await h.fill();
  h.select(null); await h.submit();
  assert.equal(h.writeCalls().length, 0);
});

test('unmount cancels a late image validation before allocating a preview URL', async () => {
  const h = formHarness(), gate = deferred();
  const image = new File([PNG], 'late.png', { type: 'image/png' });
  image.slice = () => ({ arrayBuffer: () => gate.promise });
  h.select(image); h.close();
  gate.resolve(PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength)); await tick();
  assert.deepEqual(h.createdUrls, []);
});

test('invalid, unreadable, empty and oversize image selections never reach upload', async () => {
  const unreadable = new File([PNG], 'unreadable.png', { type: 'image/png' });
  unreadable.slice = () => ({ arrayBuffer: async () => { throw new Error('read failed'); } });
  const oversize = new File([PNG], 'oversize.png', { type: 'image/png' });
  Object.defineProperty(oversize, 'size', { value: 10 * 1024 * 1024 + 1 });
  for (const file of [new File(['text'], 'forged.png', { type: 'image/png' }), new File(['GIF8xx'], 'forged.gif', { type: 'image/gif' }), new File([PNG], 'wrong.txt', { type: 'text/plain' }), new File([], 'empty.png', { type: 'image/png' }), unreadable, oversize]) {
    const h = formHarness(); h.set('name', 'Branch'); h.set('primaryCategoryId', 'cafe'); h.set('address', 'Address');
    h.select(file); await tick(); h.render(); assert.match(h.text('alert'), /Select a valid/);
    await h.submit(); assert.equal(h.writeCalls().length, 0);
  }
});

test('a PNG signature without image data must pass browser decoding before it can be selected', async () => {
  let decodes = 0;
  const h = formHarness(undefined, async file => {
    decodes++; assert.equal(file.size, 8); throw new Error('Image cannot be decoded');
  });
  h.set('name', 'Branch'); h.set('primaryCategoryId', 'cafe'); h.set('address', 'Address');
  h.select(new File([PNG.subarray(0, 8)], 'header-only.png', { type: 'image/png' })); await tick(); h.render();
  assert.match(h.text('alert'), /Select a valid/);
  await h.submit();
  assert.equal(h.writeCalls().length, 0);
  assert.equal(decodes, 1, 'production validation invokes the browser decoder');
  assert.deepEqual(h.createdUrls, []);
});

for (const mode of ['replacement', 'unmount']) {
  test('late browser decoding after ' + mode + ' closes the bitmap without replacing the active draft', async () => {
    const gate = deferred(); let decoding = false, closed = 0;
    const h = formHarness(undefined, async file => {
      if (file.name === 'slow.png') { decoding = true; return gate.promise; }
      return { width: 1, height: 1, close() {} };
    });
    h.set('name', 'Branch'); h.set('primaryCategoryId', 'cafe'); h.set('address', 'Address');
    h.select(new File([PNG], 'slow.png', { type: 'image/png' })); await tick();
    assert.equal(decoding, true, 'regression reaches the pending decode, not just the header read');
    if (mode === 'unmount') h.close();
    else { h.select(new File([PNG], 'newer.png', { type: 'image/png' })); await tick(); h.render(); }
    gate.resolve({ width: 1, height: 1, close() { closed++; } }); await tick(); h.render();
    assert.equal(closed, 1);
    if (mode === 'unmount') assert.deepEqual(h.createdUrls, []);
    else {
      await h.submit();
      assert.equal(h.calls.find(call => call.path === '/api/media/upload').body.get('file').name, 'newer.png');
      assert.deepEqual(h.createdUrls, ['blob:newer.png']);
    }
  });
}

test('session switch or unmount during upload or create returns early without mutating state or freezing uncertain', async () => {
  for (const [label, endSession] of [['session switch', h => h.changeIdentity()], ['unmount', h => h.close()]]) {
    // During upload
    const uploadGate = deferred();
    const hUpload = formHarness(path => path === '/api/media/upload' ? uploadGate.promise : undefined);
    await hUpload.fill(); hUpload.pin(B); hUpload.render();
    const uploadSubmit = hUpload.submit();
    endSession(hUpload);
    uploadGate.resolve({ id: 'media-1', url: '/api/media/media-1/content/tiny.png' });
    await uploadSubmit; hUpload.render();
    assert.equal(hUpload.calls.filter(call => call.path === '/api/place-proposals').length, 0, label + ' must not proceed to create after stale upload');
    assert.doesNotMatch(hUpload.text('status'), /temporarily locked|Proposal submitted/);
    assert.equal(hUpload.text('alert'), '');

    // During create (success and failure)
    for (const outcome of ['resolve', 'reject']) {
      const createGate = deferred();
      const hCreate = formHarness(path => path === '/api/place-proposals' ? createGate.promise : undefined);
      await hCreate.fill(); hCreate.pin(B); hCreate.render();
      const createSubmit = hCreate.submit(); await tick();
      endSession(hCreate);
      if (outcome === 'resolve') createGate.resolve(proposal({ address: 'Street address for B', latitude: B.latitude, longitude: B.longitude }));
      else createGate.resolve(Promise.reject(new SessionChangedError()));
      await createSubmit; hCreate.render();
      assert.doesNotMatch(hCreate.text('status'), /temporarily locked|Proposal submitted/, `${label} (${outcome}) must not freeze or clear draft`);
      assert.equal(hCreate.text('alert'), '');
      assert.equal(hCreate.node(node => node.props?.name === 'name').props.value, 'Branch B');
    }
  }
});

test('SessionChangedError during create does not freeze uncertain state', async () => {
  const h = formHarness(path => {
    if (path === '/api/place-proposals') throw new SessionChangedError();
  });
  await h.fill(); h.pin(B); h.render();
  await h.submit(); h.render();
  assert.doesNotMatch(h.text('status'), /temporarily locked/);
  assert.equal(h.text('alert'), '');
  assert.equal(h.node(node => node.props?.name === 'name').props.disabled, false);
});

test('session switch during image validation cancels without allocating a preview URL', async () => {
  const h = formHarness(), gate = deferred();
  const image = new File([PNG], 'switched.png', { type: 'image/png' });
  image.slice = () => ({ arrayBuffer: () => gate.promise });
  h.select(image); h.changeIdentity();
  gate.resolve(PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength)); await tick();
  assert.deepEqual(h.createdUrls, []);
});

test('proposal-contract strictly validates DTO fields, coordinates, media URLs, and order-independent matching', () => {
  assert.equal(proposalContract.isValidCoordinatePair(0, 0), true);
  assert.equal(proposalContract.isValidCoordinatePair(-90, -180), true);
  assert.equal(proposalContract.isValidCoordinatePair(90, 180), true);
  assert.equal(proposalContract.isValidCoordinatePair('10', 106), false);
  assert.equal(proposalContract.isValidCoordinatePair(91, 0), false);
  assert.equal(proposalContract.isValidCoordinatePair(0, 181), false);
  assert.equal(proposalContract.isValidCoordinatePair(Number.NaN, 0), false);
  assert.equal(proposalContract.parseProposalView(proposal({ address: null, latitude: 10, longitude: 106 })), null);
  assert.equal(proposalContract.parseProposalView(proposal({ address: '   ' })), null);
  assert.equal(proposalContract.parseProposalView(proposal({ latitude: 10 })), null);
  assert.equal(proposalContract.parseProposalView(proposal({ address: 'Addr', secondaryCategoryIds: ['cafe'] })), null);
  assert.equal(proposalContract.parseProposalView(proposal({ address: 'Addr', status: 'APPROVED', latitude: 10, longitude: 106 })), null);
  const zeroView = proposalContract.parseProposalView(proposal({ latitude: -0, longitude: 0 }));
  assert.ok(zeroView);
  assert.equal(proposalContract.matchesCreatedProposal(zeroView, { name: 'Branch B', primaryCategoryId: 'cafe', imageIds: ['media-1'], latitude: 0, longitude: 0 }), true);

  // Order-independent imageIds and secondaryCategoryIds + trimmed name/address (matching Java ProposalService ORDER BY and trim)
  const reorderedView = proposalContract.parseProposalView(proposal({
    name: 'Branch B',
    address: '42 Sample Road',
    imageIds: ['media-1', 'media-2'],
    secondaryCategoryIds: ['fashion-store', 'restaurant-food'],
  }));
  assert.ok(reorderedView);
  assert.equal(proposalContract.matchesCreatedProposal(reorderedView, {
    name: '  Branch B  ',
    primaryCategoryId: 'cafe',
    address: '  42 Sample Road ',
    imageIds: ['media-2', 'media-1'],
    secondaryCategoryIds: ['restaurant-food', 'fashion-store'],
  }), true);

  // Media metadata URL scheme validation
  assert.ok(proposalContract.parseMediaMetadata({ id: 'm1', url: '/api/media/m1/content/photo.png' }, 'm1'));
  assert.ok(proposalContract.parseMediaMetadata({ id: 'm1', url: 'https://cdn.example.com/photo.png' }, 'm1'));
  assert.ok(proposalContract.parseMediaMetadata({ id: 'm1', url: 'http://127.0.0.1:8080/photo.png' }, 'm1'));
  assert.equal(proposalContract.parseMediaMetadata({ id: 'm1', url: 'javascript:alert(1)' }, 'm1'), null);
  assert.equal(proposalContract.parseMediaMetadata({ id: 'm1', url: 'data:image/png;base64,AA==' }, 'm1'), null);
  assert.equal(proposalContract.parseMediaMetadata({ id: 'm1', url: 'ftp://example.com/photo.png' }, 'm1'), null);
});

test('form hides duplicate h2, uses flex gap-1.5 field spacing, wires aria-invalid/describedby, and locks map controls when busy or uncertain', async () => {
  const gate = deferred();
  let creates = 0;
  const h = formHarness(async path => {
    if (path === '/api/place-proposals' && ++creates === 1) {
      await gate.promise;
      throw new ApiError('Gateway timeout', 502);
    }
  });
  const heading = h.node(node => node.props?.id === 'proposal-heading');
  assert.match(heading.props.className, /\bsr-only\b/);

  const labels = h.nodes(node => node.type === 'label');
  assert.equal(labels.length, 4);
  for (const label of labels) {
    assert.match(label.props.className ?? '', /!my-0/);
    assert.match(label.props.className ?? '', /!block/);
    assert.match(label.props.className ?? '', /!font-medium/);
  }
  const fieldWrappers = h.nodes(node => {
    if (node.type !== 'div') return false;
    const children = Array.isArray(node.props?.children) ? node.props.children.flat() : [node.props?.children];
    return children.some(child => child && typeof child === 'object' && child.type === 'label');
  });
  assert.equal(fieldWrappers.length, 4);
  for (const wrapper of fieldWrappers) {
    assert.match(wrapper.props.className ?? '', /\bflex\b/);
    assert.match(wrapper.props.className ?? '', /\bflex-col\b/);
    assert.match(wrapper.props.className ?? '', /\bgap-1\.5\b/);
    assert.doesNotMatch(wrapper.props.className ?? '', /\bspace-y-1\.5\b/);
  }

  // Initial state before error: no aria-invalid/aria-describedby, no alert, map controls unlocked
  assert.equal(h.node(node => node.props?.id === 'proposal-form-error'), undefined);
  for (const field of ['image', 'name', 'primaryCategoryId', 'address']) {
    const control = h.node(node => node.props?.name === field);
    assert.equal(control.props['aria-invalid'], undefined);
    assert.equal(control.props['aria-describedby'], undefined);
  }
  assert.equal(h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.disabled, false);
  assert.equal(h.node(node => node.type === 'picker').props.disabled, false);

  // Validation error wires aria-invalid and aria-describedby to direct-child form alert
  await h.submit(); h.render();
  const form = h.node(node => node.type === 'form');
  const directChildren = Array.isArray(form.props.children) ? form.props.children.flat() : [form.props.children];
  const alertNode = directChildren.find(child => child && typeof child === 'object' && child.props?.role === 'alert');
  assert.equal(alertNode?.props?.id, 'proposal-form-error');
  for (const field of ['image', 'name', 'primaryCategoryId', 'address']) {
    const control = h.node(node => node.props?.name === field);
    assert.equal(control.props['aria-invalid'], true);
    assert.equal(control.props['aria-describedby'], 'proposal-form-error');
  }

  // Filling valid draft clears error, aria-invalid/aria-describedby, and #proposal-form-error
  await h.fill(); h.pin(B); h.render();
  assert.equal(h.node(node => node.props?.id === 'proposal-form-error'), undefined);
  for (const field of ['image', 'name', 'primaryCategoryId', 'address']) {
    const control = h.node(node => node.props?.name === field);
    assert.equal(control.props['aria-invalid'], undefined);
    assert.equal(control.props['aria-describedby'], undefined);
  }
  assert.match(h.node(node => node.type === 'img').props.className ?? '', /\bself-start\b/);

  // Busy lock disables toggle button and passes disabled: true to picker while submitting
  const inFlight = h.submit(); await tick(); h.render();
  assert.equal(h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.disabled, true);
  assert.equal(h.node(node => node.type === 'picker').props.disabled, true);

  // Uncertain lock keeps toggle button disabled and passes disabled: true to picker after failure
  gate.resolve(); await inFlight; h.render();
  assert.equal(h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.disabled, true);
  assert.equal(h.node(node => node.type === 'picker').props.disabled, true);

  // Replay succeeds (201 confirmation) -> map controls unlock again
  await h.submit(); h.render();
  assert.equal(h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.disabled, false);
  assert.equal(h.node(node => node.type === 'picker').props.disabled, false);
});

test('pending create key/body persists in sessionStorage per account across reload, clears on 201 or 422, and ignores corrupted storage', async () => {
  const storage = memoryStorage();
  const gate = deferred();
  const first = formHarness(async path => {
    if (path === '/api/place-proposals') {
      assert.ok(storage.getItem('vibesocial.proposal.pending.user-1'), 'frozen key/body must be persisted BEFORE POST');
      await gate.promise;
      throw new ApiError('Lost connection', 0);
    }
  }, undefined, { accountId: 'user-1', sessionStorage: storage });
  await first.fill(); first.pin({ latitude: 0, longitude: 0 }); first.render();
  const inFlight = first.submit();
  await tick();
  const savedBeforeResponse = JSON.parse(storage.getItem('vibesocial.proposal.pending.user-1'));
  assert.equal(savedBeforeResponse.key, 'draft-1');
  assert.deepEqual(savedBeforeResponse.body, {
    name: 'Branch B',
    primaryCategoryId: 'cafe',
    imageIds: ['media-1'],
    address: 'Street address for B',
    latitude: 0,
    longitude: 0,
  });

  // Simulated reload for same account restores frozen key/body/locks and replays exact POST without re-upload
  const reloaded = formHarness(undefined, undefined, { accountId: 'user-1', sessionStorage: storage });
  await tick(); reloaded.render();
  assert.equal(reloaded.node(node => node.props?.name === 'name').props.value, 'Branch B');
  assert.equal(reloaded.node(node => node.props?.name === 'primaryCategoryId').props.value, 'cafe');
  assert.equal(reloaded.node(node => node.props?.name === 'address').props.value, 'Street address for B');
  assert.deepEqual(copy(reloaded.node(node => node.type === 'picker').props.value), { latitude: 0, longitude: 0 });
  const preservedNode = reloaded.node(node => node.props?.['data-preserved-media'] === 'media-1');
  assert.ok(preservedNode);
  assert.equal(String(preservedNode.props.children).includes('media-1'), false, '#228: preserved media text never exposes raw media UUID');
  assert.equal(reloaded.node(node => node.props?.name === 'name').props.disabled, true);
  assert.match(reloaded.text('status'), /temporarily locked/);

  // Different account on same tab does not see user-1 pending draft
  const otherUser = formHarness(undefined, undefined, { accountId: 'user-2', sessionStorage: storage });
  await tick(); otherUser.render();
  assert.equal(otherUser.node(node => node.props?.name === 'name').props.value, '');
  assert.equal(otherUser.node(node => node.props?.name === 'name').props.disabled, false);

  await reloaded.submit(); reloaded.render();
  assert.equal(reloaded.calls.filter(call => call.path === '/api/media/upload').length, 0);
  const replay = reloaded.calls.find(call => call.path === '/api/place-proposals');
  assert.equal(replay.headers['Idempotency-Key'], 'draft-1');
  assert.deepEqual(copy(replay.body), savedBeforeResponse.body);
  assert.equal(storage.getItem('vibesocial.proposal.pending.user-1'), null);
  assert.match(reloaded.text('status'), /Proposal submitted/);

  gate.resolve(); await inFlight;
  // Deterministic 422 clears persisted pending key so reload does not lock rejected input
  const rejected = formHarness(path => {
    if (path === '/api/place-proposals') throw new ApiError('Invalid field', 422);
  }, undefined, { accountId: 'user-1', sessionStorage: storage });
  await rejected.fill(); await rejected.submit(); rejected.render();
  assert.equal(storage.getItem('vibesocial.proposal.pending.user-1'), null);

  // Corrupted storage entry is discarded safely
  storage.setItem('vibesocial.proposal.pending.user-1', '{bad json');
  const recovered = formHarness(undefined, undefined, { accountId: 'user-1', sessionStorage: storage });
  await tick(); recovered.render();
  assert.equal(storage.getItem('vibesocial.proposal.pending.user-1'), null);
  assert.equal(recovered.node(node => node.props?.name === 'name').props.value, '');
});

test('Remove pin clears selected coordinates in both open and hidden map states so address-only omits lat/lng', async () => {
  const h = formHarness();
  await h.fill({ address: '42 Sample Road' });
  assert.equal(h.node(node => node.props?.['data-action'] === 'remove-proposal-pin'), undefined);

  // Place pin (0, 0), hide map -> Remove pin remains available and clears pin
  h.pin({ latitude: 0, longitude: 0 }); h.render();
  assert.ok(h.node(node => node.props?.['data-action'] === 'remove-proposal-pin'));
  h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.onClick(); h.render();
  assert.equal(h.node(node => node.type === 'picker'), undefined);
  const removeHidden = h.node(node => node.props?.['data-action'] === 'remove-proposal-pin');
  assert.equal(removeHidden.props.disabled, false);
  removeHidden.props.onClick(); h.render();
  assert.equal(h.node(node => node.props?.['data-action'] === 'remove-proposal-pin'), undefined);
  assert.equal(h.node(node => node.props?.['data-selected-location'] !== undefined).props['data-selected-location'], 'false');

  // Reopen map, place pin A, then Remove pin while map is open and submit immediately
  h.node(node => node.props?.['data-action'] === 'toggle-proposal-map').props.onClick(); h.render();
  h.pin(A); h.render();
  h.node(node => node.props?.['data-action'] === 'remove-proposal-pin').props.onClick();
  await h.submit();
  const sentBody = copy(h.calls.find(call => call.path === '/api/place-proposals').body);
  assert.equal(sentBody.address, '42 Sample Road');
  assert.equal('latitude' in sentBody, false);
  assert.equal('longitude' in sentBody, false);
});

test('PlaceProposalForm renders Vietnamese labels when locale is vi while preserving en defaults', () => {
  const vi = formHarness(undefined, undefined, { locale: 'vi' });
  const submitBtn = vi.node(n => n.props?.['data-action'] === 'submit-proposal');
  assert.equal(submitBtn?.props?.children, 'Gửi đề xuất');
});

test('#227: rejects gibberish addresses locally and requires Google Maps geocoding or pin when Maps is ready', async () => {
  // Contract helper tests
  for (const bad of ['abc', '123456', 'aaaaa', 'asdfgh', 'qwerty', 'sdfghjkl', 'ababab', '!@#$%^']) {
    assert.equal(proposalContract.isPlausibleProposalAddress(bad), false, `${bad} must be rejected`);
    assert.ok(proposalContract.validateProposalAddress(bad, 'vi'));
  }
  for (const good of ['18B Nguyễn Thị Minh Khai, Quận 1', '227 Nguyễn Văn Cừ, Q.5, TP.HCM', '42 Sample Road', 'Street address for B']) {
    assert.equal(proposalContract.isPlausibleProposalAddress(good), true, `${good} must be accepted`);
    assert.equal(proposalContract.validateProposalAddress(good, 'vi'), null);
  }

  // Form rejects gibberish before any upload
  const hBad = formHarness(undefined, undefined, { locale: 'vi' });
  await hBad.fill({ address: 'asdfgh' });
  await hBad.submit(); hBad.render();
  assert.equal(hBad.writeCalls().length, 0);
  assert.match(hBad.text('alert'), /Địa chỉ không hợp lệ/);

  // When Google Maps is ready, non-existent address returning ZERO_RESULTS blocks submit
  let geocodeMode = 'zero_results';
  const controls = {
    async geocodeAddress(query) {
      if (geocodeMode === 'zero_results') return { ok: false, reason: 'zero_results' };
      return { ok: true, point: B, formattedAddress: `${query}, Quận 1, TP.HCM` };
    },
    async selectPrediction() {
      return { ok: true, point: A, formattedAddress: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM' };
    },
    async getSuggestions() { return []; },
    panTo() {},
  };
  const hGeo = formHarness(undefined, undefined, { locale: 'vi', pickerControls: controls });
  hGeo.setPickerReady();
  await hGeo.fill({ address: '99999 Đường Không Tồn Tại' });
  await hGeo.submit(); hGeo.render();
  assert.equal(hGeo.writeCalls().length, 0, 'ZERO_RESULTS blocks fake address when Maps is ready');
  assert.match(hGeo.text('alert'), /Không tìm thấy địa chỉ này trên Google Maps/);

  // Real geocodable address auto-geocodes, drops pin, and submits with both address and coordinates!
  geocodeMode = 'ok';
  await hGeo.submit(); hGeo.render();
  const created = hGeo.calls.find(c => c.path === '/api/place-proposals' && c.method === 'POST');
  assert.ok(created);
  assert.equal(created.body.latitude, B.latitude);
  assert.equal(created.body.longitude, B.longitude);
  assert.equal(created.body.address, '99999 Đường Không Tồn Tại');

  // Reverse geocode auto-fills empty address when pin is dropped on map
  hGeo.pin(A);
  hGeo.reverseGeocode('227 Nguyễn Văn Cừ, Quận 5', A);
  assert.equal(hGeo.node(n => n.props?.name === 'address').props.value, '227 Nguyễn Văn Cừ, Quận 5');

  // Suggestion #7: Vietnamese NFD combining marks normalize to NFC cleanly before validation & submit
  const nfdAddress = '18B Nguyễn Thị Minh Khai, Quận 1'.normalize('NFD');
  assert.equal(proposalContract.validateProposalAddress(nfdAddress, 'vi'), null);

  // Suggestion #7: Removing pin clears verifiedAddressRef so subsequent submit re-checks address
  const removePinBtn = hGeo.node(n => n.props?.['data-action'] === 'remove-proposal-pin');
  assert.ok(removePinBtn, 'Remove pin button visible while pin is selected');
  removePinBtn.props.onClick();
  hGeo.render();
  assert.equal(hGeo.node(n => n.props?.['data-testid'] === 'address-verified-hint'), undefined);

  // Blocker #1 / Suggestion #7: Geocoder returning unavailable allows manual street-address submission fallback
  const hUnavailable = formHarness(undefined, undefined, {
    locale: 'vi',
    pickerControls: {
      async geocodeAddress() { return { ok: false, reason: 'unavailable' }; },
      async selectPrediction() { return { ok: false, reason: 'unavailable' }; },
      async getSuggestions() { return []; },
      panTo() {},
    },
  });
  hUnavailable.setPickerReady();
  await hUnavailable.fill({ address: nfdAddress });
  await hUnavailable.submit(); hUnavailable.render();
  const manualCreated = hUnavailable.calls.find(c => c.path === '/api/place-proposals' && c.method === 'POST');
  assert.ok(manualCreated, 'manual address submit succeeds when Geocoder is unavailable');
  assert.equal(manualCreated.body.address, '18B Nguyễn Thị Minh Khai, Quận 1');
  assert.equal('latitude' in manualCreated.body, false);
});

test('#228: /proposals fetches GET /api/place-proposals/me, renders My Proposals statuses, links, rejection reason, and composer CTA without raw UUIDs', async () => {
  const mine = [
    proposal({ id: 'prop-pending-uuid-1234', status: 'PENDING', name: 'Quán Mới Chờ Duyệt', address: '12 Lê Lợi, Q.1' }),
    proposal({
      id: 'prop-approved-uuid-5678',
      status: 'APPROVED',
      name: 'Quán Đã Duyệt',
      address: '227 Nguyễn Văn Cừ, Q.5',
      latitude: 10.77,
      longitude: 106.66,
      placeId: 'place-approved-99',
    }),
    proposal({
      id: 'prop-rejected-uuid-9012',
      status: 'REJECTED',
      name: 'Quán Bị Từ Chối',
      address: '99 Đường Cũ',
      rejectionReason: 'Trùng địa điểm đã tồn tại',
    }),
  ];
  const h = formHarness(
    path => (path.startsWith('/api/place-proposals/me') ? mine : undefined),
    undefined,
    { locale: 'vi' },
  );
  await tick(); h.render();

  assert.ok(h.calls.some(c => c.path === '/api/place-proposals/me?page=0&size=20'));
  const section = h.node(n => n.props?.['data-testid'] === 'my-proposals-section');
  assert.ok(section, 'renders My Proposals section');
  const renderedText = JSON.stringify(h.nodes(() => true));
  assert.ok(renderedText.includes('Đề xuất của tôi'));
  assert.ok(renderedText.includes('Quán Mới Chờ Duyệt'));
  assert.ok(renderedText.includes('Đang chờ duyệt'));
  assert.ok(renderedText.includes('Quán Đã Duyệt'));
  assert.ok(renderedText.includes('Đã duyệt'));
  assert.ok(renderedText.includes('Quán Bị Từ Chối'));
  assert.ok(renderedText.includes('Bị từ chối'));
  assert.ok(renderedText.includes('Trùng địa điểm đã tồn tại'));

  // Approved proposal links to /places/[placeId]
  const approvedLink = h.node(n => n.props?.['data-testid'] === 'approved-proposal-place-link');
  assert.equal(approvedLink?.props?.href, '/places/place-approved-99');

  // Pending proposal button opens Composer pre-targeted to the PENDING proposal
  const writeBtn = h.node(n => n.props?.['data-action'] === 'write-post-for-proposal');
  assert.ok(writeBtn, 'PENDING proposal exposes Write a post CTA');
  writeBtn.props.onClick();
  assert.equal(h.composerOpened, 1);
  assert.equal(h.openedComposerDrafts.at(-1)?.target?.kind, 'proposal');
  assert.equal(h.openedComposerDrafts.at(-1)?.target?.proposal?.id, 'prop-pending-uuid-1234');
});

test('#265: blurring address input auto-geocodes and pins real address without clicking Find on map, and surfaces error on gibberish', async () => {
  let mode = 'ok';
  const calls = [];
  const controls = {
    async geocodeAddress(query) {
      calls.push(query);
      if (mode === 'zero_results') return { ok: false, reason: 'zero_results' };
      return { ok: true, point: B, formattedAddress: '227 Nguyễn Văn Cừ, Quận 5, TP.HCM' };
    },
    async selectPrediction() { return { ok: false, reason: 'unavailable' }; },
    async getSuggestions() { return []; },
    panTo() {},
  };
  const h = formHarness(undefined, undefined, { locale: 'vi', pickerControls: controls });
  h.setPickerReady();
  h.set('address', '227 Nguyễn Văn Cừ, Quận 5');
  h.node(n => n.props?.name === 'address').props.onBlur();
  await tick();
  h.render();
  assert.deepEqual(calls, ['227 Nguyễn Văn Cừ, Quận 5']);
  assert.deepEqual(copy(h.node(n => n.type === 'picker').props.value), B);
  assert.equal(h.node(n => n.props?.name === 'address').props.value, '227 Nguyễn Văn Cừ, Quận 5, TP.HCM');

  // Remove pin, type non-existent address and blur -> surfaces geocode-error and does not drop pin
  mode = 'zero_results';
  h.node(n => n.props?.['data-action'] === 'remove-proposal-pin').props.onClick();
  h.render();
  h.set('address', '99999 Đường Không Có Thật');
  h.node(n => n.props?.name === 'address').props.onBlur();
  await tick();
  h.render();
  assert.equal(h.node(n => n.type === 'picker').props.value, null);
  assert.ok(h.node(n => n.props?.['data-testid'] === 'geocode-error'), 'blur on fake address shows geocode-error');
});

test('#266 review: ambiguous house-number mismatch on Leaflet keeps typed address, opens suggestions, blocks unconfirmed submit, and avoids Google Maps copy', async () => {
  let mode = 'ambiguous';
  const controls = {
    provider: 'leaflet',
    async geocodeAddress() {
      if (mode === 'zero_results') return { ok: false, reason: 'zero_results' };
      if (mode === 'rate_limited') return { ok: false, reason: 'rate_limited', retryAfterSeconds: 10 };
      return {
        ok: false,
        reason: 'ambiguous',
        suggestions: [{
          placeId: 'osm:W:hem53',
          description: 'Hẻm 53 Nguyễn Văn Cừ, Chợ Quán, TP.HCM',
          mainText: 'Hẻm 53 Nguyễn Văn Cừ',
          secondaryText: 'Chợ Quán, TP.HCM',
        }],
      };
    },
    async selectPrediction() {
      return { ok: true, point: B, formattedAddress: 'Hẻm 53 Nguyễn Văn Cừ, Chợ Quán, TP.HCM' };
    },
    async getSuggestions() { return []; },
    panTo() {},
  };

  const h = formHarness(undefined, undefined, { locale: 'vi', pickerControls: controls });
  h.setPickerReady();
  await h.fill({ address: '123 Nguyễn Văn Cừ, Quận 5' });
  h.node(n => n.props?.name === 'address').props.onBlur();
  await tick();
  h.render();

  // Must NOT auto-pin or overwrite user's typed address
  assert.equal(h.node(n => n.type === 'picker').props.value, null);
  assert.equal(h.node(n => n.props?.name === 'address').props.value, '123 Nguyễn Văn Cừ, Quận 5');
  assert.ok(h.node(n => n.props?.['data-testid'] === 'address-suggestions'), 'shows suggestions for user confirmation');

  // Submitting without confirming suggestion or pinning is blocked
  await h.submit();
  h.render();
  assert.equal(h.writeCalls().length, 0);
  assert.match(h.text('alert'), /Chưa khớp chính xác số nhà hoặc khu vực/);
  assert.doesNotMatch(h.text('alert'), /Google Maps/);

  // Rate-limited (429) must block submit instead of falling through like unavailable
  mode = 'rate_limited';
  await h.submit();
  h.render();
  assert.equal(h.writeCalls().length, 0);
  assert.match(h.text('alert'), /vượt giới hạn lượt gọi/);
  assert.doesNotMatch(h.text('alert'), /Google Maps/);

  // Zero results in Leaflet mode also avoids "Google Maps" copy
  mode = 'zero_results';
  h.set('address', '99999 Đường Không Có Thật');
  await h.submit();
  h.render();
  assert.equal(h.writeCalls().length, 0);
  assert.match(h.text('alert'), /Không tìm thấy địa chỉ này trên bản đồ/);
  assert.doesNotMatch(h.text('alert'), /Google Maps/);
});
