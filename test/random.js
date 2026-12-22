// Seeded generator: a failing run prints its seed, and SEED=<n> node --test repeats it.
export const SEED = Number(process.env.SEED ?? Date.now() % 1e9);

export function randomizer(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n) => Math.floor(next() * n);
  return { next, int, pick: (list) => list[int(list.length)], chance: (p) => next() < p };
}

export const STRINGS = ['', ' ', 'plain', 'two words', "it's", 'say "hi"', '", "x": 1}', "', 'x': 1}", 'a, b', 'x: y', '{"a": [1, 2]}', '[', '}', '// not a comment', '/* no */', '# no', 'https://a.b/c',
  'line\nbreak', 'tab\t', '\r\n', '\u0000\u001f', 'C:\\new\\table', '\\', '\\"', '\\n', 'Привет', '日本', '👍', '“smart”', '...', 'None', 'true', '12', '```', '\u00a0', '\u2028', 'a + b', '" + "'];
const NUMBERS = ['0', '-0', '1', '-7', '1.0', '1.50', '1e3', '1E-7', '12345678901234567890', '0.30000000000000004', '1e400'];
const KEYS = ['id', 'name', 'x1', '$ref', '__proto__', '2', '1', 'два', 'constructor'];
const ODD_KEYS = ['', 'two words', "it's", 'a"b', 'a:b', '}', 'k\n', 'a,b', '// k'];

/** A JSON tree that keeps number spelling and key order: { object: [[key, node]] } | { array: [node] } | { string } | { raw } */
export function randomTree(r, { depth = 0, strings = STRINGS, oddKeys = true } = {}) {
  const inner = { depth: depth + 1, strings, oddKeys };
  const kind = depth === 0 ? 4 + r.int(4) : r.int(depth > 3 ? 4 : 8);
  if (kind === 0) return { raw: r.pick(['true', 'false', 'null']) };
  if (kind === 1) return { raw: r.pick(NUMBERS) };
  if (kind <= 3) return { string: r.pick(strings) };
  if (kind <= 5) return { array: Array.from({ length: r.int(5) }, () => randomTree(r, inner)) };
  return { object: Array.from({ length: r.int(5) }, () => [r.pick(oddKeys && r.chance(0.2) ? ODD_KEYS : KEYS), randomTree(r, inner)]) };
}

export function write(node) {
  if (node.object) return `{${node.object.map(([k, v]) => `${JSON.stringify(k)}:${write(v)}`).join(',')}}`;
  if (node.array) return `[${node.array.map(write).join(',')}]`;
  return node.raw ?? JSON.stringify(node.string);
}

/** Remove white space outside of strings. */
export const squeeze = (json) => json.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (t) => (t[0] === '"' ? t : ''));
