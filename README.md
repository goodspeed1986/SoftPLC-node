# SoftPLC Runtime v1.7 — IEC 61131-3 Soft PLC

Программный ПЛК на Node.js с Web-IDE, **Online Change** (экспериментальная перезагрузка native runtime с ограниченной миграцией скалярного состояния), Live-отладкой и Modbus TCP.

## Возможности

| Функция | Описание |
|---------|----------|
| **Языки МЭК 61131-3** | ST, SFC, FBD, IL, LD |
| **POU** | PROGRAM, FUNCTION_BLOCK, FUNCTION |
| **Online Change** | Экспериментальный restart native runtime; перенос совместимых скалярных VAR по IEC-пути и типу; не zero-downtime |
| **Live Debugger** | Force/Unforce переменных, телеметрия цикла, overrun |
| **RETAIN** | Автосохранение энергонезависимых переменных на диск |
| **Modbus TCP** | Порт 5020 + встроенный симулятор объекта |
| **Multi-project** | Несколько проектов, ZIP import/export |
| **Web-IDE** | Редактор, дерево POU, привязка TASK↔PROGRAM |

## Быстрый старт

### 1. Установка Node-зависимостей

```bash
cd SoftPLC
npm install
```

### 2. Сборка тулчейна (iec2c + tcc)

Нужны бинарники MatIEC и TinyCC. Три варианта:

**A. Docker (рекомендуется — все платформы):**
```bash
npm run build:toolchain:docker
# или вручную:
docker build -t softplc-builder -f scripts/Dockerfile scripts
mkdir -p bin
docker run --rm -v "$(pwd)/bin:/out" softplc-builder
```

**B. Нативно на Linux (только текущая платформа):**
```bash
sudo apt update && sudo apt install -y build-essential git autoconf automake flex bison
# для кросс-сборки ARM/Windows дополнительно:
#   gcc-aarch64-linux-gnu g++-aarch64-linux-gnu
#   gcc-arm-linux-gnueabihf g++-arm-linux-gnueabihf mingw-w64
npm run build:toolchain:linux-x64   # или: bash scripts/build_toolchain.sh
```

**C. Windows (PowerShell + MSYS2):**
```powershell
.\scripts\build_toolchain.ps1
```

Итоговая структура:
```
bin/
├── matiec/lib/          # заголовки МЭК
├── linux-x64/
│   ├── iec2c
│   ├── tcc
│   └── tcc_runtime/
├── linux-arm64/ ...
├── linux-arm/ ...
└── win32-x64/ ...
```

### 3. Запуск

```bash
npm start
# Web-IDE:  http://localhost:3000
# Modbus:   TCP :5020
```

Порт можно задать: `PORT=8080 npm start`


## GitHub Actions / Releases

Workflow [`.github/workflows/build-toolchain.yml`](.github/workflows/build-toolchain.yml) builds **iec2c** + **tcc** for:

| Artifact | Runner |
|----------|--------|
| `softplc-toolchain-linux-x64.zip` | `ubuntu-24.04` |
| `softplc-toolchain-linux-arm64.zip` | `ubuntu-24.04-arm` |
| `softplc-toolchain-linux-arm.zip` | cross from `ubuntu-24.04` |
| `softplc-toolchain-macos-arm64.zip` | `macos-14` |
| `softplc-toolchain-win32-x64.zip` | `windows-2022` + MSYS2 |
| `softplc-toolchain-all.zip` | combined |

**Caching:** MatIEC and TinyCC git sources are cached (`actions/cache`) across runs (`CACHE_VERSION` in the workflow).

**Release:**
```bash
git tag v1.7.1
git push origin v1.7.1
```
Or **Actions → Build Toolchain → Run workflow** and set `release_tag` (e.g. `v1.7.1`).

Download the matching zip from the [Releases](../../releases) page and extract into the project root so that `bin/<platform>/` and `bin/matiec/lib/` appear.

## Online Change (экспериментальный restart с миграцией состояния)

1. Откройте Web-IDE → выберите файл программы.
2. Измените логику (ST / JSON-модель SFC/FBD).
3. Нажмите **▶ Compile & Online Change**.

Сервер вызывает `engine.onlineUpdate()`:

- новая библиотека компилируется до остановки текущего PLC;
- JS listener старой библиотеки инвалидируется до её остановки/выгрузки; при раннем отказе и продолжающем работать старом PLC listener запускается снова;
- текущий native scan-поток ставится на паузу и останавливается;
- загружается новая библиотека;
- совместимые скалярные переменные восстанавливаются по полному IEC-пути и точному IEC-типу;
- при ошибке выполняется best-effort rollback на прежнюю библиотеку.

**Это не zero-downtime hot-swap.** Native scan-поток останавливается и запускается заново. Миграция не гарантирует перенос скрытого состояния функциональных блоков, TON/CTU и других внутренних структур MatIEC. `config_init__()` может инициализировать обычные IEC-переменные заново. RETAIN обрабатывается отдельным механизмом.


## Global Variable Lists (GVL)

В SoftPLC глобальные переменные проекта хранятся в отдельных GVL-файлах. Поддерживаются расширения `.gvl` и `.st` с именем `GVL_*.st`. Такой файл содержит один блок `VAR_GLOBAL ... END_VAR` и не является самостоятельным POU MatIEC.

Пример `GVL_Process.gvl`:

```iecst
VAR_GLOBAL
    gStart       : BOOL := FALSE;
    gStop        : BOOL := FALSE;
    gTemperature : REAL := 0.0;
    gMotor       : BOOL := FALSE;
END_VAR
```

Для доступа из PROGRAM/FUNCTION_BLOCK используется стандартное объявление `VAR_EXTERNAL` с совпадающими именем и IEC-типом:

```iecst
PROGRAM PRG_Conveyor
    VAR_EXTERNAL
        gStart : BOOL;
        gMotor : BOOL;
    END_VAR

    IF gStart THEN
        gMotor := TRUE;
    ELSE
        gMotor := FALSE;
    END_IF;
END_PROGRAM
```

При сборке `bundler.js` переносит объявления GVL внутрь единственной `CONFIGURATION` перед `RESOURCE`. Несколько GVL-файлов объединяются в один блок `VAR_GLOBAL`. Если `CONFIGURATION` уже содержит `VAR_GLOBAL`, объявления GVL добавляются в существующий блок. Блоки GVL должны иметь совместимый модификатор (`CONSTANT`, `RETAIN`, `NON_RETAIN`); в текущей реализации один GVL-файл содержит ровно один `VAR_GLOBAL` блок. Для компиляции GVL необходима ровно одна `CONFIGURATION`.

MatIEC требует `VAR_EXTERNAL` в каждом POU, который обращается к глобальной переменной. Тип и имя должны совпадать с объявлением в GVL. Это стандартная семантика IEC 61131-3.

Текущая граница реализации: scalar globals из `TYPE_MAP` попадают в `meta.globalVariables`, `meta.variableRegistry` и выходной снимок Runtime. Native C Runtime читает их через MatIEC accessor `__GET_GLOBAL_<NAME>()`; перенос состояния при Online Change записывает значение через тот же accessor с проверкой forced-флага. `VAR_EXTERNAL` не создаёт дублирующую переменную в реестре. Массивы, структуры и FB-глобалы пока не включены в scalar bridge.

**Пока не реализовано:** запись глобальных переменных из Plugin Host/I/O Mapping; автоматическая генерация `VAR_EXTERNAL`; полноценное связывание `%I/%Q` с образом I/O; гарантированное восстановление GVL `RETAIN` через текущий RETAIN bridge. Эти задачи остаются отдельным этапом. Объявление `AT %I/%Q` извлекается в метаданные, но само по себе ещё не означает, что физический адрес обслуживается Runtime.

## Очистка комментариев перед MatIEC

Перед записью `bundle.st` сборщик удаляет комментарии IEC `// ...` и `(* ... *)`, включая вложенные блочные комментарии. Это обходное решение для используемой сборки `iec2c`, которая в текущем окружении пользователя не принимает комментарии в собранном ST.

Очистка выполняется после объединения ST и внедрения GVL. Комментарии заменяются пробелами, а не удаляются физически: сохраняются длина текста и переводы строк, поэтому `lineMap` и диагностика ошибок продолжают соответствовать исходным строкам. Маркеры `//`, `(*` и `*)` внутри строковых литералов не обрабатываются как комментарии. Незакрытый блочный комментарий приводит к понятной ошибке сборки с номером строки. Исходные `.st`/`.gvl` файлы не изменяются — очищается только `bundle.st`.

## IEC variable metadata / I/O direction

`bundler.js` до вызова MatIEC извлекает декларации из ST-бандла и возвращает `variableDeclarations` вместе с `retainVarNames`. Это необходимо, потому что используемый `VARIABLES.csv` MatIEC сохраняет строки переменных как `VAR` и не позволяет восстановить исходный раздел `VAR_INPUT` / `VAR_OUTPUT`.

`codegen.js` объединяет эти декларации с фактически экспортированными MatIEC scalar-переменными по имени и типу POU-владельца (для экземпляра PROGRAM, найденного в `VARIABLES.csv`). В `meta.variableRegistry` сохраняются:

- `fullPath`, `name`, `iecType`;
- `declarationKind` (`VAR_INPUT`, `VAR_OUTPUT`, `VAR_IN_OUT`, `VAR`, `VAR_GLOBAL` и др.);
- `scopeKind`, `direction`, `ownerType`;
- `isRetain`, `location`, `isPhysicalIoCandidate`.

Правила направления:

- `VAR_INPUT` → `input`;
- `VAR_OUTPUT` → `output`;
- `VAR_IN_OUT` → `inout` (доступен для записи во входной снимок и чтения из общего registry);
- `VAR` → `internal`, даже если имя начинается с `IN_` или `OUT_`;
- `VAR_GLOBAL` → `global`, если не задано явное расположение `%I` / `%Q`; `VAR_EXTERNAL` → внешняя ссылка на global scope;
- соглашения `IN_` / `OUT_` остаются fallback для переменных, декларацию которых не удалось сопоставить.

`isPhysicalIoCandidate` помечает интерфейсные переменные `VAR_INPUT` / `VAR_OUTPUT` / `VAR_IN_OUT` POU типа PROGRAM. Это кандидат на привязку к физическому I/O, а не автоматическое подключение к устройству. Привязка каналов Modbus/Plugin должна задаваться отдельно через I/O mapping.

`VAR_GLOBAL` обрабатывается отдельным путём: глобальные scalar-переменные не требуют наличия строки в `VARIABLES.csv`, так как MatIEC генерирует для них глобальные accessor-функции. Реальная компиляция GVL на конкретной поставке MatIEC/TinyCC должна быть проверена на целевой машине; синтетические тесты проверяют bundling, метаданные и формируемые C-accessor выражения, но не заменяют интеграционную сборку.

### Отображение полей функциональных блоков в отладчике

Отладчик строит таблицу по scalar-полям, которые `codegen.js` распознал в `VARIABLES.csv` и для которых есть тип в `TYPE_MAP`. Для `TON` в текущей версии `BOOL`-поля `IN` и `Q` отображаются, а `PT` и `ET` типа `TIME` пропускаются, поскольку `TIME` пока отсутствует в `TYPE_MAP`. Поля `EN`, `ENO`, `STATE`, `PREV_IN`, `CURRENT_TIME` и `START_TIME` исключены набором `INTERNAL_FB_FIELDS` как внутреннее состояние реализации FB. Поддержка `TIME` требует проверки реального C-представления `IEC_TIME` в конкретной версии MatIEC; до такой проверки нельзя безопасно трактовать `TIME` как обычный `INT`.

Проверки:

```bash
node test/variable-metadata.test.js
node test/gvl.test.js
node test/comments.test.js
```

## Web-IDE

- Раздельное дерево Global Variable Lists (GVL) и POU/конфигураций.
- Создание GVL из IDE (`.gvl`); редактирование и сохранение в общем IEC-редакторе.
- GVL-файлы `.gvl` и `GVL_*.st` включаются в список исходников, компиляцию и ZIP import/export.
- Дерево POU (PROGRAM / FB / FUNCTION / CONFIG)
- Создание POU, привязка к TASK (только PROGRAM)
- Live-таблица переменных + FORCE
- Телеметрия: cycle time, max scan, overrun, jitter
- Симулятор стенда (уровень, температура, кнопки Start/Stop/Fault)
- Multi-project + ZIP

## API (кратко)

| Метод | Путь | Описание |
|-------|------|----------|
| GET | `/api/projects` | Список проектов |
| POST | `/api/projects/create` | Создать проект |
| POST | `/api/projects/select` | Переключить проект |
| GET/POST/DELETE | `/api/files` | Файлы `.st` и `.gvl` |
| POST | `/api/gvl/create` | Создать GVL-файл-шаблон |
| POST | `/api/compile` | **Compile & Online Change** |
| POST | `/api/force` | Force/Unforce переменной |
| POST | `/api/plant` | Управление симулятором |
| WS | `/` | Live telemetry (~20 Гц) |

## Демо-проекты

- **pump_station** — насосная с гистерезисом, SFC-циклом, FBD, RETAIN-счётчиками
- **conveyor_demo** — простой конвейер Start/Stop/Fault

## Архитектура

```
Web-IDE ──HTTP/WS──► server.js ──► SoftPlcEngine
                                      │
                   ST/SFC/FBD/IL/LD ──┤
                                      ▼
                                   bundler.js  → bundle.st
                                      ▼
                                   iec2c (MatIEC) → Config0.c, Res0.c, VARIABLES.csv
                                      ▼
                                   codegen.js → plc_runtime.c (SharedArrayBuffer bridge)
                                      ▼
                                   tcc → plc_logic_vN.so / .dll
                                      ▼
                                   koffi load → C realtime thread
                                      │
                                      ▼
                              Modbus TCP :5020 + plant simulator
```

## Требования

- Node.js ≥ 18
- Тулчейн (см. выше)
- Linux / Windows x64 (ARM64 / ARMv7 — после кросс-сборки)

## Лицензия

MIT


## История изменений

### 2026-12-07 — IEC variable metadata

- Добавлено извлечение IEC-деклараций из ST-бандла в `bundler.js`.
- `compileProject()` передаёт `variableDeclarations` в `parseVariablesCsv()`.
- `codegen.js` классифицирует переменные по декларации IEC, а не только по префиксам `IN_` / `OUT_`.
- Добавлен `meta.variableRegistry` с полным IEC-путём, типом, секцией объявления, направлением, областью видимости, RETAIN и признаком кандидата физического I/O.
- В `onlineUpdate()` старый JS listener инвалидируется до остановки/выгрузки библиотеки; при раннем отказе он восстанавливается вместе со старым runtime.
- Сохранён fallback по префиксам для старых проектов, декларации которых не сопоставились.
- Добавлен тест `test/variable-metadata.test.js`.
- Границы реализации: глобальные декларации извлекаются, но их runtime-доступ через MatIEC пока не подтверждён на реальном глобальном `VARIABLES.csv`.

### 2026-12-07 — GVL compiler support

- Добавлена поддержка отдельных GVL-файлов `.gvl` и `GVL_*.st`.
- Bundler помещает глобальные объявления в `CONFIGURATION` перед `RESOURCE`; несколько GVL объединяются в один `VAR_GLOBAL` блок или дополняют существующий блок конфигурации.
- Исправлена карта строк компилятора для внедрённых GVL-фрагментов: ошибки сопоставляются с исходным GVL-файлом и исходной строкой.
- Добавлены метаданные `configurationName` для `VAR_GLOBAL`; `VAR_EXTERNAL` остаётся привязанным к владельцу POU.
- Codegen формирует `meta.globalVariables`, добавляет scalar GVL-переменные в общий реестр и output snapshot через `__GET_GLOBAL_<NAME>()`; state restore проверяет forced-флаг глобальной переменной.
- `VAR_EXTERNAL`-поля не дублируют соответствующие `VAR_GLOBAL` в runtime registry.
- Добавлен `test/gvl.test.js`: инъекция/объединение GVL, external declarations, registry, accessor C-кода и line mapping.
- Не выполнена интеграционная сборка на целевом MatIEC/TinyCC; запись global values из Plugin Host, автоматический `VAR_EXTERNAL`, GVL RETAIN restore и физический `%I/%Q` I/O image остаются следующими задачами.


### 2026-12-07 — Web-IDE GVL editor

- Добавлено отдельное дерево `Global Variable Lists` с распознаванием `.gvl` и `GVL_*.st`; GVL не смешиваются с POU в навигаторе.
- Добавлено создание GVL из Web-IDE через `POST /api/gvl/create`; шаблон содержит один `VAR_GLOBAL ... END_VAR`.
- Общий IEC-редактор открывает и сохраняет GVL так же, как ST-файлы; перед созданием нового GVL IDE сохраняет текущий открытый файл.
- `GET/POST/DELETE /api/files` расширены на `.gvl`; ZIP import принимает `.st` и `.gvl`, export уже упаковывает всю папку `src`.
- В UI по умолчанию выбирается `config.st`/POU, а не GVL.
- Граница: это текстовый GVL-редактор, не визуальный редактор таблицы переменных; автоматическое добавление `VAR_EXTERNAL` в POU не выполняется. `GVL_*.st` остаётся зарезервированным соглашением имени.

### 2026-12-07 — Очистка IEC-комментариев перед iec2c

- В `bundler.js` добавлен `stripStComments()` для `//` и `(* ... *)`, включая вложенные блок-комментарии.
- Очистка выполняется для итогового bundle после объединения POU и внедрения GVL; исходные файлы проекта не меняются.
- Комментарии заменяются пробелами с сохранением CR/LF и длины текста, чтобы не сдвигать номера строк и `lineMap`.
- Строковые литералы с маркерами комментариев сохраняются; незакрытый `(*` диагностируется до запуска MatIEC.
- Добавлен `test/comments.test.js` на очистку, строки, вложенные комментарии и сопоставление строк.
