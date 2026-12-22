import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import * as utils from '../src/lib/utils.ts';

const jsx = (type, props, key) => ({ type, key, props });

function flatten(tree) {
  if (Array.isArray(tree)) return tree.flatMap(flatten);
  if (!tree || typeof tree !== 'object') return [];
  if (typeof tree.type === 'function') return flatten(tree.type(tree.props ?? {}));
  return [tree, ...flatten(tree.props?.children)];
}

function loadSkeletonModule() {
  const exports = {};
  runInNewContext(
    ts.transpileModule(
      readFileSync(new URL('../src/components/ui/skeleton.tsx', import.meta.url), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } },
    ).outputText,
    {
      exports,
      Array,
      Math,
      Object,
      String,
      require: name => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
        if (name === '@/lib/utils') return utils;
        throw new Error(`Unexpected require in skeleton.tsx: ${name}`);
      },
    },
  );
  return exports;
}

const skeletons = loadSkeletonModule();

test('Skeleton renders warm-tinted animate-pulse primitive with reduced-motion fallback and className merge', () => {
  const nodes = flatten(skeletons.Skeleton({ className: 'h-10 w-32 rounded-full', 'data-testid': 'custom-skel' }));
  const root = nodes.find(n => n.props?.['data-testid'] === 'custom-skel');
  assert.ok(root);
  assert.equal(root.props['data-slot'], 'skeleton');
  assert.equal(root.props['aria-hidden'], 'true');
  assert.match(root.props.className, /\banimate-pulse\b/);
  assert.match(root.props.className, /\bmotion-reduce:animate-none\b/);
  assert.match(root.props.className, /--surface-subtle/);
  assert.match(root.props.className, /\bh-10\b/);
  assert.match(root.props.className, /\bw-32\b/);
});

test('AppShellSkeleton renders accessible status shell with topbar, spinner, sidebar, and feed skeletons', () => {
  const nodes = flatten(skeletons.AppShellSkeleton());
  const root = nodes.find(n => n.props?.['data-testid'] === 'app-shell-skeleton');
  assert.ok(root);
  assert.equal(root.props.role, 'status');
  assert.equal(root.props['aria-busy'], 'true');
  assert.ok(nodes.some(n => n.type === 'header' && String(n.props?.className).includes('pill-dock')));
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'app-shell-spinner' && String(n.props?.className).includes('animate-spin')));
  assert.ok(nodes.some(n => n.type === 'main' && n.props?.id !== 'mainContent'));
  assert.ok(nodes.some(n => n.type === 'aside' && String(n.props?.className).includes('social-left-rail')));
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'post-card-skeleton'));

  const enNodes = flatten(skeletons.AppShellSkeleton({ label: 'Restoring session…' }));
  const enRoot = enNodes.find(n => n.props?.['data-testid'] === 'app-shell-skeleton');
  assert.equal(enRoot?.props['aria-label'], 'Restoring session…');
});

test('PostCardSkeleton and PlaceCardSkeleton render requested card counts with clamped bounds', () => {
  const posts3 = flatten(skeletons.PostCardSkeleton({ count: 3 }));
  assert.equal(posts3.filter(n => n.props?.className === 'bento-shell').length, 3);

  const postsMin = flatten(skeletons.PostCardSkeleton({ count: 0 }));
  assert.equal(postsMin.filter(n => n.props?.className === 'bento-shell').length, 1);

  const places4 = flatten(skeletons.PlaceCardSkeleton({ count: 4 }));
  assert.equal(places4.filter(n => n.props?.className === 'bento-shell').length, 4);
});

test('ProfileHeaderSkeleton and PlaceDetailSkeleton expose stable testids and animated placeholders', () => {
  const profileNodes = flatten(skeletons.ProfileHeaderSkeleton());
  assert.ok(profileNodes.some(n => n.props?.['data-testid'] === 'profile-header-skeleton'));
  assert.ok(profileNodes.some(n => n.props?.['data-slot'] === 'skeleton'));

  const detailNodes = flatten(skeletons.PlaceDetailSkeleton());
  assert.ok(detailNodes.some(n => n.props?.['data-testid'] === 'place-detail-skeleton'));
  assert.ok(detailNodes.some(n => n.props?.['data-testid'] === 'post-card-skeleton'));
});
