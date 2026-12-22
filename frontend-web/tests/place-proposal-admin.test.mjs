import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import { ApiError } from '../src/lib/api-client.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as placeContract from '../src/lib/place-contract.ts';
import * as placeFilterContract from '../src/lib/place-filter-contract.ts';
import * as proposalContract from '../src/lib/proposal-contract.ts';
import * as uiError from '../src/lib/ui-error.ts';

const copy = value => JSON.parse(JSON.stringify(value));
const proposal = (extra = {}) => {
  const base = {
    id: 'proposal-1',
    status: 'PENDING',
    name: 'Actual bakery',
    primaryCategoryId: 'cafe',
    secondaryCategoryIds: [],
    imageIds: ['media-1'],
    address: '42 Sample Road',
    createdAt: '2026-11-22T00:00:00Z',
    ...extra,
  };
  for (const key of Object.keys(base)) {
    if (base[key] === undefined) delete base[key];
  }
  return base;
};
const tick = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }

function harness(file, exported, respond, props = {}, { locale = 'en', access = undefined } = {}) {
  const slots = [], effects = [], calls = [], listeners = new Set();
  let cursor = 0, tree, nodes = [], version = 1, account = 'admin-1', uuidSeq = 0;
  const hooks = {
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; },
    useSyncExternalStore(subscribe, snapshot) { const i = cursor++; slots[i] ??= { cleanup: subscribe(() => {}) }; return snapshot(); },
    useEffect(callback, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((v, n) => !Object.is(v, old.deps[n]))) { slots[i] = { deps, cleanup: old?.cleanup }; effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = callback(); }); } },
  };
  const api = {
    getVersion: () => version,
    getSession: () => account ? { accountId: account } : null,
    subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback); },
    async request(path, options = {}) {
      calls.push({ path, ...options });
      if (respond) { const result = await respond(path, options); if (result !== undefined) return result; }
      if (path === '/api/auth/me') return { id: account, roles: ['ADMIN'] };
      if (path === '/api/areas') return placeFilterContract.CANONICAL_AREA_OPTIONS;
      if (path.startsWith('/api/media/')) {
        const id = decodeURIComponent(path.slice('/api/media/'.length));
        return { id, url: `/api/media/${id}/content/photo.png`, contentType: 'image/png' };
      }
      if (path.includes('?')) return [proposal()];
      if (options.method === 'POST') {
        const { location } = options.body;
        return proposal({
          status: 'APPROVED',
          placeId: 'place-1',
          address: location.address,
          latitude: location.latitude,
          longitude: location.longitude,
        });
      }
      return proposal();
    },
  };
  const modules = {};
  function load(path) {
    if (modules[path]) return modules[path];
    const exports = modules[path] = {}, jsx = (type, props) => ({ type, props });
    runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, {
      exports,
      Error,
      window: { crypto: { randomUUID: () => `approve-${++uuidSeq}` } },
      process: { env: {} },
      require: name => name === 'react' ? hooks
        : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx }
        : name.includes('api-client') ? { api, ApiError }
        : name.includes('social-provider') ? { useSocial: () => ({ locale, setLocale() {} }) }
        : name.includes('lib/i18n') ? i18n
        : name.includes('place-filter-contract') ? placeFilterContract
        : name.includes('place-contract') ? placeContract
        : name.includes('proposal-contract') ? proposalContract
        : name.includes('ui-error') ? uiError
        : name.includes('secure-media') ? { SecureImage: 'secure-image' }
        : name.includes('ui/button') ? { Button: 'button' }
        : name.includes('system-admin-access') ? load('../src/components/system-admin-access.ts')
        : name.includes('proposal-admin-access') ? { useProposalAdminAccess: () => access ?? ({ version, authorized: true, loading: false, error: '', retry() {} }) }
        : {},
    });
    return exports;
  }
  const component = load(file)[exported];
  function flatten(value) { return Array.isArray(value) ? value.flatMap(flatten) : value && typeof value === 'object' ? [value, ...flatten(value.props?.children)] : []; }
  const h = {
    calls, api,
    render() { cursor = 0; tree = component(props); nodes = flatten(tree); for (const effect of effects.splice(0)) effect(); return tree; },
    result: () => tree,
    node: predicate => nodes.find(predicate),
    nodes: predicate => nodes.filter(predicate),
    text: role => nodes.filter(n => n.props?.role === role).map(n => n.props.children).join(' '),
    set(name, value) { nodes.find(n => n.props?.name === name).props.onChange({ target: { value } }); h.render(); },
    submit(form) { return nodes.find(n => n.props?.['data-form'] === form).props.onSubmit({ preventDefault() {} }); },
    async open(id = 'proposal-1') {
      await tick(); h.render();
      h.set('proposalId', id);
      await h.submit('proposal-lookup');
      await tick(); h.render();
    },
    changeIdentity(id = 'user-1') { version++; account = id; for (const notify of listeners) notify(); },
    close() { for (const slot of slots) slot?.cleanup?.(); },
  };
  h.render(); return h;
}
const review = respond => harness('../src/components/place-proposal-admin.tsx', 'AdminProposalReview', respond, { version: 1 });

test('Admin reads paged pending list, areas, exact ID, resolves SecureImage media, and blank/half location never POSTs', async () => {
  const h = review(); await h.open();
  assert.deepEqual(
    h.calls.map(call => call.path),
    ['/api/place-proposals?page=0&size=20', '/api/areas', '/api/place-proposals/proposal-1', '/api/media/media-1'],
  );
  assert.equal(h.node(n => n.props?.['data-field'] === 'name').props.children, 'Actual bakery');
  assert.equal(h.node(n => n.props?.['data-field'] === 'primaryCategoryId').props.children, 'Café');
  assert.equal(h.node(n => n.props?.['data-field'] === 'latitude').props.children, 'Not provided');
  assert.equal(h.node(n => n.props?.['data-field'] === 'longitude').props.children, 'Not provided');
  assert.equal(h.node(n => n.props?.['data-field'] === 'placeId').props.children, 'None');
  assert.equal(h.node(n => n.props?.['data-media-id'] === 'media-1') !== undefined, true);
  assert.equal(h.node(n => n.type === 'secure-image').props.src, '/api/media/media-1/content/photo.png');
  assert.equal(h.node(n => n.props?.name === 'address').props.value, '42 Sample Road');
  for (const field of ['latitude', 'longitude']) assert.equal(h.node(n => n.props?.name === field).props.value, '');

  // Blank coordinates blocked
  await h.submit('proposal-decision'); h.render(); assert.match(h.text('alert'), /address and both latitude and longitude/);
  // Half coordinates blocked
  h.set('latitude', '0'); await h.submit('proposal-decision'); h.render();
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 0);
  // Blank address blocked even with valid coordinates
  h.set('longitude', '34'); h.set('address', '   '); await h.submit('proposal-decision'); h.render();
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 0);

  // Restore address and approve (0, 34)
  h.set('address', '42 Sample Road'); await h.submit('proposal-decision'); h.render();
  const post = h.calls.at(-1);
  assert.equal(post.headers['Idempotency-Key'], 'approve-1');
  assert.deepEqual(copy(post.body), {
    decision: 'APPROVE',
    location: { address: '42 Sample Road', latitude: 0, longitude: 34 },
  });
  assert.match(h.text('status'), /Approved.*place-1/);
});

test('Admin prefill confirms existing coordinates, supports zero/exact bounds, and rejects invalid text', async () => {
  for (const pair of [
    { latitude: 0, longitude: 0 },
    { latitude: -90, longitude: -180 },
    { latitude: 90, longitude: 180 },
  ]) {
    const h = review(path => path.endsWith('/proposal-1') ? proposal({ latitude: pair.latitude, longitude: pair.longitude }) : undefined);
    await h.open();
    assert.equal(h.node(n => n.props?.name === 'latitude').props.value, String(pair.latitude));
    assert.equal(h.node(n => n.props?.name === 'longitude').props.value, String(pair.longitude));
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 0);
    await h.submit('proposal-decision');
    const post = h.calls.at(-1);
    assert.equal(post.headers['Idempotency-Key'], 'approve-1');
    assert.deepEqual(copy(post.body), {
      decision: 'APPROVE',
      location: { address: '42 Sample Road', latitude: pair.latitude, longitude: pair.longitude },
    });
  }
  for (const [address, latitude, longitude] of [
    ['', '0', '34'],
    ['   ', '0', '34'],
    ['42 Sample Road', ' ', '34'],
    ['42 Sample Road', '0', ' '],
    ['42 Sample Road', '0x10', '34'],
    ['42 Sample Road', '0', '0x10'],
    ['42 Sample Road', 'NaN', '34'],
    ['42 Sample Road', '1e400', '34'],
    ['42 Sample Road', '91', '34'],
    ['42 Sample Road', '0', '-181'],
  ]) {
    const h = review(); await h.open();
    h.set('address', address); h.set('latitude', latitude); h.set('longitude', longitude);
    await h.submit('proposal-decision');
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 0);
  }
});

test('pin-only proposal starts with empty address and prefilled coords so Admin can enter address and approve', async () => {
  const h = review(path => path.endsWith('/proposal-1')
    ? proposal({ address: undefined, latitude: 12, longitude: 34 })
    : undefined);
  await h.open();
  assert.equal(h.node(n => n.props?.['data-field'] === 'address').props.children, 'None');
  assert.equal(h.node(n => n.props?.['data-field'] === 'latitude').props.children, '12');
  assert.equal(h.node(n => n.props?.['data-field'] === 'longitude').props.children, '34');
  assert.equal(h.node(n => n.props?.name === 'address').props.value, '');
  assert.equal(h.node(n => n.props?.name === 'latitude').props.value, '12');
  assert.equal(h.node(n => n.props?.name === 'longitude').props.value, '34');

  // Cannot approve before typing address
  await h.submit('proposal-decision'); h.render();
  assert.equal(h.calls.filter(call => call.method === 'POST').length, 0);

  h.set('address', 'Verified 123 Street');
  await h.submit('proposal-decision'); h.render();
  assert.deepEqual(copy(h.calls.at(-1).body), {
    decision: 'APPROVE',
    location: { address: 'Verified 123 Street', latitude: 12, longitude: 34 },
  });
  assert.match(h.text('status'), /Approved.*place-1/);
});

test('media lookup failure surfaces accessible status without hiding metadata or blocking approval', async () => {
  const h = review(path => {
    if (path.startsWith('/api/media/')) throw new ApiError('Media unavailable', 503);
  });
  await h.open();
  assert.equal(h.node(n => n.props?.['data-field'] === 'name').props.children, 'Actual bakery');
  assert.match(h.text('status'), /Unable to load one or more proposal images/);
  assert.equal(h.node(n => n.type === 'secure-image'), undefined);
  h.set('latitude', '0'); h.set('longitude', '34');
  await h.submit('proposal-decision'); h.render();
  assert.match(h.text('status'), /Approved.*place-1/);
});

test('switching proposals cancels stale media resolution from the previous proposal', async () => {
  const gate = deferred();
  const h = review(path => {
    if (path.endsWith('/proposal-1')) return proposal({ id: 'proposal-1', imageIds: ['media-old'] });
    if (path.endsWith('/proposal-2')) return proposal({ id: 'proposal-2', name: 'Second Place', imageIds: ['media-new'] });
    if (path === '/api/media/media-old') return gate.promise;
    if (path === '/api/media/media-new') return { id: 'media-new', url: '/api/media/media-new/content/new.png' };
  });
  await tick(); h.render();
  h.set('proposalId', 'proposal-1'); await h.submit('proposal-lookup'); h.render();
  h.set('proposalId', 'proposal-2'); await h.submit('proposal-lookup'); await tick(); h.render();
  gate.resolve({ id: 'media-old', url: '/api/media/media-old/content/old.png' }); await tick(); h.render();
  const images = h.nodes(n => n.type === 'secure-image');
  assert.equal(images.length, 1);
  assert.equal(images[0].props.src, '/api/media/media-new/content/new.png');
});

for (const status of [400, 422]) {
  test(`same-tick approvals send once and known ${status} retains confirmed location`, async () => {
    const gate = deferred();
    const h = review(async (path, options) => { if (options.method === 'POST') { await gate.promise; throw new ApiError('Fix location', status); } });
    await h.open(); h.set('latitude', '0'); h.set('longitude', '34');
    const first = h.submit('proposal-decision'), second = h.submit('proposal-decision');
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);
    gate.resolve(); await Promise.all([first, second]); h.render();
    assert.match(h.text('alert'), /Fix location/);
    assert.equal(h.node(n => n.props?.name === 'longitude').props.value, '34');
    assert.equal(h.node(n => n.props?.['data-action'] === 'approve-proposal').props.disabled, false);
  });
}

for (const result of ['network', 'proxy502', 'invalid200', 'incomplete', 'wrong-id', 'wrong-location']) {
  test('ambiguous ' + result + ' reconciles the exact ID and never repeats an approved decision', async () => {
    let committed = false;
    const h = review((path, options) => {
      if (options.method === 'POST') {
        committed = true;
        if (result === 'network' || result === 'proxy502' || result === 'invalid200') {
          throw new ApiError(result, result === 'network' ? 0 : result === 'proxy502' ? 502 : 200);
        }
        return result === 'incomplete'
          ? { status: 'APPROVED' }
          : proposal({
              id: result === 'wrong-id' ? 'other-id' : 'proposal-1',
              status: 'APPROVED',
              placeId: 'place-1',
              address: result === 'wrong-location' ? 'Different street' : '42 Sample Road',
              latitude: 5,
              longitude: 6,
            });
      }
      if (committed && path.endsWith('/proposal-1')) {
        return proposal({ status: 'APPROVED', placeId: 'place-1', address: '42 Sample Road', latitude: 0, longitude: 34 });
      }
    });
    await h.open(); h.set('latitude', '0'); h.set('longitude', '34'); await h.submit('proposal-decision'); h.render();
    assert.equal(h.calls.at(-1).path, '/api/place-proposals/proposal-1');
    assert.equal(h.calls.at(-1).method, undefined);
    assert.match(h.text('status'), /Approved.*place-1/);
    await h.submit('proposal-decision');
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 1);
  });
}

test('409 from stale PENDING reads the winning approved address, coordinates, and Place without another decision', async () => {
  const winner = proposal({
    status: 'APPROVED',
    placeId: 'place-winner',
    address: 'Winning Avenue 99',
    latitude: 12,
    longitude: 56,
  });
  let writes = 0;
  const h = review((path, options) => {
    if (options.method === 'POST') { writes++; throw new ApiError('Already approved with another location', 409); }
    if (writes && path.endsWith('/proposal-1')) return winner;
  });
  await h.open(); h.set('latitude', '0'); h.set('longitude', '34');
  await h.submit('proposal-decision'); h.render();
  assert.equal(h.calls.at(-1).path, '/api/place-proposals/proposal-1');
  assert.equal(h.calls.at(-1).method, undefined);
  assert.equal(h.node(n => n.props?.['data-field'] === 'status').props['data-status'], 'APPROVED');
  assert.equal(h.node(n => n.props?.['data-field'] === 'placeId').props.children, 'place-winner');
  assert.equal(h.node(n => n.props?.['data-field'] === 'address').props.children, 'Winning Avenue 99');
  assert.equal(h.node(n => n.props?.['data-field'] === 'latitude').props.children, '12');
  assert.equal(h.node(n => n.props?.['data-field'] === 'longitude').props.children, '56');
  assert.equal(h.node(n => n.props?.['data-proposal'] === 'proposal-1'), undefined);
  assert.equal(h.node(n => n.props?.['data-action'] === 'approve-proposal').props.disabled, true);
  assert.equal(h.node(n => n.props?.name === 'latitude'), undefined);
  await h.submit('proposal-decision'); h.render(); assert.equal(writes, 1);
  assert.match(h.text('status'), /Approved.*place-winner/);
});

for (const status of [502, 409]) test(status + ' with failed/malformed reconciliation stays GET-only until PENDING then reuses key on identical retry and rotates on edit', async () => {
  let writes = 0, reads = 0;
  const h = review((path, options) => {
    if (options.method === 'POST' && ++writes === 1) throw new ApiError('decision needs authoritative read', status);
    if (path.endsWith('/proposal-1') && writes) {
      reads++;
      if (reads === 1) throw new ApiError('Read unavailable', 503);
      if (reads === 2) return { id: 'proposal-1' };
    }
  });
  await h.open(); h.set('latitude', '0'); h.set('longitude', '34'); await h.submit('proposal-decision'); h.render();
  assert.match(h.text('alert'), /unresolved/);
  for (const field of ['address', 'latitude', 'longitude']) {
    assert.equal(h.node(n => n.props?.name === field).props.disabled, true);
  }
  h.set('address', 'Changed'); h.set('latitude', '5'); h.set('longitude', '6');
  assert.equal(h.node(n => n.props?.name === 'address').props.value, '42 Sample Road');
  assert.equal(h.node(n => n.props?.name === 'latitude').props.value, '0');
  assert.equal(h.node(n => n.props?.name === 'longitude').props.value, '34');
  await h.submit('proposal-decision'); h.render(); assert.equal(writes, 1); assert.match(h.text('alert'), /unresolved/);
  assert.equal(h.calls.at(-1).method, undefined);
  await h.submit('proposal-decision'); h.render(); assert.equal(writes, 1); assert.match(h.text('status'), /pending.*retry/i);
  await h.submit('proposal-decision'); h.render(); assert.equal(writes, 2); assert.match(h.text('status'), /Approved/);
  const posts = h.calls.filter(call => call.method === 'POST');
  assert.equal(posts[1].headers['Idempotency-Key'], posts[0].headers['Idempotency-Key']);

  // Editing location after PENDING confirmation rotates Idempotency-Key
  let editedWrites = 0;
  const hEdit = review((path, options) => {
    if (options.method === 'POST' && ++editedWrites === 1) throw new ApiError('decision needs authoritative read', status);
  });
  await hEdit.open(); hEdit.set('latitude', '0'); hEdit.set('longitude', '34');
  await hEdit.submit('proposal-decision'); hEdit.render();
  assert.match(hEdit.text('status'), /pending.*retry/i);
  hEdit.set('address', '42 Edited Road');
  await hEdit.submit('proposal-decision'); hEdit.render();
  const editPosts = hEdit.calls.filter(call => call.method === 'POST');
  assert.equal(editPosts.length, 2);
  assert.notEqual(editPosts[1].headers['Idempotency-Key'], editPosts[0].headers['Idempotency-Key']);
  assert.equal(editPosts[1].body.location.address, '42 Edited Road');
  assert.match(hEdit.text('status'), /Approved/);
});

test('editing location after a deterministic 422 rotates Idempotency-Key', async () => {
  let writes = 0;
  const h = review((path, options) => {
    if (options.method === 'POST' && ++writes === 1) throw new ApiError('Adjust address', 422);
  });
  await h.open(); h.set('latitude', '0'); h.set('longitude', '34');
  await h.submit('proposal-decision'); h.render();
  h.set('address', '42 Updated Road');
  await h.submit('proposal-decision'); h.render();
  const posts = h.calls.filter(call => call.method === 'POST');
  assert.equal(posts.length, 2);
  assert.notEqual(posts[1].headers['Idempotency-Key'], posts[0].headers['Idempotency-Key']);
});

test('identity change synchronously blocks old handlers and ignores in-flight detail', async () => {
  const gate = deferred(); const h = review(path => path.endsWith('/proposal-1') ? gate.promise : undefined);
  await tick(); h.render(); h.set('proposalId', 'proposal-1'); const opening = h.submit('proposal-lookup');
  h.changeIdentity(); gate.resolve(proposal()); await opening; h.render();
  assert.equal(h.node(n => n.props?.['data-proposal-id']), undefined);
  await h.submit('proposal-lookup'); assert.equal(h.calls.filter(call => call.path.endsWith('/proposal-1')).length, 1);
});

test('auth/me alone grants system ADMIN or ROLE_ADMIN without env flag; identity changes hide stale roles and ignore late responses', async () => {
  const gate = deferred(); let reads = 0;
  const h = harness('../src/components/proposal-admin-access.ts', 'useProposalAdminAccess', () => ++reads === 1 ? gate.promise : { id: 'user-1', roles: ['USER'], groups: [{ role: 'ADMIN' }] });
  assert.equal(h.result().authorized, false); h.changeIdentity(); h.render();
  gate.resolve({ id: 'admin-1', roles: ['ADMIN'] }); await tick(); h.render();
  assert.equal(h.result().authorized, false); assert.equal(h.calls.length, 2);
  h.close();
  for (const role of ['ADMIN', 'ROLE_ADMIN']) {
    const admin = harness('../src/components/proposal-admin-access.ts', 'useProposalAdminAccess', () => ({ id: 'admin-1', roles: [role] }));
    await tick(); admin.render();
    assert.equal(admin.result().authorized, true, `role ${role} grants admin access`);
    assert.equal(admin.result().loading, false);
    assert.equal(admin.result().error, '');
    admin.changeIdentity(); assert.equal(admin.render().authorized, false);
    admin.close();
  }
});

test('known detail 404 and malformed detail never invent editable pending data', async () => {
  for (const response of [() => { throw new ApiError('Not found', 404); }, () => ({ id: 'proposal-1', status: 'PENDING' })]) {
    const h = review(path => path.endsWith('/proposal-1') ? response() : undefined); await h.open();
    assert.ok(h.text('alert')); assert.equal(h.node(n => n.props?.['data-form'] === 'proposal-decision'), undefined);
    assert.equal(h.calls.filter(call => call.method === 'POST').length, 0);
  }
});

test('a session switch or unmount during approval cannot read or publish the old result', async () => {
  for (const endSession of [h => h.changeIdentity(), h => h.close()]) {
    const gate = deferred(); const h = review((path, options) => options.method === 'POST' ? gate.promise : undefined);
    await h.open(); h.set('latitude', '0'); h.set('longitude', '34');
    const saving = h.submit('proposal-decision'); endSession(h);
    gate.resolve(proposal({ status: 'APPROVED', placeId: 'place-1', address: '42 Sample Road', latitude: 0, longitude: 34 }));
    await saving; h.render(); assert.doesNotMatch(h.text('status'), /Approved/);
    assert.equal(h.calls.length, 5, 'old identity must not reconcile under the new session');
  }
});

test('role failure is accessible and retry reads auth/me again; wrong identity never grants ADMIN', async () => {
  let reads = 0;
  const h = harness('../src/components/proposal-admin-access.ts', 'useProposalAdminAccess', () => {
    if (++reads === 1) throw new ApiError('Roles unavailable', 503);
    return { id: 'admin-1', roles: ['ADMIN'] };
  });
  await tick(); h.render(); assert.equal(h.result().authorized, false); assert.match(h.result().error, /Không thể kiểm tra quyền|Unable to verify/);
  h.result().retry(); h.render(); await tick(); h.render(); assert.equal(h.result().authorized, true);
  const wrong = harness('../src/components/proposal-admin-access.ts', 'useProposalAdminAccess', () => ({ id: 'other-id', roles: ['ADMIN'] }));
  await tick(); wrong.render(); assert.equal(wrong.result().authorized, false); assert.match(wrong.result().error, /roles response/);
});

test('Admin queue buttons wrap safely on narrow screens, highlight active item, hide duplicate h2, and link destructive errors', async () => {
  const longName = 'Very Long Multi-Word Place Name '.repeat(3).trim();
  const h = review(path => {
    if (path.includes('?')) return [proposal({ id: 'proposal-1', name: longName }), proposal({ id: 'proposal-2', name: 'Other place' })];
    if (path.endsWith('/proposal-1')) return proposal({ id: 'proposal-1', name: longName });
    if (path.endsWith('/proposal-2')) return proposal({ id: 'proposal-2', name: 'Other place' });
  });
  await h.open('proposal-1');

  const heading = h.node(n => n.props?.id === 'admin-proposal-heading');
  assert.match(heading.props.className, /\bsr-only\b/);

  const queueList = h.node(n => n.type === 'ul');
  assert.match(queueList.props.className ?? '', /\bspace-y-1\.5\b/);
  for (const li of h.nodes(n => n.type === 'li')) {
    assert.match(li.props.className ?? '', /\bmin-w-0\b/);
  }

  const activeBtn = h.node(n => n.props?.['data-proposal'] === 'proposal-1');
  const inactiveBtn = h.node(n => n.props?.['data-proposal'] === 'proposal-2');
  assert.equal(activeBtn.props.type, 'button');
  assert.equal(inactiveBtn.props.type, 'button');
  assert.equal(activeBtn.props.variant, 'secondary');
  assert.equal(activeBtn.props['aria-current'], 'true');
  assert.equal(inactiveBtn.props.variant, 'ghost');
  assert.equal(inactiveBtn.props['aria-current'], undefined);
  for (const btn of [activeBtn, inactiveBtn]) {
    assert.match(btn.props.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(btn.props.className, /\bbreak-words\b/);
    assert.match(btn.props.className, /\bmax-w-full\b/);
    assert.match(btn.props.className, /\bmin-w-0\b/);
    assert.match(btn.props.className, /\bshrink\b/);
    assert.ok(btn.props.className.includes('[overflow-wrap:anywhere]'));
  }

  const labels = h.nodes(n => n.type === 'label');
  assert.equal(labels.length, 7);
  for (const label of labels) {
    assert.match(label.props.className ?? '', /!my-0/);
    assert.match(label.props.className ?? '', /!block/);
    assert.match(label.props.className ?? '', /!font-medium/);
  }
  const fieldWrappers = h.nodes(n =>
    n.type === 'div' &&
    Array.isArray(n.props?.children) &&
    n.props.children.some(child => child?.type === 'label') &&
    n.props.children.some(child => child?.type === 'input'),
  );
  assert.equal(fieldWrappers.length, 4);
  for (const wrapper of fieldWrappers) {
    assert.match(wrapper.props.className ?? '', /\bflex\b/);
    assert.match(wrapper.props.className ?? '', /\bflex-col\b/);
    assert.match(wrapper.props.className ?? '', /\bgap-1\.5\b/);
    assert.doesNotMatch(wrapper.props.className ?? '', /\bspace-y-1\.5\b/);
  }

  const article = h.node(n => n.props?.['data-proposal-id'] === 'proposal-1');
  assert.match(article.props.className ?? '', /\bspace-y-4\b/);
  assert.match(article.props.className ?? '', /\brounded-lg\b/);
  assert.match(article.props.className ?? '', /\bborder-border\b/);
  const dl = h.node(n => n.type === 'dl');
  assert.match(dl.props.className ?? '', /\bgrid-cols-1\b/);
  assert.match(dl.props.className ?? '', /\bsm:grid-cols-2\b/);

  const latField = h.node(n => n.props?.['data-field'] === 'latitude');
  const placeIdField = h.node(n => n.props?.['data-field'] === 'placeId');
  const nameField = h.node(n => n.props?.['data-field'] === 'name');
  assert.equal(latField.props.children, 'Not provided');
  assert.equal(placeIdField.props.children, 'None');
  assert.equal(nameField.props.children, longName);
  assert.match(latField.props.className ?? '', /\btext-muted-foreground\b/);
  assert.match(placeIdField.props.className ?? '', /\btext-muted-foreground\b/);
  assert.match(nameField.props.className ?? '', /\bfont-medium\b/);
  for (const dd of h.nodes(n => n.type === 'dd')) {
    assert.equal(typeof dd.props.children, 'string');
    assert.doesNotMatch(dd.props.className ?? '', /\bbreak-words\b/);
    assert.ok((dd.props.className ?? '').includes('[overflow-wrap:anywhere]'));
  }

  for (const field of ['address', 'latitude', 'longitude']) {
    const input = h.node(n => n.props?.name === field);
    assert.equal(input.props['aria-invalid'], undefined);
    assert.equal(input.props['aria-describedby'], undefined);
  }

  // Trigger validation alert and check destructive styling + aria wiring
  await h.submit('proposal-decision'); h.render();
  const alertNode = h.node(n => n.props?.role === 'alert');
  assert.equal(alertNode.props.id, 'admin-proposal-error');
  assert.match(alertNode.props.className ?? '', /\btext-destructive\b/);
  for (const field of ['address', 'latitude', 'longitude']) {
    const input = h.node(n => n.props?.name === field);
    assert.equal(input.props['aria-invalid'], true);
    assert.equal(input.props['aria-describedby'], 'admin-proposal-error');
  }

  // Opening another PENDING proposal clears the error and removes aria-invalid/aria-describedby
  await h.open('proposal-2');
  assert.equal(h.node(n => n.props?.role === 'alert'), undefined);
  for (const field of ['address', 'latitude', 'longitude']) {
    const input = h.node(n => n.props?.name === field);
    assert.equal(input.props['aria-invalid'], undefined);
    assert.equal(input.props['aria-describedby'], undefined);
  }
});

test('Admin accepts valid scientific-notation coordinates prefilled by String(number) while rejecting invalid exponents', async () => {
  const h = review(path => path.endsWith('/proposal-1') ? proposal({ latitude: 1e-7, longitude: -1e-8 }) : undefined);
  await h.open();
  assert.equal(h.node(n => n.props?.name === 'latitude').props.value, '1e-7');
  assert.equal(h.node(n => n.props?.name === 'longitude').props.value, '-1e-8');
  await h.submit('proposal-decision'); h.render();
  const post = h.calls.find(call => call.method === 'POST');
  assert.ok(post);
  assert.deepEqual(copy(post.body), {
    decision: 'APPROVE',
    location: { address: '42 Sample Road', latitude: 1e-7, longitude: -1e-8 },
  });
  assert.match(h.text('status'), /Approved.*place-1/);

  for (const [lat, lon] of [['1e', '34'], ['1e+', '34'], ['e-7', '34'], ['1e400', '34'], ['-1e400', '34'], ['Infinity', '34']]) {
    const bad = review(); await bad.open();
    bad.set('latitude', lat); bad.set('longitude', lon);
    await bad.submit('proposal-decision');
    assert.equal(bad.calls.filter(call => call.method === 'POST').length, 0);
  }
});

test('AdminProposalReview renders Vietnamese heading when locale is vi', async () => {
  const h = harness('../src/components/place-proposal-admin.tsx', 'AdminProposalReview', undefined, { version: 1 }, { locale: 'vi' });
  await tick();
  h.render();
  const heading = h.node(n => n.props?.id === 'admin-proposal-heading');
  assert.equal(heading?.props?.children, 'Duyệt đề xuất địa điểm');
});

test('PlaceProposalAdmin denies non-ADMIN users, omits review screen, and makes zero API requests', async () => {
  for (const [locale, expected] of [
    ['vi', 'Cần quyền System ADMIN để duyệt đề xuất địa điểm.'],
    ['en', 'System ADMIN permission is required to review proposals.'],
  ]) {
    const h = harness(
      '../src/components/place-proposal-admin.tsx',
      'PlaceProposalAdmin',
      undefined,
      {},
      { locale, access: { version: 1, authorized: false, loading: false, error: '', retry() {} } },
    );
    await tick();
    h.render();
    assert.equal(h.text('alert'), expected);
    assert.equal(h.result()?.type?.name, undefined);
    assert.equal(h.node(n => n.props?.['data-form'] === 'proposal-lookup'), undefined);
    assert.equal(h.calls.length, 0);
    h.close();
  }
});

test('Admin can reject a PENDING proposal with a required reason and idempotency key', async () => {
  const h = review((path, options) => {
    if (options.method === 'POST' && options.body?.decision === 'REJECT') {
      return proposal({ status: 'REJECTED' });
    }
  });
  await h.open();
  const rejectBtn = h.node(n => n.props?.['data-action'] === 'reject-proposal');
  assert.ok(rejectBtn, 'renders reject-proposal button on PENDING proposal');

  // Blank reason is blocked without POST
  rejectBtn.props.onClick();
  await tick();
  h.render();
  assert.match(h.text('alert'), /rejection reason/i);
  assert.equal(h.calls.filter(c => c.method === 'POST').length, 0);

  // Valid reason submits REJECT payload with Idempotency-Key
  h.set('rejectionReason', 'Duplicate address already exists');
  h.node(n => n.props?.['data-action'] === 'reject-proposal').props.onClick();
  await tick();
  h.render();
  const post = h.calls.at(-1);
  assert.equal(post.method, 'POST');
  assert.equal(post.headers['Idempotency-Key'], 'approve-1');
  assert.deepEqual(copy(post.body), {
    decision: 'REJECT',
    reason: 'Duplicate address already exists',
  });
  assert.match(h.text('status'), /Rejection confirmed/);
});

test('#235 C-07: Admin can assign optional areaId and priceLevel on approve, localizes all vi copy, and sanitizes 5xx errors', async () => {
  const h = harness(
    '../src/components/place-proposal-admin.tsx',
    'AdminProposalReview',
    undefined,
    { version: 1 },
    { locale: 'vi' },
  );
  await h.open();
  assert.equal(h.node(n => n.props?.['data-field'] === 'primaryCategoryId').props.children, 'Cà phê');
  assert.equal(h.node(n => n.props?.['data-field'] === 'latitude').props.children, 'Chưa cung cấp');
  assert.equal(h.node(n => n.props?.['data-field'] === 'placeId').props.children, 'Chưa có');
  assert.equal(h.node(n => n.props?.['data-field'] === 'status').props.children, 'Chờ duyệt');

  h.set('latitude', '10.7735');
  h.set('longitude', '106.659');
  h.set('areaId', 'hcm-quan-1');
  h.set('priceLevel', 'MODERATE');
  await h.submit('proposal-decision');
  h.render();
  const post = h.calls.find(c => c.method === 'POST');
  assert.deepEqual(copy(post.body), {
    decision: 'APPROVE',
    location: { address: '42 Sample Road', latitude: 10.7735, longitude: 106.659 },
    areaId: 'hcm-quan-1',
    priceLevel: 'MODERATE',
  });
  assert.match(h.text('status'), /Đã phê duyệt · Mã địa điểm: place-1/);

  // 500 technical leak sanitized on list load
  const leaky = harness(
    '../src/components/place-proposal-admin.tsx',
    'AdminProposalReview',
    path => {
      if (path.startsWith('/api/place-proposals?')) {
        throw new ApiError('Internal server error: org.springframework.jdbc.BadSqlGrammarException', 500);
      }
    },
    { version: 1 },
    { locale: 'vi' },
  );
  await tick();
  leaky.render();
  assert.match(leaky.text('alert'), /Không thể tải danh sách đề xuất/);
  assert.doesNotMatch(leaky.text('alert'), /springframework|BadSqlGrammar/);
});
