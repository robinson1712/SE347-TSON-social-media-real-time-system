import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r/g, '');

const block = (source, selector) => {
  const start = source.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} block exists`);
  return source.slice(start, source.indexOf('}', start));
};

test('tokens.css defines Noir Champagne quiet luxury tokens without gradients or green colors', () => {
  const tokensCss = read('../src/app/tokens.css');
  const light = block(tokensCss, ':root,\n[data-theme="light"]');
  assert.match(light, /--surface-canvas:\s*#f2f0ec/);
  assert.match(light, /--surface-card:\s*rgba\(255,\s*255,\s*255,\s*0\.82\)/);
  assert.match(light, /--surface-subtle:\s*rgba\(23,\s*22,\s*20,\s*0\.045\)/);
  assert.match(light, /--text-main:\s*#171614/);
  assert.match(light, /--accent:\s*#8c6a3b/);
  assert.match(light, /--status-open:\s*#3b6b94/);
  assert.match(light, /--score-amber:\s*#82591b/);
  assert.match(light, /--danger:\s*#b42c43/);

  const dark = block(tokensCss, '[data-theme="dark"],\n.dark');
  assert.match(dark, /--surface-canvas:\s*#0c0d10/);
  assert.match(dark, /--surface-card:\s*rgba\(20,\s*21,\s*26,\s*0\.76\)/);
  assert.match(dark, /--surface-subtle:\s*rgba\(255,\s*255,\s*255,\s*0\.045\)/);
  assert.match(dark, /--text-main:\s*#f4f1ec/);
  assert.match(dark, /--accent:\s*#d6b685/);
  assert.match(dark, /--status-open:\s*#7da8cc/);
  assert.match(dark, /--score-amber:\s*#d6b685/);
  assert.doesNotMatch(tokensCss, /#059669|#34d399|#10b981/i);
  assert.doesNotMatch(tokensCss, /linear-gradient|radial-gradient/i);
});

test('legacy pastel fills are removed from legacy-layout.css and globals.css', () => {
  const legacy = read('../src/app/legacy-layout.css');
  const globals = read('../src/app/globals.css');
  assert.doesNotMatch(legacy, /#ddecff/i);
  assert.doesNotMatch(legacy, /#fff5e3/i);
  assert.doesNotMatch(globals, /#ddecff/i);
  assert.doesNotMatch(globals, /#fff5e3/i);
});

test('global styles enforce overflow-x: clip, Be Vietnam Pro font stack, and no transition: all', () => {
  const legacy = read('../src/app/legacy-layout.css');
  const globals = read('../src/app/globals.css');
  const tokensCss = read('../src/app/tokens.css');
  assert.match(globals, /@import\s+"\.\/tokens\.css";/);
  assert.match(tokensCss + '\n' + globals, /html,\s*body\s*\{[^}]*overflow-x:\s*clip/s);
  assert.match(tokensCss + '\n' + globals, /Be Vietnam Pro/);
  assert.doesNotMatch(globals, /"Segoe UI",\s*Arial/);
  assert.doesNotMatch(legacy, /transition:\s*all\b/);
  assert.doesNotMatch(globals, /transition:\s*all\b/);
  assert.doesNotMatch(tokensCss, /transition:\s*all\b/);
});

test('Spatial Bento cascade neutralizes legacy quick-nav, 200px thumbnail override, dialog override, screen-content cap, and login accents', () => {
  const globals = read('../src/app/globals.css');
  const loginCss = read('../src/app/login/login.css');

  // C1: .pill-dock .quick-nav neutralizes legacy mobile absolute positioning & hidden links
  assert.match(globals, /\.pill-dock\s+\.quick-nav\s*\{[^}]*position:\s*static/s);
  assert.match(globals, /\.pill-dock\s+\.quick-nav\s+a\s*\{[^}]*display:\s*inline-flex/s);

  // C2: legacy .post-photo-row / .post-photo-thumbnail rules do not clobber .bento-media-grid / .bento-media-item
  assert.match(globals, /\.post-photo-row:not\(\.bento-media-grid\)/);
  assert.match(globals, /\.post-photo-thumbnail:not\(\.bento-media-item\)/);

  // C3: .platform-dialog.comment-side-sheet overrides .platform-dialog later in globals.css
  const platformIdx = globals.indexOf('.platform-dialog[data-slot="dialog-content"]');
  const sheetIdx = globals.indexOf('.platform-dialog.comment-side-sheet[data-slot="dialog-content"]');
  assert.ok(platformIdx !== -1 && sheetIdx > platformIdx, 'comment-side-sheet rule must follow .platform-dialog');

  // I6: .screen-content max-width cap overridden
  assert.match(globals, /\.screen-content\s*\{[^}]*max-width:\s*none/s);

  // I2: login.css uses Spatial Bento tokens instead of legacy #282a32 / #b8463b / #ac453e
  assert.doesNotMatch(loginCss, /\.login-submit\s*\{[^}]*background:\s*#282a32/s);
  assert.doesNotMatch(loginCss, /\.brand-period\s*\{[^}]*color:\s*#b8463b/s);
  assert.doesNotMatch(loginCss, /\.world-content\s+h2\s+em\s*\{[^}]*color:\s*#ac453e/s);
  assert.doesNotMatch(loginCss, /\.login-form-content\s+h1\s*>\s*span\s*\{[^}]*color:\s*#ac453e/s);

  // Dark-mode WCAG AA tokens on /login error, help, divider, and dialog description
  assert.match(loginCss, /\.login-error\s*\{[^}]*color:\s*var\(--danger/s);
  assert.match(loginCss, /\.login-help\s*\{[^}]*color:\s*var\(--text-sub/s);
  assert.match(loginCss, /\.login-help-dialog\s+\[data-slot="dialog-description"\]\s*\{[^}]*color:\s*var\(--text-sub/s);

  // Pill dock badge allows multi-digit unread counts & comment-side-sheet is not duplicated in tokens.css
  assert.match(globals, /\.pill-dock\s+\.nav-item\s+\.badge\s*\{[^}]*width:\s*auto\s*!important[^}]*min-width:\s*18px\s*!important/s);
  // Desktop pill dock wraps #navMenu cleanly instead of clipping trailing/admin nav links
  assert.match(globals, /@media\s*\(min-width:\s*1024px\)\s*\{[^}]*\.pill-dock\s+#navMenu\s*\{[^}]*flex-wrap:\s*wrap\s*!important[^}]*overflow-x:\s*visible/s);
  const tokensCss = read('../src/app/tokens.css');
  assert.doesNotMatch(tokensCss, /\.comment-side-sheet\[data-slot="dialog-content"\]/);
});

test('#267: desktop left rail nav is at least 44px tall with 15px text and an accent active indicator', () => {
  const globals = read('../src/app/globals.css');
  const item = block(globals, '.social-left-rail #navMenu .nav-item');
  assert.match(item, /min-height:\s*46px/);
  assert.match(item, /padding:\s*10px 14px/);
  assert.match(item, /font-size:\s*15px/);
  assert.match(item, /gap:\s*12px/);
  const active = block(globals, '.social-left-rail #navMenu .nav-item.active');
  assert.match(active, /background:\s*var\(--accent-soft\)/);
  assert.match(active, /color:\s*var\(--accent-ink\)/);
  assert.match(block(globals, '.social-left-rail #navMenu .nav-item.active::before'), /background:\s*var\(--accent\)/);
});
