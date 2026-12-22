import { REPAIRS } from './repairs.js';

const MAX_DEPTH = 500;
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const NUMBER_LIKE = /[+-]?(?:0[xX][\da-fA-F]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?\d+)?)/y;
const WORD = /[\p{L}_$][\p{L}\p{N}_$]*/uy;
const BARE_NAME = /[\p{L}\p{N}_$][\p{L}\p{N}_$.-]*/uy;
const PARTIAL_BARE_KEY = /[\p{L}\p{N}_$.-]*\s*$/uy;
const QUOTED_NAME = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|“[^”\n]*”/y;
const KEY_ON_NEXT_LINE = /\n[ \t\r]*(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')\s*:/y;
const UNFINISHED_NUMBER = /[+-]?(?:\d[\d_]*\.?[\d_]*|\.[\d_]*)(?:[eE][+-]?)?$/y;
const LITERALS = new Map([['true', 'true'], ['false', 'false'], ['null', 'null'], ['none', 'null']]);
const NOT_IN_JSON = /^(?:undefined|NaN|nan|Infinity|inf)$/;
const CLOSING = { '"': '"', "'": "'", '`': '`', '“': '”"', '‘': "’'", '”': '”', '„': '“”' };
const isSpace = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t';

export class Unmendable extends Error {
  constructor(message, pos) {
    super(message);
    this.name = 'Unmendable';
    this.pos = pos;
  }
}

/**
 * Reads damaged JSON from the beginning of `text` and writes valid JSON text. What is already valid is copied character by character,
 * so number spelling, key order and layout survive.
 */
export class Mender {
  constructor(text, { partial = false } = {}) {
    this.text = text;
    this.pos = 0;
    this.end = text.length;
    this.partial = partial; // streaming: leave out a number that may still grow
    this.out = [];
    this.repairs = [];
    this.open = []; // closing characters of the containers we are in
  }

  repair(type, at = this.pos, detail) { this.repairs.push({ type, pos: at, ...(detail && { detail }) }); }
  get done() { return this.pos >= this.end || (this.text.startsWith('```', this.pos) && this.open.length > 0); }
  get c() { return this.pos < this.end ? this.text[this.pos] : ''; }
  fail(message) { throw new Unmendable(message, this.pos); }

  match(regex, at = this.pos) {
    regex.lastIndex = at;
    const m = regex.exec(this.text);
    return m && at + m[0].length <= this.end ? m[0] : null;
  }

  // --- White space and comments ---

  /** Copy white space and drop comments. */
  space() {
    while (this.pos < this.end) {
      const { c } = this;
      if (isSpace(c)) this.out.push(c);
      else if (/[\s\ufeff\u200b]/.test(c)) { this.repair('whitespace'); this.out.push(' '); } else if (this.commentEnd(this.pos) > this.pos) {
        this.repair('comment');
        this.pos = this.commentEnd(this.pos) - 1;
      } else return;
      this.pos++;
    }
  }

  commentEnd(at) {
    const { text, end } = this;
    if (text[at] === '#' || text.startsWith('//', at)) {
      const line = text.indexOf('\n', at);
      return line < 0 || line > end ? end : line;
    }
    if (text.startsWith('/*', at)) {
      const close = text.indexOf('*/', at + 2);
      return close < 0 || close + 2 > end ? end : close + 2;
    }
    return at;
  }

  /** Position of the next character that means something, without consuming anything. */
  ahead(at) {
    for (let i = at; i < this.end;) {
      const comment = this.commentEnd(i);
      if (comment > i) i = comment;
      else if (/\s/.test(this.text[i])) i++;
      else return this.text.startsWith('```', i) ? this.end : i;
    }
    return this.end;
  }

  /** The key that starts at `at`, without its colon, or null. */
  keyAt(at) {
    const quoted = this.match(QUOTED_NAME, at);
    const name = quoted ?? this.match(BARE_NAME, at);
    if (!name || this.text[this.ahead(at + name.length)] !== ':') return null;
    return !quoted && this.text.startsWith('://', at + name.length) ? null : name;
  }

  // --- Values ---

  /** @returns {boolean} false when the text ended before there was anything to keep */
  value(context) {
    this.space();
    if (this.done) return false;
    const { c } = this;
    if (c === '{') return this.container('}', () => this.member());
    if (c === '[') return this.container(']', () => this.value('array'));
    if (c === '(') { this.repair('tuple'); return this.container(')', () => this.value('array')); }
    if (CLOSING[c]) return this.stringValue(context);
    return this.number() ?? this.word(context);
  }

  container(close, readItem) {
    if (this.open.length >= MAX_DEPTH) this.fail(`Nested deeper than ${MAX_DEPTH} levels`);
    const closeJson = close === ')' ? ']' : close;
    this.out.push(close === '}' ? '{' : '[');
    this.pos++;
    this.open.push(close);
    let items = 0;
    let comma = null; // { slot, pos } of the last comma; it is written only when another item follows
    let afterItem = this.out.length;
    for (;;) {
      this.space();
      if (this.done) { this.closeAtEnd(closeJson); break; }
      const { c } = this;
      if (c === close) {
        if (comma) this.repair('trailing-comma', comma.pos);
        this.pos++;
        break;
      }
      if (c === ',') {
        if (comma || !items) this.repair('extra-comma');
        else { comma = { slot: this.out.length, pos: this.pos }; this.out.push(''); }
        this.pos++;
      } else if ('}])'.includes(c)) {
        if (this.open.includes(c)) { this.repair('missing-brace', this.pos, `added ${closeJson}`); break; }
        this.repair('extra-brace');
        this.pos++;
      } else if (this.text.startsWith('...', this.pos) || c === '…') {
        this.repair('ellipsis');
        this.pos += c === '…' ? 1 : 3;
      } else if (items && !comma && !this.startsItem(close)) this.junk();
      else {
        const start = this.out.length;
        const reported = this.repairs.length;
        const { pos } = this;
        if (!readItem()) { // cut off before there was anything to keep; the loop sees the end next
          this.out.length = start;
          this.repairs = this.repairs.filter((r, k) => k < reported || r.type === 'truncated');
          continue;
        }
        if (items && !comma) { this.repair('missing-comma', pos); this.out.splice(afterItem, 0, ','); } else if (items) this.out[comma.slot] = ',';
        items++;
        comma = null;
        afterItem = this.out.length;
      }
    }
    this.open.pop();
    this.out.push(closeJson);
    return true;
  }

  closeAtEnd(closeJson) {
    const last = this.repairs.findLast((r) => r.type === 'truncated');
    if (last?.pos === this.pos && last.detail?.startsWith('added ')) last.detail += closeJson;
    else this.repair('truncated', this.pos, `added ${closeJson}`);
  }

  startsItem(close) {
    if (close === '}') return Boolean(this.keyAt(this.pos)) || (Boolean(CLOSING[this.c]) && !this.text.slice(this.pos + 1, this.end).includes('\n'));
    return Boolean(CLOSING[this.c]) || '{[('.includes(this.c) || this.startsLiteral(this.pos);
  }

  junk() {
    const start = this.pos;
    while (!this.done && !',}])\n'.includes(this.c)) this.pos++;
    this.repair('junk', start, this.text.slice(start, this.pos).trim().slice(0, 60));
  }

  member() {
    const start = this.pos;
    if (CLOSING[this.c]) {
      if (this.string('key') === 'cut') { this.repair('truncated', start, 'removed an unfinished key'); return false; }
    } else {
      const key = this.keyAt(this.pos);
      if (key) {
        this.repair('unquoted-key', this.pos, key);
        this.out.push(JSON.stringify(key));
        this.pos += key.length;
      } else if (this.match(PARTIAL_BARE_KEY) && this.ahead(this.pos + this.match(PARTIAL_BARE_KEY).length) >= this.end) {
        this.repair('truncated', start, 'removed an unfinished key');
        this.pos = this.end;
        return false;
      } else this.fail('Expected a key');
    }
    this.space();
    if (this.c === ':') { this.out.push(':'); this.pos++; } else if (this.done) {
      this.repair('truncated', start, 'removed a key without a value');
      return false;
    } else {
      if (',}])'.includes(this.c)) this.fail('Expected ":" after a key');
      this.repair('missing-colon');
      this.out.push(':');
      if (this.c === '=') this.pos += this.text[this.pos + 1] === '>' ? 2 : 1;
    }
    this.space();
    if (!this.done && ',}'.includes(this.c)) { // "key": ,
      this.repair('not-a-number', this.pos, 'a key had no value');
      this.out.push('null');
      return true;
    }
    if (this.value('object')) return true;
    this.repair('truncated', start, 'removed a key without a value');
    return false;
  }

  // --- Numbers and words ---

  endsValue(at) {
    if (at >= this.end) return true;
    return /[\s,}\])]/.test(this.text[at]) || this.commentEnd(at) > at || this.text.startsWith('```', at);
  }

  // `12 kg` or `2024-01-02 10:00` are not numbers although they start like one.
  endsItem(at) {
    const next = this.ahead(at);
    if (!this.endsValue(at)) return false;
    return next >= this.end || ',}])'.includes(this.text[next]) || this.text.slice(at, next).includes('\n') || Boolean(CLOSING[this.text[next]]) || this.text.startsWith('...', next) || this.startsLiteral(next);
  }

  startsLiteral(at) {
    const number = this.match(NUMBER_LIKE, at);
    if (number) return this.endsValue(at + number.length);
    const word = this.match(WORD, at);
    return word !== null && (LITERALS.has(word.toLowerCase()) || NOT_IN_JSON.test(word)) && this.endsValue(at + word.length);
  }

  number() {
    const start = this.pos;
    const plain = this.match(NUMBER);
    const loose = this.match(NUMBER_LIKE);
    if (!loose) {
      if (this.c === '-' && this.pos + 1 >= this.end) { this.pos = this.end; return false; }
      return null;
    }
    const after = start + loose.length;
    if (after >= this.end || this.match(UNFINISHED_NUMBER)) return this.numberAtEnd(plain, loose);
    if (/^[+-]?0\d/.test(loose) && this.endsItem(after)) return this.keepAsText(loose, after);
    if (this.open.at(-1) === '}' && plain === loose) {
      const grouped = this.match(/-?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?(?=\s*[,}\n])/y); // 1,234,567
      if (grouped) { this.repair('thousands', start, grouped); this.out.push(grouped.replaceAll(',', '')); this.pos += grouped.length; return true; }
    }
    if (!this.endsItem(after)) return null;
    this.pos = after;
    if (plain === loose) { this.out.push(plain); return true; }
    this.repair('number', start, loose);
    this.out.push(toJsonNumber(loose));
    return true;
  }

  keepAsText(number, after) {
    this.repair('unquoted-value', this.pos, `${number} starts with 0, so it is kept as text`);
    this.out.push(JSON.stringify(number));
    this.pos = after;
    return true;
  }

  numberAtEnd(plain, loose) {
    const start = this.pos;
    if (this.partial && this.open.length) { this.pos = this.end; return false; }
    if (this.open.length) this.repair('truncated', start, `the number ${this.text.slice(start).trim()} may be cut short`);
    if (/^[+-]?0\d/.test(loose)) return this.keepAsText(loose, this.end);
    this.pos = this.end;
    const digits = plain === loose ? plain : toJsonNumber(loose);
    if (digits !== loose) this.repair('number', start, loose);
    this.out.push(digits);
    return true;
  }

  word(context) {
    const start = this.pos;
    const word = this.match(/-?(?:Infinity|inf)\b/y) ?? this.match(WORD);
    if (word) {
      const after = start + word.length;
      const literal = LITERALS.get(word.toLowerCase());
      if (literal && this.endsItem(after)) return this.replaceWith(literal, after, literal === word ? null : 'literal', word);
      if (NOT_IN_JSON.test(word.replace(/^-/, '')) && this.endsItem(after)) return this.replaceWith('null', after, 'not-a-number', word);
      if (after >= this.end && this.open.length) {
        const full = ['true', 'false', 'null', 'True', 'False', 'None'].find((w) => w.startsWith(word));
        this.pos = this.end;
        if (!full || this.partial) return false;
        return this.replaceWith(LITERALS.get(full.toLowerCase()), after, 'truncated', `completed ${word} to ${full}`);
      }
      if (this.text[after] === '(') return this.call(after);
    }
    if (context === 'root') this.fail('Expected a JSON value');
    return this.bareText();
  }

  replaceWith(json, after, type, detail) {
    if (type) this.repair(type, this.pos, detail);
    this.out.push(json);
    this.pos = after;
    return true;
  }

  // ObjectId("..."), Decimal('1.5'), datetime(...): only a single argument can be kept.
  call(paren) {
    this.repair('call', this.pos, this.text.slice(this.pos, paren));
    this.pos = paren + 1;
    this.open.push(')');
    if (!this.value('array')) { this.open.pop(); return false; }
    this.space();
    this.open.pop();
    if (this.done) return true;
    if (this.c !== ')') this.fail('A call with several arguments cannot be written as JSON');
    this.pos++;
    return true;
  }

  bareText() {
    const start = this.pos;
    while (this.pos < this.end && !',\n}]'.includes(this.c) && !this.text.startsWith('```', this.pos)) this.pos++;
    const value = this.text.slice(start, this.pos).trim();
    if (!value) this.fail(`Unexpected ${JSON.stringify(this.c)}`);
    this.repair('unquoted-value', start, value.slice(0, 60));
    this.out.push(JSON.stringify(value));
    return true;
  }

  // --- Strings ---

  stringValue(context) {
    const start = this.pos;
    const slot = this.out.length;
    let state = this.string(context);
    while (state === 'closed') {
      const next = this.ahead(this.pos);
      if (this.text[next] !== '+' || !CLOSING[this.text[this.ahead(next + 1)]]) break;
      this.repair('concatenation', next);
      this.pos = this.ahead(next + 1);
      const left = this.out.splice(slot).join('');
      state = this.string(context);
      this.out.push(left.slice(0, -1) + this.out.splice(slot).join('').slice(1));
    }
    if (state === 'cut') this.repair('truncated', start, 'closed an unfinished string');
    return true;
  }

  /** Read one string and write it with double quotes. @returns {'closed' | 'cut'} */
  string(context) {
    const { text, end } = this;
    const start = this.pos;
    const quote = text[start];
    const triple = text.startsWith(quote.repeat(3), start) && `"'`.includes(quote) && !this.isEmptyString(start, context) ? quote.repeat(3) : null;
    if (quote !== '"' || triple) this.repair('quotes', start);
    const found = triple ? this.scanTriple(start + 3, triple) : this.scan(start + 1, CLOSING[quote], context);
    this.repairs.push(...found.repairs);
    this.out.push(`"${found.json}"`);
    this.pos = Math.min(end, found.next);
    return found.state;
  }

  isEmptyString(at, context) { return this.closes(at + 1, context); }

  scanTriple(from, quotes) {
    const close = this.text.indexOf(quotes, from);
    const stop = close < 0 || close > this.end ? this.end : close;
    const inner = this.text.slice(from, stop).replace(/\\(['"\n])/g, (_, c) => (c === '\n' ? '' : c));
    let json;
    try { json = JSON.parse(`"${JSON.stringify(inner).slice(1, -1).replaceAll('\\\\', '\\')}"`); } catch { json = inner; }
    return { json: JSON.stringify(json).slice(1, -1), next: stop + 3, state: stop < this.end ? 'closed' : 'cut', repairs: [] };
  }

  scan(from, closers, context) {
    const found = this.scanAs(from, closers, context, '');
    if (!found.repairs.some((r) => r.type === 'backslash')) return found;
    // One stray backslash means the author did not escape them at all. Then \b is a word boundary, not a backspace,
    // and in C:\new\table there is neither a line break nor a tab.
    const isPath = /^(?:[a-zA-Z]:)?\\(?!\\)/.test(this.text.slice(from, from + 4));
    return this.scanAs(from, closers, context, isPath ? 'bfnrtu' : 'bf');
  }

  scanAs(from, closers, context, literal) {
    const { text, end } = this;
    const repairs = [];
    const note = (type, pos, detail) => repairs.push({ type, pos, ...(detail && { detail }) });
    let json = '';
    let rejected = null; // the first quote that did not look like the end
    let i = from;
    while (i < end) {
      const c = text[i];
      if (closers.includes(c)) {
        if (this.closes(i, context)) return { json, next: i + 1, state: 'closed', repairs };
        rejected ??= { json, next: i + 1, state: 'closed', repairs: [...repairs] };
        note('inner-quote', i);
        json += c === '"' ? '\\"' : c;
        i++;
      } else if (c === '\\') {
        const escape = this.escape(i, literal);
        if (!escape) break; // cut in the middle of an escape
        if (escape.type) note(escape.type, i, escape.detail);
        json += escape.json;
        i += escape.length;
      } else if (c === '\n' && context === 'object' && this.match(KEY_ON_NEXT_LINE, i)) {
        // A comma at the end of the line belongs to the document, not to the string.
        let stop = runStart(text, from, i, /\s/);
        if (text[stop - 1] === ',' && stop > from) stop--;
        const tail = text.slice(stop, i);
        const written = [...tail].reduce((sum, t) => sum + (t < ' ' ? 2 : 1), 0);
        return { json: json.slice(0, json.length - written), next: stop, state: 'closed', repairs: [...repairs.filter((r) => r.pos < stop), { type: 'missing-quote', pos: stop }] };
      } else {
        if (c < ' ') note('raw-control', i);
        json += c === '"' ? '\\"' : c < ' ' ? JSON.stringify(c).slice(1, -1) : c;
        i++;
      }
    }
    return this.unclosed({ json, repairs, rejected, from, context });
  }

  // The end was reached inside the string: was it cut off, or is only the closing quote missing?
  unclosed({ json, repairs, rejected, from, context }) {
    const { text, end } = this;
    // More keys further on, or a blank line right behind a quote: that quote was the end after all.
    if (rejected && context !== 'key' && /^[ \t\r]*\n\s*\n|,\s*(?:"[^"\n]*"|'[^'\n]*')\s*:/.test(text.slice(rejected.next, end))) return rejected;
    const stop = this.partial || context === 'key' ? -1 : closersOnOwnLine(text, from, end);
    if (stop >= 0) {
      const again = new Mender(text.slice(0, stop)).scan(from, '', context);
      again.repairs.push({ type: 'missing-quote', pos: stop });
      return { ...again, next: stop, state: 'closed' };
    }
    if (/[\ud800-\udbff]$/.test(json)) json = json.slice(0, -1);
    return { json, next: end, state: 'cut', repairs };
  }

  escape(at, literal) {
    const next = at + 1 < this.end ? this.text[at + 1] : '';
    if (!next) return null;
    const asText = { json: '\\\\', length: 1, type: 'backslash', detail: `\\${next}` };
    if (literal.includes(next)) return asText;
    if ('"\\/bfnrt'.includes(next)) return { json: `\\${next}`, length: 2 };
    if (next === 'u') {
      const hex = /^[\da-fA-F]*/.exec(this.text.slice(at + 2, Math.min(this.end, at + 6)))[0];
      if (hex.length === 4) return { json: `\\u${hex}`, length: 6 };
      if (at + 2 + hex.length >= this.end) return null;
    }
    if (next === 'x') {
      const hex = /^[\da-fA-F]{2}/.exec(this.text.slice(at + 2, at + 4));
      if (hex) return { json: `\\u00${hex[0]}`, length: 4, type: 'escape' };
    }
    if ("'`".includes(next)) return { json: next, length: 2, type: 'escape' };
    if (next === '\n') return { json: '', length: 2, type: 'escape' };
    return asText;
  }

  /** Is the quote at `i` the end of its string? Decided by what follows it. */
  closes(i, context) {
    const { text, end } = this;
    const next = this.ahead(i + 1);
    if (next >= end) return true;
    const c = text[next];
    if (context === 'key') return c === ':' || (c === '=' && text[next + 1] === '>') || !this.match(/[^"'\n]*["']\s*:/y, i + 1);
    if (c === ',') return this.commaFollowedByItem(next + 1, context);
    if ('}])'.includes(c)) return this.closerFits(next, c);
    if (c === '+') return Boolean(CLOSING[text[this.ahead(next + 1)]]);
    if (c === '.' || c === '…') return text.startsWith('...', next) && text.slice(i, next).includes('\n');
    // A comma may be missing: "a": "x" "b": 1
    if (context === 'object') return Boolean(this.keyAt(next)) && (Boolean(CLOSING[c]) || text.slice(i, next).includes('\n'));
    if (context === 'array' && CLOSING[c]) return next > i + 1 && Boolean(this.match(/(["'“])[^"'”\n]*["'”]\s*[,\]\n]/y, next));
    return context === 'array' && text.slice(i, next).includes('\n') && ('{['.includes(c) || this.startsLiteral(next));
  }

  commaFollowedByItem(at, context) {
    let next = this.ahead(at);
    while (this.text[next] === ',') next = this.ahead(next + 1);
    if (next >= this.end) return true;
    const c = this.text[next];
    if ('}])'.includes(c) || c === '…' || this.text.startsWith('...', next)) return true;
    if (context === 'object') {
      if (this.keyAt(next)) return true;
      const rest = this.text.slice(next, Math.min(this.end, next + 200));
      // The text stops inside the next key.
      return next + rest.length >= this.end && /^(?:"(?:[^"\\\n]|\\.)*\\?"?\s*|'(?:[^'\\\n]|\\.)*\\?'?\s*|[\p{L}\p{N}_$.-]*\s*)$/u.test(rest);
    }
    if (CLOSING[c] || '{[('.includes(c) || this.startsLiteral(next) || this.match(UNFINISHED_NUMBER, next)) return true;
    return next + 9 > this.end && /^(?:-|[a-zA-Z]+)$/.test(this.text.slice(next, this.end));
  }

  closerFits(at, c) {
    if (this.open.at(-1) === c && this.open.length === 1) return true;
    if (!this.open.includes(c)) return false;
    const next = this.ahead(at + 1);
    return next >= this.end || ',}])'.includes(this.text[next]) || this.text.slice(at, next).includes('\n');
  }
}

// Plain loops: a regular expression such as /\s*$/ takes quadratic time on long runs of white space.
function runStart(text, from, to, set) {
  while (to > from && set.test(text[to - 1])) to--;
  return to;
}

/** Where a text ends in lines with nothing but closing braces, or -1. */
function closersOnOwnLine(text, from, end) {
  let at = runStart(text, from, end, /[\s}\],]/);
  for (; at < end; at++) {
    if (text[at] !== '\n') continue;
    const line = at;
    while (at + 1 < end && /\s/.test(text[at + 1])) at++;
    if ('}]'.includes(text[at + 1] ?? ' ')) return runStart(text, from, line, /[ \t\r]/);
  }
  return -1;
}

function toJsonNumber(loose) {
  const sign = loose[0] === '-' ? '-' : '';
  let s = loose.replace(/^[+-]/, '').replaceAll('_', '');
  if (/^0x/i.test(s)) return sign + BigInt(s).toString();
  s = s.replace(/^\./, '0.').replace(/\.(?=[eE]|$)/, '');
  return sign + s;
}

export const isGuess = ({ type }) => !REPAIRS[type].safe;
