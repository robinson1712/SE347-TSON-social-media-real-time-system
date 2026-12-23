import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as adapters from '../src/lib/adapters.ts';
import * as i18n from '../src/lib/i18n.ts';
import * as profileContract from '../src/lib/profile-contract.ts';
import * as savedContract from '../src/lib/saved-contract.ts';
import * as socialContract from '../src/lib/social-relationship-contract.ts';

const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

const SELF = {
  id: 'user-1', name: 'Thiên Sơn', avatar: 'http://fixture/media/AVATAR/user-1/a.png',
  cover: 'http://fixture/media/COVER/user-1/c.png', bio: 'Hồ sơ từ backend', location: 'TP. Hồ Chí Minh',
  workplace: 'UIT', dob: '2000-01-01', gender: 'OTHER', readReceiptsEnabled: true,
};

/**
 * Renders EditProfileScreen or SettingsScreen against a controlled `useSocial`. The synthetic `FormData` is
 * built from the rendered fields, so a broken hydration default fails the submit assertions too.
 */
function settingsHarness({ self = SELF, updateProfile, updateAvatar, updateCover, locale = 'vi', screen = 'SettingsScreen' } = {}) {
  const slots = [], effects = [], calls = [], localeCalls = [];
  let cursor = 0, nodes = [], values = null, saved = { ...self }, currentLocale = locale;
  const hook = {
    useRef: initial => { const i = cursor++; return slots[i] ??= { current: initial }; },
    useState: initial => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }];
    },
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: (callback, deps) => {
      const i = cursor++, old = slots[i];
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps?.[index]))) {
        slots[i] = { deps, cleanup: old?.cleanup };
        effects.push(() => { slots[i].cleanup?.(); slots[i].cleanup = callback(); });
      }
    },
  };
  class FormDataStub {
    constructor() { this.source = values || {}; }
    get(name) { return name in this.source ? this.source[name] : null; }
    has(name) { return name in this.source; }
  }
  const social = {
    get self() { return saved; },
    preferences: { audience: 'Public', notifications: true },
    setPreferences() {},
    theme: 'light', setTheme() {},
    get locale() { return currentLocale; },
    setLocale(next) { currentLocale = next; localeCalls.push(next); },
    storageStatus: 'Bản nháp lưu trên trình duyệt.', storageError: '',
    async updateProfile(input) {
      calls.push(['updateProfile', { ...input }]);
      if (updateProfile) return updateProfile(input, calls);
      saved = { ...saved, name: input.name, bio: input.bio, location: input.location };
    },
    async updateAvatar(file) { calls.push(['updateAvatar', file]); if (updateAvatar) return updateAvatar(file, calls); },
    async updateCover(file) { calls.push(['updateCover', file]); if (updateCover) return updateCover(file, calls); },
  };
  const exports = {}, jsx = (type, props) => ({ type, props });
  const any = new Proxy({}, { get: (_t, name) => `x:${String(name)}` });
  runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/screens.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, {
    exports, console, Error, TypeError, Object, Array, JSON, String, Number, Boolean, Math, Date, Promise, Set, Map,
    setTimeout, clearTimeout, FormData: FormDataStub,
    require: name => name === 'react' ? hook
      : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('next/link') ? 'link'
      : name.includes('next/navigation') ? { useRouter: () => ({ push() {}, replace() {} }) }
      : name.includes('motion/react') ? { motion: 'motion', useAnimationControls: () => ({ start: async () => {} }) }
      : name.includes('ui/') ? new Proxy({}, { get: () => 'ui' })
      : name.includes('social-provider') ? { useSocial: () => social }
      : name.includes('relationship-actions') ? { RelationshipActions: 'relationship-actions' }
      : name.includes('post-card') ? { PostCard: 'post-card' }
      : name.includes('viewers') ? { MediaGrid: 'media-grid' }
      : name.includes('lib/adapters') ? adapters
      : name.includes('lib/i18n') ? i18n
      : name.includes('social-relationship-contract') ? socialContract
      : name.includes('profile-contract') ? profileContract
      : name.includes('saved-contract') ? savedContract
      : any,
  }, { window: { location: { origin: 'http://localhost' } }, URL, URLSearchParams, process: { env: {} } });

  const flatten = tree => {
    if (Array.isArray(tree)) return tree.flatMap(flatten);
    if (!tree || typeof tree !== 'object') return [];
    // Expand local function components (Screen, ActionFeedback) so their real output is asserted.
    if (typeof tree.type === 'function') return flatten(tree.type(tree.props));
    return [tree, ...flatten(tree.props?.children)];
  };
  const textOf = node => {
    const parts = [];
    const walk = value => {
      if (typeof value === 'string' || typeof value === 'number') parts.push(String(value));
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value.props?.children);
    };
    walk(node.props?.children);
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  };
  const h = {
    calls,
    localeCalls,
    get nodes() { return nodes; },
    get self() { return saved; },
    render() {
      cursor = 0;
      nodes = flatten(exports[screen]({}));
      for (const run of effects.splice(0)) run();
      return nodes;
    },
    byName(name) { return nodes.find(node => node.props?.name === name); },
    byAction(action) { return nodes.find(node => node.props?.['data-action'] === action); },
    byData(dataKey, value) { return nodes.find(node => node.props?.[dataKey] === value); },
    text(selector) { const node = typeof selector === 'function' ? selector(nodes) : nodes.find(selector); return node ? textOf(node) : ''; },
    alerts() { return nodes.filter(node => node.props?.role === 'alert').map(textOf); },
    statuses() { return nodes.filter(node => node.props?.role === 'status').map(textOf); },
    /** What the browser would submit, read from the rendered defaults. */
    formValues() {
      values = {};
      for (const node of nodes) {
        const name = node.props?.name;
        if (!name) continue;
        if (node.props.type === 'checkbox') { if (node.props.defaultChecked) values[name] = 'on'; continue; }
        if (node.props.type === 'file') continue;
        if (node.props.defaultValue !== undefined) values[name] = String(node.props.defaultValue);
      }
      return values;
    },
    async submit(overrides = {}) {
      const formKey = screen === 'EditProfileScreen' ? 'profile-edit' : 'settings';
      const form = h.byData('data-form', formKey);
      assert.ok(form, `the form must keep data-form="${formKey}"`);
      h.formValues();
      Object.assign(values, overrides);
      form.props.onSubmit({ preventDefault() {} });
      await settle();
      h.render();
    },
    async pickFile(kind, file) {
      const input = h.byData('data-input', kind);
      assert.ok(input, `missing file input for ${kind}`);
      await input.props.onChange({ target: { files: [file], value: file.name } });
      await settle();
      h.render();
    },
  };
  h.render(); h.render();
  return h;
}

const png = size => ({ type: 'image/png', size, name: 'avatar.png' });

// AC1: EditProfileScreen hydrates profile fields separately from SettingsScreen.
test('AC1: EditProfileScreen hydrates name, bio, location, workplace, dob, gender and keeps settings separate', () => {
  const h = settingsHarness({ screen: 'EditProfileScreen' });
  const values = h.formValues();
  assert.equal(values.name, 'Thiên Sơn');
  assert.equal(values.bio, 'Hồ sơ từ backend');
  assert.equal(values.location, 'TP. Hồ Chí Minh');
  assert.equal(values.workplace, 'UIT');
  assert.equal(values.dob, '2000-01-01');
  assert.equal(values.gender, 'OTHER');
  assert.equal(h.byName('theme'), undefined, 'EditProfileScreen omits theme preference');
  assert.equal(h.byName('locale'), undefined, 'EditProfileScreen omits locale preference');
  assert.equal(h.byName('dob').props.type, 'date', 'dob uses a native date input so YYYY-MM-DD is guaranteed');
  const options = [];
  const walk = value => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === 'object') options.push(value.props?.value);
  };
  walk(h.byName('gender').props.children);
  assert.deepEqual(options.filter(value => value !== undefined), ['', 'MALE', 'FEMALE', 'OTHER'], 'gender offers the exact user-service enum plus an empty choice');

  const s = settingsHarness({ screen: 'SettingsScreen' });
  assert.equal(s.formValues().readReceiptsEnabled, 'on', 'SettingsScreen keeps read-receipt toggle');
  assert.equal(s.byName('name'), undefined, 'SettingsScreen omits profile name field');
  assert.equal(s.byName('bio'), undefined, 'SettingsScreen omits profile bio field');
  assert.equal(s.byData('data-input', 'avatar'), undefined, 'SettingsScreen omits avatar upload');
});

test('AC1: EditProfileScreen preserves upload controls and profile hooks', () => {
  const h = settingsHarness({ screen: 'EditProfileScreen' });
  assert.equal(h.byData('data-form', 'profile-edit').type, 'form');
  for (const name of ['name', 'bio', 'location']) assert.ok(h.byName(name), `[name="${name}"] must survive`);
  const avatar = h.byData('data-input', 'avatar'), cover = h.byData('data-input', 'cover');
  for (const input of [avatar, cover]) {
    assert.equal(input.props.type, 'file');
    assert.equal(input.props.accept, 'image/jpeg,image/png,image/gif,image/webp');
  }
  assert.ok(h.byAction('upload-avatar') && h.byAction('upload-cover'), 'the upload controls are addressable');
});

// Review Focus #1: a blank LocalDate/Gender is omitted, never serialized as "".
test('AC1 / Review Focus #1: submit sends every field and omits a blank dob and gender', async () => {
  const h = settingsHarness({ screen: 'EditProfileScreen' });
  await h.submit({ workplace: 'Đại học UIT', dob: '2002-05-14', gender: 'FEMALE' });
  assert.deepEqual(h.calls[0], ['updateProfile', {
    name: 'Thiên Sơn', bio: 'Hồ sơ từ backend', location: 'TP. Hồ Chí Minh',
    workplace: 'Đại học UIT', dob: '2002-05-14', gender: 'FEMALE', readReceiptsEnabled: true,
  }]);
  assert.ok(h.statuses().some(text => /Đã lưu hồ sơ|Profile saved/.test(text)), 'a saved profile is announced with role="status"');

  await h.submit({ dob: '', gender: '', workplace: '' });
  assert.deepEqual(h.calls[1], ['updateProfile', {
    name: 'Thiên Sơn', bio: 'Hồ sơ từ backend', location: 'TP. Hồ Chí Minh',
    workplace: '', readReceiptsEnabled: true,
  }]);
  assert.ok(!('dob' in h.calls[1][1]) && !('gender' in h.calls[1][1]), 'an empty string would be an HTTP 400 from Spring');
});

test('AC1: an invalid or future dob is refused in the form and never saved', async () => {
  const h = settingsHarness({ screen: 'EditProfileScreen' });
  await h.submit({ dob: '2999-01-01' });
  assert.deepEqual(h.calls, [], 'no request is attempted for an invalid date');
  assert.ok(h.alerts().some(text => text.includes('tương lai')), 'the rejection is announced with role="alert"');
});

// Review Focus #2: reject before the upload, not after the servlet 413/415.
test('AC1 / Review Focus #2: avatar and cover reject a non-image or >10 MB file with role="alert"', async () => {
  const h = settingsHarness({ screen: 'EditProfileScreen' });
  await h.pickFile('avatar', { type: 'video/mp4', size: 2048, name: 'clip.mp4' });
  assert.ok(h.alerts().some(text => text.includes('JPG, PNG, GIF')), 'the avatar alert names the accepted formats');
  await h.pickFile('cover', { type: 'image/png', size: 10 * 1024 * 1024 + 1, name: 'huge.png' });
  assert.ok(h.alerts().some(text => text.includes('10 MB')), 'the cover alert names the size ceiling');
  await h.pickFile('avatar', { type: 'image/png', size: 0, name: 'empty.png' });
  assert.deepEqual(h.calls, [], 'an invalid file never reaches updateAvatar/updateCover');
});

test('AC1: a valid image uploads immediately, stops form bubbling, and is announced', async () => {
  const h = settingsHarness({ screen: 'EditProfileScreen' });
  for (const kind of ['avatar', 'cover']) {
    let stopped = 0;
    const input = h.byData('data-input', kind);
    await input.props.onChange({
      target: { files: [png(1024)], value: `${kind}.png` },
      stopPropagation() { stopped += 1; },
    });
    await settle();
    h.render();
    assert.equal(stopped, 1, `${kind} change must stop bubbling to the profile form`);
  }
  await h.pickFile('avatar', png(4096));
  assert.equal(h.calls[2][0], 'updateAvatar');
  assert.equal(h.calls[2][1].size, 4096);
  assert.ok(h.statuses().some(text => text.includes('Đã cập nhật ảnh đại diện')), 'the avatar success is announced');
  await h.pickFile('cover', { type: 'image/webp', size: 8192, name: 'cover.webp' });
  assert.equal(h.calls[3][0], 'updateCover');
  assert.ok(h.statuses().some(text => text.includes('Đã cập nhật ảnh bìa')), 'the cover success is announced');
});

test('AC1: an upload failure surfaces the mapped message, never the raw Backend text', async () => {
  const h = settingsHarness({
    screen: 'EditProfileScreen',
    updateAvatar: () => { throw Object.assign(new Error('Maximum upload size exceeded'), { status: 413 }); },
  });
  await h.pickFile('avatar', png(4096));
  const alerts = h.alerts();
  assert.ok(alerts.some(text => text.includes('10 MB')), alerts.join(' | '));
  assert.ok(!alerts.some(text => text.includes('Maximum upload size exceeded')), 'raw English internals never reach the screen');
});

// Review Focus #3: a failed save keeps the user's draft exactly as typed.
test('AC1 / Review Focus #3: a failed save shows role="alert" and leaves the draft untouched', async () => {
  const h = settingsHarness({ screen: 'EditProfileScreen', updateProfile: () => { throw new Error('Profile save failed'); } });
  await h.submit({ name: 'Thiên Sơn đã cập nhật' });
  assert.ok(h.alerts().some(text => /Không thể lưu hồ sơ/.test(text)), 'the failure is announced');
  assert.ok(!h.alerts().some(text => text.includes('Profile save failed')), 'raw text stays hidden');
  assert.equal(h.byName('name').props.defaultValue, 'Thiên Sơn', 'the uncontrolled field keeps its DOM value, so the draft survives');
  assert.equal(h.self.name, 'Thiên Sơn', 'nothing was persisted optimistically');
});

test('SettingsScreen exposes language selector (vi/en) and updates locale without leaking stale Vietnamese status', async () => {
  const h = settingsHarness({ locale: 'vi' });
  const select = h.byName('locale');
  assert.ok(select, 'SettingsScreen renders a locale select');
  assert.equal(select.props.defaultValue, 'vi');

  let stopped = 0;
  select.props.onChange({ target: { value: 'en' }, stopPropagation() { stopped += 1; } });
  h.render();
  assert.equal(stopped, 1, 'locale switch stops bubbling so form does not stamp stale-language dirty copy');
  assert.ok(h.localeCalls.includes('en'), 'locale switch applies immediately');
  assert.ok(!h.statuses().some(text => text.includes('Có thay đổi chưa lưu')), 'no stale Vietnamese dirty string leaks into English view');

  // Dirty status re-renders dynamically in English when form changes
  h.byData('data-form', 'settings').props.onChange();
  h.render();
  assert.ok(h.statuses().some(text => text.includes('Unsaved changes.')), 'dirty status uses active English locale');
});

test('F4: EditProfileScreen layers avatar container above cover (z-20) and shows 10 MB hint strictly once when location/workplace are blank', () => {
  const h = settingsHarness({
    screen: 'EditProfileScreen',
    self: { ...SELF, location: '', workplace: '' },
  });
  const avatarWrapper = h.nodes.find(
    node => typeof node.props?.className === 'string' && node.props.className.includes('-mt-10'),
  );
  assert.ok(avatarWrapper, 'overlapping avatar wrapper exists');
  assert.match(avatarWrapper.props.className, /\bz-20\b/, 'avatar wrapper uses z-20 above cover z-10');

  const hintNodes = h.nodes.filter(
    node => node.type === 'p' && typeof node.props?.children === 'string' && node.props.children.includes('10 MB'),
  );
  assert.equal(hintNodes.length, 1, `expected 10 MB hint paragraph exactly once, found ${hintNodes.length}`);
});
