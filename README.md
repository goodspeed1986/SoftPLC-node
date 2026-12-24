# SoftPLC Runtime v1.7 — IEC 61131-3 Soft PLC

Программный ПЛК на Node.js с Web-IDE, **Online Change** (правка логики без остановки процесса), Live-отладкой и Modbus TCP.

## Возможности

| Функция | Описание |
|---------|----------|
| **Языки МЭК 61131-3** | ST, SFC, FBD, IL, LD |
| **POU** | PROGRAM, FUNCTION_BLOCK, FUNCTION |
| **Online Change** | Hot-swap при неизменной раскладке памяти или миграция состояния |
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

## Online Change (правка без остановки)

1. Откройте Web-IDE → выберите файл программы
2. Измените логику (ST / JSON-модель SFC/FBD)
3. Нажмите **▶ Compile & Online Change**

Сервер вызывает `engine.onlineUpdate()`:

- **hot_swap_zero_downtime** — раскладка памяти не изменилась: pause → unload old lib → load new → resume с тем же tick
- **state_migrated** — изменились переменные: перенос значений outputs → новый SharedArrayBuffer
- **cold_start** — ПЛК ещё не был запущен

Процесс Node.js и цикл ПЛК **не останавливаются**. RETAIN-переменные сохраняются.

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
                                   codegen.js → plc_runtime.c + plc_shm.c/h + plc_variables.c
                                      │          (PlcVariableDescriptor table)
                                      ▼
                                   tcc → plc_logic_vN.so / .dll
                                      ▼
                                   koffi load → C realtime thread
                                      │
                                      ▼
                              Modbus TCP :5020 + plant simulator
```


## C bridge: PlcVariableDescriptor

Обмен между native PLC thread и Node.js вынесен из `plc_runtime.c` в отдельный descriptor-driven слой.

При каждой IEC-сборке Codegen генерирует в каталоге сборки:

- `plc_runtime.c` — только цикл ПЛК, планирование такта, Pause/Resume/Stop и диагностика;
- `plc_shm.h` — ABI SharedArrayBuffer и описание `PlcVariableDescriptor`;
- `plc_shm.c` — общий механизм чтения входов, публикации выходов, Online Write, Force и восстановления состояния;
- `plc_variables.c` — таблицу дескрипторов конкретной IEC-программы и привязку адресов глобальных переменных.

В таблице одна запись на IEC-переменную. Она содержит стабильный ID (хеш полного IEC-пути и типа), адрес значения в MatIEC C-структуре, при наличии адрес флагов IEC, тип/размер и смещения входного/выходного значения и команд в SharedArrayBuffer. C-код больше не генерирует отдельные блоки `read/apply/write/force` для каждой переменной.

Адреса формируются по раскладке MatIEC и учитывают разницу между IEC wrapper-полями и обычными полями `STRUCT`:

- обычная переменная POU — адрес её `.value`, флаги — `.flags`;
- скалярная пользовательская `STRUCT` — рекурсивно раскрываются вложенные поля;
- одномерный массив структур — адрес конкретного поля `.value.table[index].FIELD`;
- массив элементарных типов — адрес `.value.table[index].value`, флаги элемента — `.flags`;
- массивы, объявленные внутри `STRUCT`, переходят через wrapper-поле `.FIELD.value.table[index]`;
- массивы структур, содержащие вложенные структуры и другие массивы, раскрываются рекурсивно;
- многомерные массивы с несколькими диапазонами в одной декларации (`ARRAY[a..b, c..d] OF T`) используют `.table[i][j]`;
- те же правила применяются к переменным пользовательских FB, включая вложенные экземпляры FB;
- глобальные скаляры, структуры и массивы привязываются в `plc_variables_init()`, потому что `__GET_GLOBAL_*()` нельзя вызывать в статическом инициализаторе C.

Одна запись дескриптора соответствует одному скалярному листу. Для `ARRAY OF STRUCT` это отдельные записи для каждого поля каждого элемента. Полный IEC-путь сохраняет индексы исходного массива, включая отрицательные нижние границы. Количество генерируемых листьев ограничено 4096, а размер каждой размерности массива — 256 элементов.

### Online Change и безопасность адресации

При Online Change Codegen получает реестр предыдущей сборки. Переменные с прежними полным IEC-путём и типом сохраняют порядок в таблице; новые переменные и переменные с изменённым типом добавляются в конец таблицы нового поколения. Удалённые переменные отсутствуют в новой таблице. Стабильный ID не зависит от индекса строки.

Нативные указатели не переносятся между поколениями библиотек. Новая таблица компилируется вместе с новой MatIEC-библиотекой; старый scan-поток ставится на паузу и останавливается до активации новой библиотеки. Значения мигрируют отдельно — по полному IEC-пути и совместимому типу. При подключении Node.js дополнительно сверяет число дескрипторов и требуемый размер SharedArrayBuffer с данными native-библиотеки.

`ARRAY[a..b] OF ARRAY[c..d] OF T` (вложенный тип массива, а не многомерная декларация с запятой) пока намеренно не раскрывается: точную форму вложенных array typedefs нужно подтвердить на `POUS.h`, сгенерированном используемой версией MatIEC. Codegen выводит `[Codegen] Composite variable not exported` с причиной и не создаёт предположительный указатель. Это fail-closed поведение защищает от обращения к соседним данным.


## Требования

- Node.js ≥ 18
- Тулчейн (см. выше)
- Linux / Windows x64 (ARM64 / ARMv7 — после кросс-сборки)

## Лицензия

MIT

### Исправление чтения IEC TIME (24.12.2026)

В актуальном `backend/codegen.js` присутствует функция `formatIecTimeMilliseconds()`, используемая `readOutputs()` при чтении значений типа IEC `TIME`. Это устраняет `ReferenceError` при опросе выходов, в том числе из Modbus FieldBus.


## Shared Memory ABI v2

Протокол обмена между Node.js и native PLC runtime зафиксирован как **ABI v2**. Обе стороны проверяют версию ABI, размер заголовка, размер буфера, поколение скомпилированной программы и количество дескрипторов до запуска PLC-потока. Несовпадение приводит к отказу подключения, а не к чтению/записи по неподтверждённым смещениям.

Фиксированный заголовок занимает первые 64 байта SharedArrayBuffer:

| Смещение | Поле | Назначение |
|---:|---|---|
| 0 | `magic` | `0x534F4654` (`SOFT`) |
| 4 | `abi_version` | версия протокола, сейчас `2` |
| 8 | `header_size` | размер заголовка, `64` байта |
| 12 | `total_size` | полный размер SharedArrayBuffer |
| 16 | `descriptor_count` | число записей PlcVariableDescriptor |
| 20 | `generation` | поколение native PLC build |
| 24 | `out_seq` | номер опубликованного выходного снимка |
| 28 | `in_seq` | номер опубликованного входного снимка |
| 32 | `last_scan_us` | длительность последнего цикла |
| 36 | `max_scan_us` | максимальная длительность цикла |
| 40 | `overrun_count` | количество превышений периода |
| 44 | `target_cycle_us` | заданный период цикла |
| 48 | `last_jitter_us` | отклонение старта цикла |
| 52 | `cmd_flags` | служебные команды диагностики/восстановления |
| 56 | `runtime_state` | initialized / running / paused / stopped |
| 60 | `reserved` | резерв для расширения ABI |

Данные переменных и команд начинаются с байта 64. `in_seq` и `out_seq` — 32-битные счётчики последовательности. Node.js и C используют один native mutex для согласования доступа к общей памяти; входной snapshot публикуется увеличением `in_seq` на 2 после записи всех значений. PLC применяет только новый завершённый snapshot на границе цикла.

При Online Change поколение увеличивается. Если SharedArrayBuffer повторно используется из-за идентичной раскладки, его заголовок инициализируется заново под новое поколение, а область значений сохраняется для миграции. Перед `plc_start()` native ABI проверяет magic, версию, размер заголовка, общий размер, число дескрипторов и generation.

### Время компиляции

Каждый вызов `compileProject()` выводит в консоль длительность этапов: bundling ST, MatIEC, Codegen и TinyCC. Пример успешной строки:

```text
[Compile] OK generation=4 total=1.842 s | bundle=0.012 s | MatIEC=0.381 s | Codegen=0.026 s | TinyCC=1.423 s
```

При ошибке выводится `[Compile] FAILED` с этапом, на котором произошёл сбой, общим временем до ошибки и длительностью уже завершённых этапов.

### Проверка составных типов

- `node --test test/*.test.js` — тесты извлечения STRUCT, генерации дескрипторов, Online Change и ABI.
- `node test/compile-composite-c.js` — дополнительная проверка синтаксиса сгенерированного `plc_variables.c` через GCC и минимальные IEC C-заглушки.
- Пример ST-деклараций: `examples/composite-types.st`.
