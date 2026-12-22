import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PartialParser, mend } from '../src/index.js';
import { SEED, randomTree, randomizer, squeeze, write } from './random.js';

const show = (text) => `SEED=${SEED}\n${JSON.stringify(text)}\n${text}`;

/** Write a tree the sloppy way. Every string is terminated and escaped as its own language demands. */
function writeSloppy(node, r) {
  const gap = () => (r.chance(0.7) ? '' : r.pick([' ', '\n  ', '\r\n', ' /* note, "x": 1 } */ ', ' // it\'s [\n', ' # hm\n']));
  const string = (s, isKey = false) => {
    if (r.chance(0.5)) return !isKey && r.chance(0.3) ? `"${JSON.stringify(s).slice(1, -1).replace(/\\(.)/g, (escape, c) => ({ n: '\n', t: '\t' }[c] ?? escape))}"` : JSON.stringify(s);
    return `'${JSON.stringify(s).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
  };
  const list = (items, open, close) => `${open}${gap()}${items.join(`${gap()},${gap()}`)}${items.length && r.chance(0.3) ? `${gap()},` : ''}${gap()}${close}`;
  const visit = (n) => {
    if (n.object) return list(n.object.map(([k, v]) => `${/^[\p{L}$_][\p{L}\p{N}_$]*$/u.test(k) && r.chance(0.4) ? k : string(k, true)}${gap()}:${gap()}${visit(v)}`), '{', '}');
    if (n.array) return list(n.array.map(visit), '[', ']');
    if (n.raw) return r.chance(0.5) ? ({ true: 'True', false: 'False', null: 'None' }[n.raw] ?? n.raw) : n.raw;
    return string(n.string);
  };
  return visit(node);
}

test('valid JSON is never changed, not even its white space', () => {
  const r = randomizer(SEED);
  for (let i = 0; i < 5000; i++) {
    const json = r.pick(['', ' ', '\n\t']) + write(randomTree(r)).replace(/"(?:[^"\\]|\\.)*"|[,:{}[\]]/g, (t) => (t[0] === '"' ? t : r.pick([t, `${t} `, `\r\n${t}`]))) + r.pick(['', '\n']);
    const result = mend(json, { strict: true });
    assert.equal(result.json, json, show(json));
    assert.equal(result.changed, false);
    assert.deepEqual(result.repairs, []);
  }
});

test('valid JSON inside prose or a fence is cut out exactly', () => {
  const r = randomizer(SEED + 1);
  for (let i = 0; i < 4000; i++) {
    const json = write(randomTree(r));
    if (json.length < 12) continue;
    const text = r.pick([(j) => `Here you go:\n${j}\nAnything else?`, (j) => `Sure.\n\n\`\`\`json\n${j}\n\`\`\`\nThe {name} is set, see [1].`, (j) => `<result>${j}</result>`, (j) => `\ufeff${j}`])(json);
    const result = mend(text, { strict: true });
    assert.equal(result.json, json, show(text));
    assert.equal(result.complete, true);
  }
});

test('sloppy but unambiguous JSON comes back exactly, also with --strict', () => {
  const r = randomizer(SEED + 2);
  for (let i = 0; i < 8000; i++) {
    const tree = randomTree(r);
    const text = writeSloppy(tree, r);
    let result;
    try { result = mend(text, { strict: true }); } catch (error) { assert.fail(`${error.message} ${JSON.stringify(error.repairs)}\n${show(text)}`); }
    assert.equal(squeeze(result.json), write(tree), show(text));
    assert.equal(result.complete, true, show(text));
  }
});

// What a cut-off document may look like: nothing invented, nothing but the last item touched.
function assertPrefix(partial, full, info) {
  if (typeof full === 'string') assert.ok(typeof partial === 'string' && full.startsWith(partial), info);
  else if (Array.isArray(full)) {
    assert.ok(Array.isArray(partial) && partial.length <= full.length, info);
    partial.forEach((v, i) => (i < partial.length - 1 ? assert.deepEqual(v, full[i], info) : assertPrefix(v, full[i], info)));
  } else if (full && typeof full === 'object') {
    const keys = Object.keys(partial);
    for (const k of keys) { assert.ok(Object.hasOwn(full, k), info); assertPrefix(partial[k], full[k], info); }
  } else assert.deepEqual(partial, full, info);
}

function hasRepeatedKeys(node) {
  if (node.object) return new Set(node.object.map(([k]) => k)).size < node.object.length || node.object.some(([, v]) => hasRepeatedKeys(v));
  return node.array?.some(hasRepeatedKeys) ?? false;
}

test('every beginning of a valid document gives a beginning of its data', () => {
  const r = randomizer(SEED + 3);
  for (let i = 0; i < 400; i++) {
    const tree = randomTree(r);
    if (hasRepeatedKeys(tree)) continue;
    const json = write(tree);
    const full = JSON.parse(json);
    for (let n = 1; n < json.length; n++) {
      const text = json.slice(0, n);
      const info = show(text);
      const mended = mend(text);
      assert.equal(mended.complete, false, info);
      // A number at the very end may be half a number; mend() keeps and reports it, the streaming parser waits.
      if (!/\d(?:\.|[eE][+-]?)?$/.test(text)) assertPrefix(mended.value, full, info);
      const stream = new PartialParser().push(text);
      assertPrefix(stream.value, full, info);
      assert.equal(stream.complete, false, info);
    }
    assert.equal(new PartialParser().push(json).complete, true);
  }
});

const WORDS = ['alpha', 'two words', 'Привет', 'end.', 'a-b', '100%'];

test('one missing comma or missing closers: the data survives and the guess is reported', () => {
  const r = randomizer(SEED + 4);
  for (let i = 0; i < 4000; i++) {
    const json = write(randomTree(r, { strings: WORDS, oddKeys: false }));
    const spaced = json.replace(/"(?:[^"\\]|\\.)*"|,/g, (t) => (t === ',' ? ',\n' : t));
    const commas = [...spaced.matchAll(/,\n/g)].map((m) => m.index);
    const closers = /[}\]]+$/.exec(json)[0].length;
    const damaged = commas.length && r.chance(0.6) ? (at) => spaced.slice(0, at) + spaced.slice(at + 1) : null;
    const text = damaged ? damaged(r.pick(commas)) : json.slice(0, json.length - 1 - r.int(closers));
    const result = mend(text);
    if (!damaged && /\d$/.test(text)) assert.ok(result.repairs.some((x) => /may be cut short/.test(x.message)), show(text));
    assert.equal(squeeze(result.json), json, show(text));
    assert.ok(result.repairs.some((x) => x.guess), show(text));
    assert.equal(result.complete, Boolean(damaged), show(text));
    assert.throws(() => mend(text, { strict: true }), { name: 'NeedsGuessing' }, show(text));
  }
});

test('any garbage gives valid JSON or a clean refusal', () => {
  const r = randomizer(SEED + 5);
  const noise = ['"', "'", '\\', '{', '}', '[', ']', ',', ':', '(', ')', '//', '/*', '*/', '#', '...', '```', '\n', ' ', '-', '.', '0', '1e', 'None', 'x', '+', '=>', '“', '`', '\ud83d', 'u00', 'NaN'];
  for (let i = 0; i < 8000; i++) {
    let text = r.chance(0.5) ? write(randomTree(r)) : '';
    for (let k = 1 + r.int(12); k > 0; k--) {
      const at = r.int(text.length + 1);
      text = text.slice(0, at) + r.pick(noise) + text.slice(at + r.int(3));
    }
    for (const options of [{}, { partial: true }]) {
      try {
        const { json, value } = mend(text, options);
        assert.deepEqual(JSON.parse(json), value);
      } catch (error) {
        assert.equal(error.name, 'Unmendable', `${error.stack}\n${show(text)}`);
      }
    }
  }
});
