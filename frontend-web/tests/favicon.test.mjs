import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('VibeSocial App Router icon set exists with valid SVG, ICO, and 180x180 Apple PNG formats', () => {
  const svg = readFileSync(new URL('../src/app/icon.svg', import.meta.url), 'utf8');
  assert.match(svg, /^<svg\b[^>]*viewBox="0 0 64 64"/, 'icon.svg has valid root viewBox');
  assert.ok(svg.includes('#0c0d10') && svg.includes('#d6b685'), 'icon.svg uses Noir Champagne palette');
  assert.equal(/linearGradient|radialGradient/i.test(svg), false, 'icon.svg keeps zero-gradient design rule');

  const ico = readFileSync(new URL('../src/app/favicon.ico', import.meta.url));
  assert.ok(ico.length > 100, 'favicon.ico is non-empty');
  assert.equal(ico.readUInt16LE(0), 0, 'ICO reserved header is 0');
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type is 1 (icon)');
  assert.ok(ico.readUInt16LE(4) >= 2, 'favicon.ico embeds multiple sizes (16x16 & 32x32)');

  const png = readFileSync(new URL('../src/app/apple-icon.png', import.meta.url));
  assert.deepEqual(Array.from(png.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'apple-icon.png has valid PNG signature');
  assert.equal(png.readUInt32BE(16), 180, 'apple-icon.png width is 180px');
  assert.equal(png.readUInt32BE(20), 180, 'apple-icon.png height is 180px');
});
