import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

/**
 * SE214-38 / AT-37: the blocked badge, the relationship error and the danger button are
 * 11-12px text, so their colour must come from a token that clears WCAG AA in both themes.
 * `#cc3d53` only reaches 4.28:1 on the dark surface, which is why the dark theme overrides it.
 */
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/[\r]/g, '');
const tokens = read('../src/app/legacy-layout.css');
const themeTokens = read('../src/app/tokens.css');
const globals = read('../src/app/globals.css');

const block = (source, selector) => {
  const start = source.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} block exists`);
  return source.slice(start, source.indexOf('}', start));
};
const luminance = hex => {
  const channels = [1, 3, 5]
    .map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};
const ratio = (foreground, background) => {
  const [high, low] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
};

test('AT-37: the danger tokens are declared per theme and clear WCAG AA on their surface', () => {
  const light = block(tokens, ':root,\n[data-theme="light"]');
  const themeLight = block(themeTokens, ':root,\n[data-theme="light"]');
  assert.match(light, /--danger: #b42c43/);
  assert.match(light, /--danger-hover-bg: #b42c43/);
  assert.match(light, /--danger-hover-text: #ffffff/);
  assert.match(themeLight, /--danger: #b42c43/);
  assert.match(themeLight, /--danger-hover-bg: #b42c43/);

  const dark = block(tokens, '[data-theme="dark"]');
  const danger = /--danger: (#[0-9a-f]{6})/.exec(dark)?.[1];
  const hoverBackground = /--danger-hover-bg: (#[0-9a-f]{6})/.exec(dark)?.[1];
  const hoverText = /--danger-hover-text: (#[0-9a-f]{6})/.exec(dark)?.[1];
  assert.ok(danger && hoverBackground && hoverText, 'the dark theme overrides all three tokens');
  assert.notEqual(danger, '#b42c43', 'the light-theme red is too dark on the dark surface');

  assert.ok(ratio(danger, '#121318') >= 4.5, `dark danger text ${danger} must clear AA on #121318`);
  assert.ok(ratio('#b42c43', '#ffffff') >= 4.5, 'light danger text must clear AA on #ffffff');
  assert.ok(ratio('#b42c43', '#f2f0ec') >= 4.5, 'light danger text must clear AA on #f2f0ec canvas');
  assert.ok(ratio(hoverText, hoverBackground) >= 4.5, `the hover fill ${hoverBackground} must clear AA with its label`);
});

test('AT-37: badge, error and danger button read the token instead of a hardcoded red', () => {
  for (const selector of ['.relationship-badge[data-tone="blocked"]', '.relationship-error', '.danger-btn']) {
    assert.match(block(globals, selector), /var\(--danger\)/, `${selector} uses the token`);
  }
  assert.match(block(globals, '.danger-btn:hover'), /var\(--danger-hover-bg\)/);
  assert.match(block(globals, '.danger-btn:hover'), /var\(--danger-hover-text\)/);
  assert.doesNotMatch(globals, /#cc3d53/, 'no surface hardcodes the light-theme red any more');
});
