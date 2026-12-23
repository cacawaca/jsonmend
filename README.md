# jsonmend

![jsonmend: Valid JSON out of a messy model answer](docs/cover.svg)

**You asked a model for JSON. You got a friendly sentence, a code fence, single quotes, `True`, and an answer that stops in the middle.**

[Русская версия](README.ru.md)

````console
$ cat answer.txt
Of course! Here is the order you asked about:

```json
{
  'customer': {name: "Dana", "vip": True},
  "note": "She said "call after 6", then hung up.",
  "items": [
    {"sku": "A-1", "qty": 2}
    {"sku": "B-7", "qty": 1, "pri
```

$ jsonmend answer.txt
{
  "customer": {"name": "Dana", "vip": true},
  "note": "She said \"call after 6\", then hung up.",
  "items": [
    {"sku": "A-1", "qty": 2},
    {"sku": "B-7", "qty": 1 }]}
10 repairs:
  1:1 removed text around the JSON
  5:3 changed quotes to "
  5:16 added quotes around a key: name
  5:37 changed a literal to its JSON form: True
  6:21 escaped a quote inside a string (guess)
  6:34 escaped a quote inside a string (guess)
  9:5 added a missing comma (guess)
  9:30 the text ends too early: removed an unfinished key (guess)
  10:1 the text ends too early: added }]} (guess)
  10:1 removed text around the JSON
Data is missing: the answer was cut off or shortened. Do not treat this as the full result.
````

The JSON goes to stdout, the report to stderr, and the exit code is 3 because the answer was cut off.

## Use

```bash
npx github:cacawaca/jsonmend answer.txt
my-llm-command | npx github:cacawaca/jsonmend --strict | jq .
```

Needs Node.js 20 or newer. No dependencies, no network, no model calls.

## What it repairs

| Safe: one possible reading | Guess: reported as such, refused by `--strict` |
| :- | :- |
| text and code fences around the JSON | missing comma, colon, brace or closing quote |
| trailing commas, comments | unescaped quotes inside a string |
| single, curly and triple quotes, unquoted keys | bare text such as `in progress` or `2024-01-02` |
| `True`, `None`, `.5`, `0x1F`, `1_000` | `NaN` to `null`, `ObjectId("x")`, `(1, 2)`, `1,234` |
| raw line breaks in strings, `\'`, `\x41`, `"a" + "b"` | backslashes as in `C:\new` or `\d+` |
| | cut-off text, `...`, several JSON values in one answer |

**Valid JSON is never touched.** It is parsed first and passed through byte for byte. In repaired documents the parts that were fine are copied as they are: long numbers keep their digits, and key order and duplicate keys stay.

## Options

| Option | Effect |
| :- | :- |
| `-s, --strict` | refuse when a guess is needed |
| `-p, --pretty` | indent the result without changing any value |
| `-w, --write` | write the result back to the file |
| `--json` | print `{ json, complete, repairs }` |
| `-q, --quiet` | no report on stderr |

Exit codes: 0 valid or mended, 1 no JSON found or `--strict` refused, 2 bad usage or unreadable file, 3 mended but data is missing.

## In your code

```js
import { mend, PartialParser } from 'jsonmend';

const { value, complete, repairs } = mend(answer); // throws when there is no JSON

const parser = new PartialParser();                // for streamed answers
for (const piece of ['Sure! {"title": "Te', 'a", "price": 1', '2, "tags": ["gre']) console.log(parser.push(piece).value);
// { title: 'Te' }
// { title: 'Tea' }
// { title: 'Tea', price: 12, tags: [ 'gre' ] }
```

While valid JSON is arriving, strings and arrays only grow, and a number appears once it is finished. The text is read again whenever you ask for `value`, so ask as often as you draw the screen, not for every token.

## Limits

- A guess can be wrong. `"He said "yes", "no""` has more than one reading. For data that matters, use `--strict` or check `repairs`.
- It repairs syntax only. Whether the fields are right is a job for a schema validator.
- If your provider offers structured output, use that first; this is for the cases where you cannot.
- `value` is an ordinary JavaScript value, so numbers beyond 2^53 lose digits there. They are intact in `json`.
- Several separate values are put into an array, or the longest one is kept when there is text between them. Both are reported.

## Related

[jsonrepair](https://github.com/josdejong/jsonrepair) is the established JavaScript library, with a streaming mode for huge files, and [json_repair](https://github.com/mangiucugna/json_repair) is the one for Python. Use them if you need maturity. jsonmend is for when you want to know what was changed, which changes were guesses, and whether data is missing.

<!-- family -->
## More tools

Small, no dependencies, one job each.

| | |
| :- | :- |
| **Saving tokens** | [bigreads](https://github.com/cacawaca/bigreads) · [cachebreak](https://github.com/cacawaca/cachebreak) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Design** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Safety** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Code and agents** | [shiftbook](https://github.com/cacawaca/shiftbook) · [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [envgap](https://github.com/cacawaca/envgap) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Building AI apps** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Text and data** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

## License

MIT
