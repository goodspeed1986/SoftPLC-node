# SoftPLC — GVL compiler support patch

Дата: 2026-12-07

## Изменённые файлы

- `bundler.js`
- `codegen.js`
- `test/gvl.test.js` (новый)
- `README.md`

`index.js` не менялся: текущий `compileProject()` уже передаёт `bundleInfo.variableDeclarations` в `parseVariablesCsv()`.

## Что сделано

1. Поддержаны GVL-файлы `*.gvl` и `GVL_*.st`, содержащие один `VAR_GLOBAL ... END_VAR`.
2. Bundler переносит объявления внутрь `CONFIGURATION` перед `RESOURCE`.
3. Несколько GVL-файлов объединяются в один `VAR_GLOBAL` блок. Если в конфигурации уже есть глобальный блок, тела GVL добавляются в него. Для объединяемых блоков должен совпадать модификатор `CONSTANT` / `RETAIN` / `NON_RETAIN`.
4. GVL требует ровно одну `CONFIGURATION`; без неё сборка завершится понятной ошибкой.
5. Карта строк учитывает исходные файлы и номера строк GVL-фрагментов.
6. `extractVariableDeclarations()` сохраняет имя CONFIGURATION для `VAR_GLOBAL`.
7. Codegen создаёт `meta.globalVariables`, добавляет scalar globals в `meta.variableRegistry` и output snapshot.
8. Чтение global scalar в C Runtime использует MatIEC `__GET_GLOBAL_<NAME>()`; state restore использует getter pointer и `__IS_GLOBAL_<NAME>_FORCED()`.
9. `VAR_EXTERNAL` не создаёт дубликат глобальной переменной в runtime registry.

## Проверки

```bash
node --check bundler.js
node --check codegen.js
node --check index.js
node test/variable-metadata.test.js
node test/gvl.test.js
```

Синтетические проверки пройдены. Интеграционная компиляция на фактическом `iec2c`/TinyCC не выполнялась в этой среде.

## Ограничения / следующий этап

- GVL поддерживает только scalar типы из текущего `TYPE_MAP` для runtime bridge.
- `VAR_EXTERNAL` требуется объявлять вручную в каждом POU, использующем глобальную переменную.
- Запись глобальных переменных через Plugin Host/I/O Mapping ещё не реализована.
- `%I/%Q` сохраняются как metadata, но физический I/O image ещё не реализован.
- RETAIN для GVL пока не прошёл полный цикл сохранение/восстановление.
- Web-IDE UI для создания/редактирования GVL не изменялся: для этого нужны актуальные `server.js` и `index.html`.
