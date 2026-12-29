# 2026-12-20 — Пользовательские структурированные типы IEC

- Добавлена отдельная категория «Типы данных» в дерево проекта.
- Добавлено создание пользовательских `TYPE ... STRUCT ... END_STRUCT END_TYPE` через контекстное меню и действие в категории.
- Поля принимают стандартные IEC-типы, пользовательские типы, массивы и начальные значения; проверяются идентификаторы и повторные имена полей.
- Типы хранятся как отдельные `TYPE_<Имя>.st`, обнаруживаются сканером структуры проекта и доступны для открытия, редактирования и удаления.
- Файлы типов включаются в общую ST-сборку; текущая сортировка bundler размещает `TYPE`-объявления до POU.
- Добавлены тесты генерации исходника, валидации полей, обнаружения типов и сохранения TYPE-кода в ST bundler.
- Ограничение: полноценная публикация произвольных вложенных пользовательских структур в shared-memory/Live Watch ещё не реализована и не заявляется.

## Live Watch / editor refinement (2026-12-20)

- STRUCT source generation now emits `END_STRUCT;` before `END_TYPE`.
- Selecting `TYPE_*.st` opens a single full-size declaration editor; the PRG body editor and declaration/program splitter are hidden for type files. Saving a type writes the complete TYPE source without reconstructing a PROGRAM wrapper.
- Runtime symbol export no longer suppresses scalar internal fields of FB instances. Nested FB/timer members are included in the telemetry registry when MatIEC emits them as scalar `VAR` records in `VARIABLES.csv`.
- Live variable view builds a recursive tree from full IEC paths, supporting nested structures and FB members, Force state, RETAIN markers, and stable expansion keys across WebSocket refreshes.
- Added modern dark-theme table and nested inspector styling.
- Validation: 42 tests passed, 1 skipped (offline plugin `node_modules` extraction test requires `adm-zip`, unavailable in this environment). JavaScript syntax checks passed. MatIEC/TinyCC compilation and browser-level PLC runtime test were not run.
