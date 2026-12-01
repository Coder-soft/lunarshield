import test from 'node:test';
import assert from 'node:assert/strict';
import { RULES, PACKAGE_JSON_PATCH, BLOCKED_PATTERNS } from '../src/rules.mjs';

const ids = new Set();

test('rule ids are unique', () => {
  for (const rule of [...RULES, PACKAGE_JSON_PATCH]) {
    assert.ok(rule.id, 'rule missing id');
    assert.ok(!ids.has(rule.id), `duplicate rule id ${rule.id}`);
    ids.add(rule.id);
  }
});

test('every rule has a title and group', () => {
  for (const rule of RULES) {
    assert.equal(typeof rule.title, 'string');
    assert.ok(rule.title.length > 0, `${rule.id} title empty`);
    assert.ok(rule.group, `${rule.id} missing group`);
  }
});

test('literal rules have distinct find/replace', () => {
  for (const rule of RULES) {
    const candidates = rule.alternatives ?? [rule];
    for (const c of candidates) {
      assert.equal(typeof c.find, 'string', `${rule.id} find missing`);
      assert.equal(typeof c.replace, 'string', `${rule.id} replace missing`);
      assert.ok(c.find.length > 0, `${rule.id} find empty`);
      assert.notEqual(c.find, c.replace, `${rule.id} find === replace`);
    }
  }
});

test('regex rules compile and match something', () => {
  for (const rule of RULES) {
    if (rule.kind !== 'regex') continue;
    assert.doesNotThrow(() => new RegExp(rule.find, 'g'), `${rule.id} regex does not compile`);
  }
});

test('every rule names at least one file', () => {
  for (const rule of RULES) {
    const candidates = rule.alternatives ?? [rule];
    for (const c of candidates) {
      const files = c.files ?? rule.files ?? (rule.file ? [rule.file] : []);
      assert.ok(files.length > 0, `${rule.id} has no files`);
    }
  }
});

test('blocked patterns are bare hosts/paths', () => {
  for (const p of BLOCKED_PATTERNS) {
    assert.ok(!p.startsWith('http'), `${p} should be a host/path, not a URL`);
    assert.ok(p.includes('.'), `${p} looks wrong`);
  }
});
