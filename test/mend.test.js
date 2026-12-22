import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PartialParser, mend } from '../src/index.js';

const types = (text) => [...new Set(mend(text).repairs.map((r) => r.type))].sort();
const gives = (text, json, ...expected) => {
  assert.equal(mend(text).json, json, text);
  assert.deepEqual(types(text), expected.sort(), text);
};

test('safe repairs', () => {
  gives('{"a": [1, 2,],}', '{"a": [1, 2]}', 'trailing-comma');
  gives("{'a': 'it\\'s \"x\"'}", '{"a": "it\'s \\"x\\""}', 'quotes', 'escape');
  gives('{a: 1, $b-c: 2}', '{"a": 1, "$b-c": 2}', 'unquoted-key');
  gives('{"a": True, "b": None}', '{"a": true, "b": null}', 'literal');
  gives('{"a": .5, "b": +1, "c": 0x1F, "d": 1_000, "e": 5.}', '{"a": 0.5, "b": 1, "c": 31, "d": 1000, "e": 5}', 'number');
  gives('{"a": "line\nbreak\t"}', '{"a": "line\\nbreak\\t"}', 'raw-control');
  gives('{"a": 1} // done', '{"a": 1}', 'surrounding-text');
  gives('{"a": /* x */ 1}', '{"a":  1}', 'comment');
  gives('{"a": "one" + \'two\'}', '{"a": "onetwo"}', 'concatenation', 'quotes');
  gives('{“a”: “b”}', '{"a": "b"}', 'quotes');
  gives('{"a": """two\n"lines" """}', '{"a": "two\\n\\"lines\\" "}', 'quotes');
});

test('guesses are marked as such', () => {
  gives('{"a": "x" "b": 1}', '{"a": "x", "b": 1}', 'missing-comma');
  gives('{"a" 1}', '{"a" :1}', 'missing-colon');
  gives('{"a": "x,\n"b": 1}', '{"a": "x",\n"b": 1}', 'missing-quote');
  gives('{"a": "x\n\n  "b": 1}', '{"a": "x",\n\n  "b": 1}', 'missing-quote', 'missing-comma');
  gives('{"a": "x\n}', '{"a": "x"\n}', 'missing-quote');
  gives('{"a": [1, 2}', '{"a": [1, 2]}', 'missing-brace');
  gives('"a": 1}', '{"a": 1}', 'missing-brace');
  gives('{"a": 1}}', '{"a": 1}', 'extra-brace');
  gives('{"a": in progress, "d": 2024-01-02}', '{"a": "in progress", "d": "2024-01-02"}', 'unquoted-value');
  gives('{"a": 007}', '{"a": "007"}', 'unquoted-value');
  gives('{"a": 1,234,567, "b": 1}', '{"a": 1234567, "b": 1}', 'thousands');
  gives('{"a": NaN, "b": ObjectId("x"), "c": (1, 2)}', '{"a": null, "b": "x", "c": [1, 2]}', 'not-a-number', 'call', 'tuple');
  gives('{"a": constructor}', '{"a": "constructor"}', 'unquoted-value');
  for (const text of ['{"a": "x" "b": 1}', '{"a": [1}', '{"a": NaN}', '{"a": 1', '{"a": 007}']) assert.throws(() => mend(text, { strict: true }), { name: 'NeedsGuessing' }, text);
});

test('quotes inside a string', () => {
  gives('{"a": "He said "hi", then left", "b": 2}', '{"a": "He said \\"hi\\", then left", "b": 2}', 'inner-quote');
  gives('["the "x" key", "y"]', '["the \\"x\\" key", "y"]', 'inner-quote');
  gives('{"code": "print("a", "b")\n}\n"}', '{"code": "print(\\"a\\", \\"b\\")\\n}\\n"}', 'inner-quote', 'raw-control');
});

test('backslashes that nobody escaped', () => {
  gives('{"p": "C:\\Users\\new\\table"}', '{"p": "C:\\\\Users\\\\new\\\\table"}', 'backslash');
  gives('{"re": "\\bfoo\\d+"}', '{"re": "\\\\bfoo\\\\d+"}', 'backslash');
  gives('{"a": "tab\\t and \\u0041",}', '{"a": "tab\\t and \\u0041"}', 'trailing-comma');
});

test('cut-off answers: everything is closed and reported as incomplete', () => {
  const cut = (text, json) => { const r = mend(text); assert.equal(r.json, json, text); assert.equal(r.complete, false, text); };
  cut('{"items": [{"t": "abc"}, {"t": "de', '{"items": [{"t": "abc"}, {"t": "de"}]}');
  cut('{"a": 1, "b', '{"a": 1 }');
  cut('{"a": 1, "b": ', '{"a": 1 }');
  cut('{"a": "x\\u00', '{"a": "x"}');
  cut('{"a": "x\\', '{"a": "x"}');
  cut('```json\n{"a": [1, 2\n```\nDone!', '{"a": [1, 2\n]}');
  cut('[1, 2, ...]', '[1, 2 ]');
  assert.match(mend('{"price": 12').repairs[0].message, /the number 12 may be cut short/);
});

test('a brace too many in the middle does not lose the rest', () => {
  gives('{"a": {"b": 1}}, "c": 2}', '{"a": {"b": 1}, "c": 2}', 'extra-brace');
  const lost = mend('{"a": 1}, "c": oops oops: [');
  assert.equal(lost.complete, false);
  assert.ok(lost.repairs.some((r) => r.type === 'lost-tail'));
});

test('finding the JSON in the text', () => {
  gives('As in [1], see {"x": 1, "y": [2,3]} and [docs](http://a.b)', '{"x": 1, "y": [2,3]}', 'surrounding-text');
  gives('Use {name} like this:\n```js\nconst a = 1;\n```\n```json\n{"x": 1,}\n```', '{"x": 1}', 'surrounding-text', 'trailing-comma');
  gives('{"a":1}\n{"a":2}', '[{"a":1},\n{"a":2}]', 'several-values');
  gives('First {"a": 1} or better {"a": 1, "b": 2}', '{"a": 1, "b": 2}', 'several-values', 'surrounding-text');
  gives('{\\"a\\": \\"b\\\\nc\\"}', '{"a": "b\\nc"}', 'escaped-json');
  gives('True', 'true', 'literal');
  for (const text of ['', 'no json', 'Use {curly} braces and [see below](x).', '{"a", "b"}', 'hello: world']) assert.throws(() => mend(text), { name: 'Unmendable' }, text);
});

test('digits, key order, duplicates and __proto__ survive a repair', () => {
  const text = '{"n": 12345678901234567890, "2": 1.0, "1": 1e400, "1": -0, "__proto__": {"x": 1},}';
  assert.equal(mend(text).json, text.replace(',}', '}'));
});

test('positions are lines and columns of the original text', () => {
  const [first, second] = mend('Hi:\n{"a": 1,\n "b": True}').repairs;
  assert.deepEqual([first.type, first.line, first.column], ['surrounding-text', 1, 1]);
  assert.deepEqual([second.type, second.line, second.column, second.guess], ['literal', 3, 7, false]);
});

test('hostile input: deep nesting and long junk stay cheap', () => {
  assert.throws(() => mend('['.repeat(100000)), { name: 'Unmendable' });
  const started = Date.now();
  for (const text of ['[ '.repeat(400) + 'x '.repeat(50000), `{"a": "${'x" '.repeat(20000)}`, `{"a": "${'",'.repeat(20000)}"}`, '{'.repeat(20000), `{"a": 1${' '.repeat(100000)}`, '"'.repeat(20000), `{"a": "${'\n'.repeat(50000)}`]) {
    try { mend(text); } catch (error) { assert.equal(error.name, 'Unmendable'); }
  }
  assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
});

test('PartialParser shows data as it arrives', () => {
  const p = new PartialParser();
  const seen = [];
  for (const piece of ['Sure!\n```json\n{"tit', 'le": "Te', 'a", "n": 1', '2, "ok": tr', 'ue, "tags": ["a', '"]}', '\n```']) seen.push(p.push(piece).value);
  assert.deepEqual(seen, [{}, { title: 'Te' }, { title: 'Tea' }, { title: 'Tea', n: 12 }, { title: 'Tea', n: 12, ok: true, tags: ['a'] }, { title: 'Tea', n: 12, ok: true, tags: ['a'] }, { title: 'Tea', n: 12, ok: true, tags: ['a'] }]);
  assert.equal(p.complete, true);
  assert.deepEqual(p.finish({ strict: true }).value, seen.at(-1));
  assert.equal(new PartialParser().push('Let me think').value, undefined);
});
