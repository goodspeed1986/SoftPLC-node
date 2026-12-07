# SoftPLC patch — 2026-12-07

## Файлы для замены

Скопировать в проект с заменой одноимённых файлов:

- `bundler.js`
- `codegen.js`
- `index.js`
- `README.md`

Добавить тест:

- `test/variable-metadata.test.js`

## Что изменено

### `bundler.js`
- Добавлен `extractVariableDeclarations()`.
- Извлекаются `VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR_EXTERNAL`, `VAR_GLOBAL`, `VAR_TEMP`, `VAR`.
- Сохраняются имя POU, вид POU, IEC-тип, секция, область видимости, направление, RETAIN, CONSTANT и адрес `AT %I/%Q`.
- Комментарии ST (включая вложенные block comments) и строковые литералы маскируются перед анализом, чтобы ключевые слова в них не создавали ложные декларации.
- `bundleStProject()` возвращает `variableDeclarations`.

### `codegen.js`
- `parseVariablesCsv()` принимает третий аргумент `variableDeclarations`.
- Декларации сопоставляются с переменными MatIEC через имя и тип POU-владельца из FB-записей `VARIABLES.csv`.
- IEC-секция имеет приоритет над соглашениями `IN_` / `OUT_`.
- `VAR` становится `internal`, даже если имя начинается с `IN_`/`OUT_`.
- Соглашения по префиксам оставлены fallback для старых проектов и несопоставленных деклараций.
- Добавлен `meta.variableRegistry`.
- `VAR_IN_OUT` добавляется в набор входных значений и остаётся доступен в общем registry/output snapshot.
- ABI signature не включает декларационные метаданные: смена секции без изменения memory layout не должна искусственно менять ABI signature.

### `index.js`
- `compileProject()` передаёт `bundleInfo.variableDeclarations` в `parseVariablesCsv()`.
- `onlineUpdate()` инвалидирует listener старой библиотеки до pause/stop/unload.
- Если Online Change прерывается до остановки старого native thread и тот продолжает работать, listener старой версии запускается повторно.

### `README.md`
- Уточнено, что Online Change — restart native runtime с ограниченной миграцией, а не zero-downtime hot-swap.
- Добавлено описание IEC variable registry и ограничений `VAR_GLOBAL`.
- Добавлена запись в историю изменений.

## Проверки

Успешно выполнено:

```bash
node --check bundler.js
node --check codegen.js
node --check index.js
node test/variable-metadata.test.js
```

Дополнительно выполнена проверка на приложенном `VARIABLES(1).csv` с декларациями `PRG_Conveyor`: `VAR_INPUT` и `VAR_OUTPUT` сопоставились правильно; внутренние `VAR` получили направление `internal`; входные переменные попали в `meta.inputs`.

## Не проверено / ограничения

- Полная сборка MatIEC + TinyCC не запускалась: в текущем наборе файлов нет полного проекта и бинарников toolchain.
- Физический обмен с Modbus/Plugin Host не запускался в рамках этой проверки.
- `VAR_GLOBAL` извлекается в metadata, но фактическое присутствие таких переменных в MatIEC `VARIABLES.csv` и способ обращения к соответствующим C-символам не подтверждены на реальном проекте с GVL. Не считать runtime-доступ к глобальным переменным реализованным до такого теста.
- `isPhysicalIoCandidate` — только признак интерфейсной переменной PROGRAM; он не создаёт автоматическую привязку к физическому устройству.
- Listener race fix проверен статически и через `node --check`, но не стресс-тестом на реальном native runtime.
