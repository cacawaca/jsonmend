import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/jsonmend.js', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'jsonmend-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const run = (args, input = '') => spawnSync(process.execPath, [BIN, ...args], { input, encoding: 'utf8' });

test('exit codes', () => {
  assert.equal(run(['--help']).status, 0);
  assert.match(run(['--version']).stdout, /^\d+\.\d+\.\d+\n$/);
  for (const args of [['--nope'], ['a', 'b'], ['--write'], ['x', '--write', '--json']]) assert.equal(run(args, '{}').status, 2, args.join(' '));
  const missing = run([join(dir, 'missing.json')]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /^Cannot access .*missing\.json: no such file\n$/);
  assert.deepEqual([run([], 'nothing').status, run([], 'nothing').stderr], [1, 'No JSON found in the text.\n']);
  assert.equal(run([], '{"a": 1,}').status, 0);
  assert.equal(run([], '{"a": [1').status, 3);
  assert.equal(run(['--strict'], '{"a": 1,}').status, 0);
  const strict = run(['--strict'], '{"a": [1}');
  assert.deepEqual([strict.status, strict.stdout], [1, '']);
  assert.match(strict.stderr, /needs a guess, so --strict refuses:\n {2}1:9 added a missing brace/);
});

test('valid input passes through byte for byte', () => {
  for (const json of ['{"a" : 1.0}', '{\r\n  "ключ": 12345678901234567890\r\n}\r\n', '[]\n\n']) {
    const out = run([], json);
    assert.deepEqual([out.stdout, out.stderr, out.status], [json, '', 0]);
  }
});

test('--pretty moves only white space', () => {
  assert.equal(run(['-p', '-q'], '{"2":[1.0,{ }],"1":"a, {b}: \\"c\\"",\'x\':[ ]}').stdout, '{\n  "2": [\n    1.0,\n    {}\n  ],\n  "1": "a, {b}: \\"c\\"",\n  "x": []\n}\n');
});

test('--write changes the file only when needed, --json gives data', () => {
  const path = join(dir, 'данные.json');
  writeFileSync(path, "{'имя': 'Ann',}");
  assert.match(run(['--write', path]).stderr, /written/);
  assert.equal(readFileSync(path, 'utf8'), '{"имя": "Ann"}');
  utimesSync(path, 1000, 1000);
  assert.match(run(['--write', path]).stderr, /already valid, not changed/);
  assert.equal(statSync(path).mtimeMs, 1000000);
  const data = JSON.parse(run(['--json'], '{"a": 1,').stdout);
  assert.equal(data.complete, false);
  assert.deepEqual(data.repairs.map((r) => r.type), ['truncated']);
});
