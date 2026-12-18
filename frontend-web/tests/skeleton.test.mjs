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

test('AppShellSkeleton renders animated skeleton, spinner, and omits premature #mainContent', () => {
  const nodes = flatten(skeletons.AppShellSkeleton());
  const root = nodes.find(n => n.props?.['data-testid'] === 'app-shell-skeleton');
  assert.ok(root);
  assert.equal(root.props.role, 'status');
  assert.equal(root.props['aria-busy'], 'true');
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'app-shell-spinner' && String(n.props?.className).includes('animate-spin')));
  assert.ok(nodes.some(n => n.type === 'main' && n.props?.id !== 'mainContent'));
  assert.ok(nodes.some(n => n.props?.['data-testid'] === 'post-card-skeleton'));
});
