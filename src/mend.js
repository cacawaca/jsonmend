import { Mender, Unmendable, isGuess } from './mender.js';
import { REPAIRS } from './repairs.js';

const FENCE = /^[ \t>]*(`{3,}|~{3,})[^\n]*\n([^]*?)(?:^[ \t>]*\1|$(?![^]))/gm;
const STARTS_WITH_KEY = /^\s*(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')\s*:/;
const ESCAPED = /^\s*[{[]\s*(?:\\[nrt]|\s)*\\"/;
const MAX_ATTEMPTS = 500;

/**
 * Get valid JSON out of a model's answer.
 * @param {string} text
 * @param {{ strict?: boolean }} [options] strict: throw instead of guessing
 * @returns {{ json: string, value: any, changed: boolean, complete: boolean, repairs: Repair[] }}
 *   `json` is the mended text; `value` is JSON.parse(json). `complete` is false when data is missing.
 * @typedef {{ type: string, line: number, column: number, message: string, guess: boolean }} Repair
 */
export function mend(text, { strict = false, partial = false } = {}) {
  const parsed = tryParse(text);
  if (parsed) return { json: text, value: parsed.value, changed: false, complete: true, repairs: [] };

  const found = find(text, partial);
  const result = tryParse(found.json);
  if (!result) throw new Error('Internal error: the mended text is not valid JSON. Please report this input.');
  const repairs = describe(text, found.repairs);
  const guesses = repairs.filter((r) => r.guess);
  if (strict && guesses.length) throw new NeedsGuessing(guesses);
  return { json: found.json, value: result.value, changed: true, complete: !found.repairs.some((r) => REPAIRS[r.type].incomplete), repairs };
}

export class NeedsGuessing extends Error {
  constructor(repairs) {
    super(`Mending this needs ${repairs.length === 1 ? 'a guess' : `${repairs.length} guesses`}`);
    this.name = 'NeedsGuessing';
    this.repairs = repairs;
  }
}

function tryParse(json) {
  try { return { value: JSON.parse(json) }; } catch { return null; }
}

function describe(text, repairs) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  let line = 0;
  return repairs.sort((a, b) => a.pos - b.pos).map((repair) => {
    const pos = Math.max(0, repair.pos);
    while (line + 1 < starts.length && starts[line + 1] <= pos) line++;
    const { text: what } = REPAIRS[repair.type];
    return { type: repair.type, line: line + 1, column: pos - starts[line] + 1, message: repair.detail ? `${what}: ${repair.detail}` : what, guess: isGuess(repair) };
  });
}

// --- Where is the JSON? ---------------------------------------------------------------------------------------

/** @returns {{ json: string, repairs: { type: string, pos: number, detail?: string }[] }} */
function find(text, partial) {
  if (ESCAPED.test(text)) {
    const unescaped = tryParse(`"${text.replace(/[\n\r\t]/g, (c) => JSON.stringify(c).slice(1, -1))}"`);
    if (unescaped) {
      const inner = tryParse(unescaped.value) ? { json: unescaped.value, repairs: [] } : find(unescaped.value, partial);
      return { json: inner.json, repairs: [{ type: 'escaped-json', pos: 0 }, ...inner.repairs.map((r) => ({ ...r, pos: 0 }))] };
    }
  }
  // Answers to a prompt that was prefilled with "{" come without it.
  if (STARTS_WITH_KEY.test(text)) {
    const mender = attempt(`{${text}`, -1, partial);
    if (mender) return finish(text, { ...mender, repairs: [{ type: 'missing-brace', pos: 0, detail: 'added { at the start' }, ...mender.repairs] });
  }
  const candidates = /^\s*[{[]/.test(text) ? [] : fencedCandidates(text, partial);
  if (!candidates.length) candidates.push(...scan(text, 0, text.length, partial, false));
  if (!candidates.length) candidates.push(...scalar(text, partial));
  if (!candidates.length) throw new Unmendable('No JSON found in the text', 0);
  return finish(text, choose(text, candidates));
}

function fencedCandidates(text, partial) {
  const found = [];
  for (const match of text.matchAll(FENCE)) {
    const start = match.index + match[0].indexOf('\n') + 1;
    if (/^\s*[{[]/.test(match[2])) found.push(...scan(text, start, start + match[2].length, partial, true));
  }
  return found;
}

/** All separate objects and arrays between two positions. */
function scan(text, from, to, partial, fenced) {
  const found = [];
  const region = text.slice(0, to);
  const brackets = /[{[]/g;
  brackets.lastIndex = from;
  for (let tries = 0, m = brackets.exec(region); m && tries < MAX_ATTEMPTS; m = brackets.exec(region)) {
    const isWhole = fenced || !region.slice(0, m.index).trim();
    const candidate = reopen(region, strictCandidate(region, m.index) ?? attempt(region.slice(m.index), m.index, partial), partial);
    if (candidate && (isWhole || !looksLikeProse(candidate))) {
      found.push(candidate);
      brackets.lastIndex = Math.max(candidate.end, m.index + 1);
    } else tries++;
  }
  return found;
}

// {"a": {"b": 1}}, "c": 2} : a brace too many closed the object before its last keys.
function reopen(text, candidate, partial) {
  if (candidate?.json[0] !== '{' || !/^\s*,\s*["']/.test(text.slice(candidate.end, candidate.end + 200))) return candidate;
  const { start, end } = candidate;
  const again = attempt(text.slice(start, end - 1) + text.slice(end), start, partial);
  if (!again || again.end < end || again.repairs.some((r) => REPAIRS[r.type].incomplete)) return candidate;
  const shift = (pos) => (pos >= end - 1 ? pos + 1 : pos);
  return { ...again, end: again.end + 1, repairs: [{ type: 'extra-brace', pos: end - 1 }, ...again.repairs.map((r) => ({ ...r, pos: shift(r.pos) }))] };
}

// "[see below](link)" and "a list [of things" are not data.
const looksLikeProse = ({ json, repairs }) => json[0] === '[' && repairs.some((r) => ['unquoted-value', 'junk'].includes(r.type));

function strictCandidate(text, start) {
  const token = /"(?:[^"\\\n]|\\.)*"|[{}[\]]/g;
  token.lastIndex = start;
  let depth = 0;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    if ('{['.includes(m[0])) { if (++depth > MAX_ATTEMPTS) return null; }
    else if ('}]'.includes(m[0]) && !--depth) {
      const json = text.slice(start, token.lastIndex);
      return tryParse(json) && { json, start, end: token.lastIndex, repairs: [] };
    }
  }
  return null;
}

function attempt(slice, offset, partial) {
  const mender = new Mender(slice, { partial });
  try {
    if (!mender.value('root')) return null;
  } catch (error) {
    if (error instanceof Unmendable) return null;
    throw error;
  }
  return { json: mender.out.join('').trim(), start: Math.max(0, offset), end: offset + mender.pos, repairs: mender.repairs.map((r) => ({ ...r, pos: r.pos + offset })) };
}

// The whole text is one Python or JavaScript literal: True, 'text', +5
function scalar(text, partial) {
  const start = text.search(/\S/);
  const candidate = start >= 0 && attempt(text.slice(start), start, partial);
  return candidate && !text.slice(candidate.end).trim() ? [candidate] : [];
}

function choose(text, candidates) {
  const largest = candidates.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  // Citations such as [1] and other crumbs do not count as a second answer.
  const others = candidates.filter((c) => c === largest || (c.end - c.start >= 7 && /[:,]/.test(c.json)));
  if (others.length < 2) return largest;
  const gaps = others.slice(1).map((c, i) => text.slice(others[i].end, c.start));
  if (others.length === candidates.length && gaps.every((gap) => /^[\s,]*$/.test(gap))) {
    return {
      json: `[${others.map((c) => c.json).join(',\n')}]`, start: others[0].start, end: others.at(-1).end,
      repairs: [{ type: 'several-values', pos: others[1].start, detail: `${others.length}, one after another; put them into an array` }, ...others.flatMap((c) => c.repairs)],
    };
  }
  return { ...largest, repairs: [{ type: 'several-values', pos: largest.start, detail: `${others.length}; kept the longest one` }, ...largest.repairs] };
}

function finish(text, { json, start, end, repairs }) {
  const before = text.slice(0, start).trim();
  const after = text.slice(end).trim();
  const all = [...repairs];
  if (/^[}\])]+$/.test(after)) all.push({ type: 'extra-brace', pos: end + text.slice(end).search(/\S/) });
  else if (/^,\s*["'{[]/.test(after)) all.push({ type: 'lost-tail', pos: end, detail: `${after.length} characters` });
  else if (after) all.push({ type: 'surrounding-text', pos: end + text.slice(end).search(/\S/) });
  if (before) all.push({ type: 'surrounding-text', pos: 0 });
  return { json, repairs: all };
}
