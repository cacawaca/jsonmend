#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { NeedsGuessing, Unmendable, mend } from '../src/index.js';

const USAGE = `jsonmend - get valid JSON out of a messy AI answer

Usage:
  jsonmend [file]        print the mended JSON (reads stdin without a file, or with -)

Valid JSON is passed through byte for byte. The list of repairs goes to stderr.

Options:
  -s, --strict           only repairs with one possible reading; refuse when a guess is needed
  -p, --pretty           indent the result by 2 spaces (long numbers keep their digits)
  -w, --write            write the result back to the file
  --json                 print { json, complete, repairs } instead of the bare result
  -q, --quiet            do not list the repairs
  -v, --version, -h, --help

Exit codes: 0 ok (valid or mended), 1 no JSON found, or --strict refused, 2 bad usage or unreadable file,
3 mended, but data is missing because the text was cut off or shortened with "...".
`;

const MAX_LISTED = 20;

class UsageError extends Error {}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      strict: { type: 'boolean', short: 's' }, pretty: { type: 'boolean', short: 'p' }, write: { type: 'boolean', short: 'w' }, json: { type: 'boolean' },
      quiet: { type: 'boolean', short: 'q' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.version) { console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); return 0; }
  if (values.help) { process.stdout.write(USAGE); return 0; }
  if (positionals.length > 1) throw new UsageError('Give one file at a time.');
  const file = positionals[0] ?? '-';
  if (file === '-' && values.write) throw new UsageError('--write needs a file.');
  if (values.write && values.json) throw new UsageError('--write and --json exclude each other.');
  if (file === '-' && process.stdin.isTTY) throw new UsageError('No file given and nothing on stdin.');

  const text = decode(file === '-' ? await readStdin() : readFileSync(file));
  const result = mend(text, { strict: values.strict });
  const { complete, repairs } = result;
  const json = values.pretty ? indent(result.json) : result.json;
  if (values.json) process.stdout.write(`${JSON.stringify({ json, complete, repairs }, null, 2)}\n`);
  else if (values.write) {
    if (json !== text) writeFileSync(file, json);
    console.error(json === text ? `${file}: already valid, not changed` : `${file}: written`);
  } else process.stdout.write(json === text || json.endsWith('\n') ? json : `${json}\n`);
  if (!values.quiet && !values.json) report(repairs, complete);
  return complete ? 0 : 3;
}

function report(repairs, complete) {
  if (!repairs.length) return;
  console.error(`${repairs.length} repair${repairs.length === 1 ? '' : 's'}:`);
  list(repairs);
  if (!complete) console.error('Data is missing: the answer was cut off or shortened. Do not treat this as the full result.');
}

function list(repairs) {
  for (const { line, column, message, guess } of repairs.slice(0, MAX_LISTED)) console.error(`  ${line}:${column} ${message}${guess ? ' (guess)' : ''}`);
  if (repairs.length > MAX_LISTED) console.error(`  ... and ${repairs.length - MAX_LISTED} more (--json lists all)`);
}

/** Pretty-print by moving white space only; JSON.parse + stringify would change long numbers and key order. */
function indent(json) {
  let depth = 0;
  const line = () => `\n${'  '.repeat(depth)}`;
  return json.replace(/"(?:[^"\\]|\\.)*"|\s+|[{[]\s*[}\]]|[{}[\],:]/g, (token) => {
    if (token[0] === '"') return token;
    if (/^\s/.test(token)) return '';
    if (/^[{[]./s.test(token)) return token[0] + token.at(-1);
    if (token === ':') return ': ';
    if (token === ',') return `,${line()}`;
    if ('{['.includes(token)) { depth++; return token + line(); }
    depth--;
    return line() + token;
  });
}

function decode(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(bytes);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks);
}

process.stdout.on('error', (error) => { if (error.code === 'EPIPE') process.exit(0); throw error; });

try {
  process.exitCode = await main();
} catch (error) {
  process.exitCode = 1;
  if (error instanceof Unmendable) console.error(`${error.message}.`);
  else if (error instanceof NeedsGuessing) {
    console.error(`${error.message}, so --strict refuses:`);
    list(error.repairs);
  } else {
    process.exitCode = 2;
    if (error.code?.startsWith('ERR_PARSE_ARGS') || error instanceof UsageError) console.error(`${error.message}\n\n${USAGE}`);
    else if (error.syscall) console.error(`Cannot access ${error.path ?? 'stdin'}: ${error.code === 'ENOENT' ? 'no such file' : error.code}`);
    else console.error(error.message);
  }
}
