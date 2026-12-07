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

**Ограничение VAR_GLOBAL:** декларации `VAR_GLOBAL` уже собираются в метаданные исходника, но фактическое присутствие и C-доступность таких переменных зависят от того, как конкретная версия MatIEC экспортирует их в `VARIABLES.csv` и генерирует C-символы. В текущем приложенном `VARIABLES.csv` глобальных переменных нет, поэтому их runtime-доступ пока не подтверждён и не должен считаться реализованным.

Для проверки извлечения и сопоставления метаданных:

```bash
node test/variable-metadata.test.js
```

## Web-IDE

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
| GET/POST/DELETE | `/api/files` | Файлы исходников |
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
