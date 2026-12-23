# jsonmend

![jsonmend: правильный JSON из сломанного ответа ИИ](docs/cover.svg)

**Вы просили у модели JSON, а получили вежливую фразу, блок кода, одинарные кавычки, `True` и ответ, оборванный на середине.**

[English version](README.md)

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

JSON выводится в stdout, отчёт в stderr. Код возврата 3, потому что ответ оборван и часть данных потеряна.

## Запуск

```bash
npx github:cacawaca/jsonmend answer.txt
my-llm-command | npx github:cacawaca/jsonmend --strict | jq .
```

Нужен Node.js 20 или новее. Без зависимостей, без сети и без обращений к модели.

## Что исправляет

| Безопасно: прочитать можно только одним способом | Догадка: помечена в отчёте, `--strict` её не допускает |
| :- | :- |
| текст и блоки кода вокруг JSON | пропущенная запятая, двоеточие, скобка или закрывающая кавычка |
| лишние запятые в конце, комментарии | неэкранированные кавычки внутри строки |
| одинарные, фигурные и тройные кавычки, ключи без кавычек | текст без кавычек: `in progress`, `2024-01-02` |
| `True`, `None`, `.5`, `0x1F`, `1_000` | `NaN` в `null`, `ObjectId("x")`, `(1, 2)`, `1,234` |
| переносы внутри строк, `\'`, `\x41`, `"a" + "b"` | обратные косые черты, как в `C:\new` или `\d+` |
| | оборванный текст, `...`, несколько JSON в одном ответе |

**Корректный JSON не меняется никогда.** Сначала текст проверяется обычным парсером и, если всё в порядке, выводится байт в байт. В исправленном документе целые части копируются как есть: длинные числа не теряют цифры, порядок ключей и повторы сохраняются.

## Параметры

| Параметр | Что делает |
| :- | :- |
| `-s, --strict` | отказаться, если без догадки не обойтись |
| `-p, --pretty` | расставить отступы, не меняя значений |
| `-w, --write` | записать результат обратно в файл |
| `--json` | вывести `{ json, complete, repairs }` |
| `-q, --quiet` | не печатать отчёт |

Коды возврата: 0 JSON корректен или исправлен, 1 JSON не найден или отказ из-за `--strict`, 2 неверные параметры или файл не читается, 3 исправлено, но часть данных потеряна.

## В коде

```js
import { mend, PartialParser } from 'jsonmend';

const { value, complete, repairs } = mend(answer); // если JSON нет, бросает исключение

const parser = new PartialParser();                // для потоковых ответов
for (const piece of ['Sure! {"title": "Te', 'a", "price": 1', '2, "tags": ["gre']) console.log(parser.push(piece).value);
// { title: 'Te' }
// { title: 'Tea' }
// { title: 'Tea', price: 12, tags: [ 'gre' ] }
```

Пока приходит корректный JSON, строки и массивы только растут, а число появляется, когда оно дописано. При каждом обращении к `value` текст читается заново, поэтому обращайтесь к нему при перерисовке экрана, а не на каждый токен.

## Ограничения

- Догадка может быть неверной. `"He said "yes", "no""` можно прочитать по-разному. Для важных данных берите `--strict` или проверяйте `repairs`.
- Исправляется только синтаксис. Верны ли сами поля, должен проверять валидатор схемы.
- Если у вашего провайдера есть структурированный вывод, начните с него. jsonmend нужен там, где его нет.
- `value` это обычное значение JavaScript, поэтому числа больше 2^53 в нём теряют цифры. В `json` они целы.
- Несколько значений подряд собираются в массив, а если между ними есть текст, остаётся самое длинное. В отчёте это видно.

## Похожие инструменты

[jsonrepair](https://github.com/josdejong/jsonrepair) это известная библиотека для JavaScript, умеет обрабатывать огромные файлы потоком. Для Python есть [json_repair](https://github.com/mangiucugna/json_repair). Берите их, если важна проверенность временем. jsonmend пригодится, когда нужно знать, что именно изменено, где была догадка и не потерялись ли данные.

<!-- family -->
## Другие инструменты

Маленькие, без зависимостей, каждый делает одно дело.

| | |
| :- | :- |
| **Экономия токенов** | [bigreads](https://github.com/cacawaca/bigreads) · [cachebreak](https://github.com/cacawaca/cachebreak) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Дизайн** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Безопасность** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Код и агенты** | [shiftbook](https://github.com/cacawaca/shiftbook) · [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [envgap](https://github.com/cacawaca/envgap) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Разработка ИИ-приложений** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Тексты и данные** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

Лицензия: MIT
