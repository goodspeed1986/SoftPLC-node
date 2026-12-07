# SoftPLC — инженерная документация проекта

> **Назначение документа:** единая точка входа в проект для разработчика. README фиксирует архитектуру, контракты модулей, каталог функций, жизненный цикл runtime, форматы данных, ограничения и текущее состояние реализации. Он должен позволять продолжить работу, загрузив в новый диалог этот файл и только те исходники, которые относятся к конкретной задаче.
>
> **Правило достоверности:** описание помечается как проверенное по исходному коду только для файлов, которые были доступны и просмотрены. Для остальных модулей указывается назначение по текущей архитектуре; детальный каталог их функций требует актуального исходника. Неизвестные детали не додумываются.

**Состояние документа:** 2026-12-06  
**Версия продукта, указанная в проекте:** Runtime v1.7  
**Последний документированный пакет исправлений:** `SoftPLC_fixed_2026-12-06.zip`

---

## 1. Назначение и концепция

SoftPLC — программируемый логический контроллер с Web-IDE и собственным runtime. Проект предназначен для разработки и выполнения технологических программ на языках семейства IEC 61131-3.

Ключевой архитектурный принцип — разделение ответственности:

- **Node.js** управляет проектами, редактором, компиляцией, API, диагностикой, протоколами и жизненным циклом runtime.
- **Native C runtime** выполняет скомпилированную IEC-программу в отдельном системном потоке и обслуживает цикл PLC scan.
- **MatIEC (`iec2c`)** преобразует IEC-код в C.
- **TinyCC (`tcc`)** собирает C-код в динамическую библиотеку (`.so` / `.dll`).
- **Koffi** связывает Node.js с экспортированным C ABI.
- **SharedArrayBuffer + native mutex** обеспечивают обмен данными между Node.js и native PLC thread.

Node.js event loop не выполняет IEC scan. Он обслуживает интерфейс, сетевые запросы, обмен данными и наблюдение за native runtime.

### 1.1 Поддерживаемые языки и сущности

В текущем описании продукта заявлены:

- ST — Structured Text;
- SFC — Sequential Function Chart;
- FBD — Function Block Diagram;
- IL — Instruction List;
- LD — Ladder Diagram.

POU: `PROGRAM`, `FUNCTION_BLOCK`, `FUNCTION`. Конфигурация и задачи IEC задаются проектом и обрабатываются цепочкой bundler → MatIEC.

> Наличие языка в интерфейсе/перечне возможностей не означает, что все конструкции стандарта IEC 61131-3 реализованы полностью. Фактический уровень поддержки зависит от преобразователей `bundler.js` и компилятора MatIEC.

## 2. Архитектура верхнего уровня

```text
┌─────────────────────────────────────────────────────────────┐
│                         Web Browser                          │
│                    Web-IDE / Debug UI                        │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTP / WebSocket
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                         server.js                            │
│ Projects · API · WebSocket · Modbus · Plant simulator         │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                    SoftPlcEngine (index.js)                   │
│ Compile · Start/Stop · Pause/Resume · Online Change            │
│ Koffi ABI · RETAIN · Listener · Diagnostics                    │
└──────────────────────────────┬──────────────────────────────┘
                               │
              ┌────────────────┴─────────────────┐
              │                                  │
              ▼                                  ▼
┌────────────────────────┐          ┌──────────────────────────┐
│ bundler.js              │          │ codegen.js               │
│ IEC project → bundle.st │          │ VARIABLES.csv → metadata │
│ graphical/IL translators│          │ metadata → plc_runtime.c │
└────────────┬───────────┘          │ Shared Memory Bridge     │
             │                      └────────────┬─────────────┘
             ▼                                   │
        MatIEC / iec2c                            │
             │ C files + VARIABLES.csv            │
             └──────────────────┬────────────────┘
                                ▼
                         TinyCC / tcc
                                │
                                ▼
                    plc_logic_vN.so / .dll
                                │ Koffi
                                ▼
┌─────────────────────────────────────────────────────────────┐
│                     Native C PLC Runtime                     │
│ Native thread · IEC config_run__() · scan scheduler           │
│ Input apply · Output publish · Diagnostics · Mutex            │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
                      SharedArrayBuffer
                               ▲
                               │
                  Node.js Bridge / Web UI
```

### 2.1 Поток компиляции

1. `SoftPlcEngine.compileProject(projectDir)` вызывает `bundleStProject()`.
2. Bundler объединяет и/или преобразует исходники проекта в `bundle.st`, сохраняя карту строк для диагностики компилятора.
3. `iec2c` компилирует ST bundle в C-файлы MatIEC и `VARIABLES.csv`.
4. `parseVariablesCsv()` разбирает экспортированные переменные и формирует метаданные памяти.
5. `generateCRuntime()` генерирует `plc_runtime.c` с native scan loop, C ABI и логикой обмена.
6. Дополнительные C-файлы MatIEC и сгенерированный runtime компилируются `tcc` в версионированную библиотеку.
7. `_bindLibrary()` загружает библиотеку через Koffi и связывает экспортированные функции.
8. `createMemoryBridge()` создаёт SharedArrayBuffer и JS API для безопасного обмена.
9. `plc_start()` инициализирует IEC-конфигурацию и запускает native thread.

### 2.2 Исполнение одного PLC scan

Текущая логика native scan loop в `codegen.js` выполняет последовательность:

1. Проверяет флаги `is_running` и `is_paused`.
2. При паузе подтверждает её через `thread_ack_paused` и ждёт возобновления.
3. Фиксирует время начала цикла и рассчитывает Jitter относительно запланированного старта.
4. Считывает входной snapshot из Shared Memory и применяет значения к IEC-переменным через `__SET_VAR`.
5. Обновляет `__CURRENT_TIME`.
6. Выполняет `config_run__(current_tick++)` — точку входа сгенерированной MatIEC конфигурации.
7. Читает выходные IEC-переменные через `__GET_VAR` и публикует их в Shared Memory.
8. Обновляет `last_scan_us`, `max_scan_us`, `overrun_count`, `out_seq`.
9. Планирует следующий цикл с учётом времени выполнения и ждёт дедлайн средствами ОС.

Период цикла задаётся `common_ticktime__` MatIEC; если он не положителен, runtime использует fallback 10 мс. Это не гарантия hard real-time: точность зависит от ОС, планировщика, сборки и нагрузки.

## 3. Модули и файлы проекта

### 3.1 Каталог модулей

| Файл / каталог | Ответственность | Статус детализации |
|---|---|---|
| `index.js` | `SoftPlcEngine`, компиляция, загрузка native library, ABI, Start/Stop, Pause/Resume, Online Change, listener | **Функции перечислены по актуальному исходнику** |
| `codegen.js` | Типы IEC, разбор `VARIABLES.csv`, layout Shared Memory, генерация C runtime, JS Bridge | **Функции перечислены по актуальному исходнику** |
| `bundler.js` | Объединение файлов IEC-проекта, генерация `bundle.st`, преобразователи графических/IL представлений, карта строк и форматирование ошибок | Назначение известно по интерфейсу импорта; функции требуют исходника |
| `retain.js` | Загрузка, сохранение и периодическое сохранение RETAIN snapshot | Назначение известно по использованию; функции требуют исходника |
| `server.js` | HTTP API, WebSocket, проекты, runtime endpoints, Modbus/симулятор — согласно текущему описанию продукта | Назначение по README; функции и точные маршруты требуют исходника |
| `modbus.js` | Modbus TCP обмен с переменными runtime | Назначение по README; функции и карта регистров требуют исходника |
| `index.html` | Web-IDE, дерево POU, редактор, live-таблица, визуализация/отладка | Назначение по README; JS-функции UI требуют исходника |
| `config.st` | IEC-конфигурация задач; в текущем описании указан `MainTask` с периодом 10 мс и приоритетом 1 | Требует проверки актуального файла |
| `bin/` | Платформенные `iec2c`, `tcc`, библиотеки MatIEC и runtime-файлы TinyCC | Внешние бинарные зависимости |
| `scripts/` | Сборка MatIEC/TinyCC и toolchain packaging | Скрипты требуют исходников для точного каталога |
| `build/` | Генерируемые bundle, C-файлы, CSV и динамические библиотеки | Артефакты сборки, не исходный код |

**Важно:** подробный каталог функций всего проекта нельзя достоверно восстановить только по README. Для этого не нужно загружать весь проект сразу: достаточно при доработке соответствующего модуля предоставить его исходник и непосредственные зависимости. После просмотра функции этого модуля добавляются в раздел 4.

### 3.2 Зависимости `index.js`

```text
index.js
 ├─ child_process.execFileSync
 ├─ path / fs
 ├─ koffi
 ├─ bundler.js
 │   ├─ bundleStProject
 │   └─ formatCompilerErrors
 ├─ codegen.js
 │   ├─ parseVariablesCsv
 │   ├─ generateCRuntime
 │   └─ createMemoryBridge
 └─ retain.js
     └─ RetainManager
```

## 4. Каталог функций и методов

В этом разделе функции, сигнатуры и ответственность описаны по доступным исходникам `index.js` и `codegen.js` из пакета исправлений от 2026-12-06. Номера строк намеренно не фиксируются: они меняются при редактировании; при необходимости искать функцию по имени.

### 4.1 `index.js`

#### Вспомогательные функции модуля

| Функция | Назначение | Вход / результат |
|---|---|---|
| `detectPlatformKey()` | Определяет ключ платформы для выбора toolchain. Учитывает `process.platform` и `process.arch`; Windows сейчас отображается как `win32-x64`. | Нет аргументов → строка платформы (`macos-arm64`, `linux-x64` и т. п.) |
| `resolveToolchain(rootDir)` | Ищет `iec2c`, `tcc`, `tcc_runtime`, MatIEC library в платформенной, альтернативной и legacy раскладках. | `rootDir` → объект путей, `platform`, `found` |

#### `SoftPlcEngine`

| Метод | Назначение и поведение | Вход / результат |
|---|---|---|
| `constructor(options = {})` | Инициализирует каталоги, определяет toolchain, создаёт `RetainManager`, сбрасывает состояние native library/Bridge/listener и создаёт `workDir`. | `options`: `workDir`, `rootDir`, пути toolchain, `retainFile`, `retainAutosaveMs`; экземпляр Engine |
| `compileProject(projectDir)` | Выполняет bundling → MatIEC → parse CSV → C codegen → TinyCC. Использует возрастающий `_buildVersion` для уникального имени библиотеки и не удаляет весь `workDir`, чтобы не удалить загруженную библиотеку. | `projectDir` → `{ outLibPath, meta }`; при ошибке выбрасывает диагностическое исключение |
| `_bindLibrary(libPath)` | Загружает динамическую библиотеку Koffi и связывает native ABI: `plc_start`, `plc_pause`, `plc_resume`, `plc_get_tick`, `plc_stop`, `plc_is_running`, `plc_shm_lock`, `plc_shm_unlock`. При ошибке binding выгружает библиотеку. | Путь `.so`/`.dll` → `{ lib, fns }` |
| `_cleanCurrentProjectBuildDir()` | Удаляет содержимое `workDir`, создавая каталог при отсутствии. В текущем lifecycle не должен вызываться, пока в каталоге может находиться загруженная библиотека. | Нет аргументов; файловый побочный эффект |
| `start(projectDir)` | Холодный запуск: компилирует проект, загружает библиотеку, создаёт Bridge, восстанавливает RETAIN до `plc_start`, проверяет `plc_is_running`, запускает autosave и listener. При частичной ошибке останавливает native runtime, очищает ссылки и выгружает библиотеку. Повторный запуск при `isRunning` или `lib` запрещён. | `projectDir`; успешный запуск без специального возвращаемого объекта; ошибка через throw |
| `onlineUpdate(projectDir)` | Экспериментальный Online Change как управляемый перезапуск native scan thread. Сначала компилирует и загружает новую библиотеку; затем Pause → snapshot → Stop/unload старой → создание нового Bridge → перенос совместимых скалярных VAR → Start. При ошибке до остановки старой версии снимает её с паузы; после остановки делает best-effort rollback. | `projectDir` → объект режима, tick, layout match, количество перенесённых/пропущенных переменных; при ошибке throw |
| `writeInputs(obj)` | Передаёт объект входных значений в текущий Bridge, если Bridge существует. | Объект `{ имя: значение }`; результат Bridge не возвращается |
| `readOutputs()` | Читает текущие выходные значения. | Нет аргументов → объект значений; если Bridge отсутствует, `{}` |
| `getDiagnostics()` | Читает диагностический заголовок Shared Memory. | Нет аргументов → диагностика или `null` |
| `resetDiagnostics()` | Устанавливает командный флаг сброса диагностического максимума для обработки native loop. | Нет аргументов |
| `_startListenerLoop(token, bridge)` | Асинхронно опрашивает Bridge примерно каждые 10 мс; отслеживает `outSeq`, вызывает cycle/overrun callbacks. Привязан к токену поколения и конкретному Bridge, чтобы старый listener не обращался к выгруженной библиотеке. | `token`, `bridge`; Promise; ошибки передаются в `_reportListenerError` |
| `_reportListenerError(err, source)` | Записывает `lastListenerError` с источником и timestamp; вызывает `onErrorCallback` или пишет ошибку в console. Ошибка самого error callback также перехватывается. | Ошибка и имя источника |
| `stop()` | Инвалидирует listener, останавливает RETAIN autosave, пытается Pause и сохранить RETAIN, вызывает native Stop/join, при успешном join делает финальный snapshot даже если Pause не удался, очищает публичные Bridge/Koffi-ссылки до `lib.unload()`. После очистки выбрасывает первую накопленную ошибку. | Нет аргументов; безопасный ранний выход, если runtime уже остановлен и library отсутствует |
| `pause()` | Запрашивает native Pause и требует подтверждения `plc_pause() === 1`; только затем выставляет JS `isPaused`. | Нет аргументов; при timeout выбрасывает ошибку |
| `resume()` | Вызывает native Resume и сбрасывает JS `isPaused`. | Нет аргументов |

#### Экспорт модуля

`module.exports = { SoftPlcEngine, resolveToolchain, detectPlatformKey }` — публичный интерфейс `index.js`.

### 4.2 `codegen.js`

#### Таблицы типов и константы

- `TYPE_MAP` — сопоставляет поддерживаемые IEC-типы с C-типом, размером, выравниванием и методами `DataView` для чтения/записи. В актуальном файле присутствуют `BOOL`, `BYTE`, `SINT`, `USINT`, `INT`, `UINT`, `WORD`, `DINT`, `UDINT`, `DWORD`, `REAL`, `LINT`, `ULINT`, `LREAL`.
- `INTERNAL_FB_FIELDS` — набор внутренних полей FB, которые исключаются из экспорта при вложенном пути: `EN`, `ENO`, `STATE`, `PREV_IN`, `CURRENT_TIME`, `START_TIME`.

#### Функции разбора и преобразования

| Функция | Назначение | Вход / результат |
|---|---|---|
| `splitInstanceAndField(iecPath)` | Разбирает полный IEC-путь на имя экземпляра ресурса/FB и путь поля, преобразуя сегменты в соглашение имён MatIEC. | IEC path → `{ instVar, fieldPath }` |
| `toCVariableExpr(iecPath)` | Преобразует IEC path в C expression, используя `splitInstanceAndField`. | IEC path → строка C-выражения |
| `coerceValue(field, rawValue)` | Приводит JS значение к представлению соответствующего IEC-типа: BOOL, float, BigInt или целое число. Некорректные числовые значения заменяются нулём. | Метаданные поля + JS value → типизированное значение |
| `parseVariablesCsv(csvPath, retainVarNames = new Set())` | Читает MatIEC `VARIABLES.csv`; определяет FB extern structs и скалярные VAR, типы, пути, IN/OUT/RETAIN классификацию; рассчитывает выравнивание и offsets; формирует подпись layout. | CSV path, имена RETAIN → `inputs`, `outputs`, `allVars`, `structFields`, `externStructs`, `totalSize`, `signature` |
| `generateCRuntime(meta, outputCPath, options = {})` | Генерирует C runtime: Shared Memory layout, mutex/OS abstractions, clock, input/output/state transfer, scan loop, диагностику и экспортируемые native lifecycle функции. Записывает C-файл на диск. | `meta`, путь C-файла, опции (`configHeader`) → файл; результат функции не используется |
| `createMemoryBridge(meta, fns, existingSab = null)` | Создаёт JS Bridge над SharedArrayBuffer. Требует native `plc_shm_lock/unlock`; реализует блокировки, обмен входами/выходами, RETAIN/state snapshots и диагностику. Может переиспользовать SAB, если он достаточно велик. | metadata, native fns, optional SAB → объект Bridge |

#### Методы объекта Bridge

| Метод / свойство | Назначение |
|---|---|
| `sab` | Исходный `SharedArrayBuffer` |
| `sharedBuf` | Node.js `Buffer`, созданный поверх того же SAB и передаваемый native `plc_start(void*, ...)` |
| `writeInputs(valuesObj)` | Находит входные поля по имени без учёта регистра, приводит тип и записывает их в Shared Memory под native mutex; увеличивает `in_seq` на 2 |
| `readOutputs()` | Читает все поля `meta.outputs` под mutex; BOOL возвращает как JS boolean |
| `readRetainSnapshot()` | Читает только поля с `isRetain` из области outputs |
| `readStateSnapshot()` | Создаёт snapshot всех скалярных `meta.outputs`, ключ — полный IEC-путь, значение содержит `{ iecType, value }` |
| `writeStateSnapshot(snapshot)` | Восстанавливает значения только при совпадении полного IEC-пути и точного IEC-типа; не выполняет неявное преобразование типов; выставляет флаг восстановления в заголовке |
| `readDiagnostics()` | Возвращает `outSeq`, `inSeq`, `lastScanUs`, `maxScanUs`, `overrunCount`, `targetCycleUs`, `lastJitterUs` |
| `resetDiagnostics()` | Устанавливает флаг сброса `max_scan_us` для native scan loop |

#### Функции, генерируемые в C runtime

Следующие функции формируются внутри шаблона `generateCRuntime()` и существуют в итоговой динамической библиотеке, а не как JS-функции исходного модуля.

| Native функция | Видимость | Назначение |
|---|---|---|
| `plc_shm_lock()` | Export | Захватывает платформенный mutex Shared Memory |
| `plc_shm_unlock()` | Export | Освобождает платформенный mutex |
| `get_monotonic_ns()` | Static | Возвращает монотонное время в наносекундах через QPC / Mach / POSIX clock |
| `apply_inputs_from_shm(last_in_seq)` | Static | Читает обновлённый input snapshot и применяет его через MatIEC `__SET_VAR` |
| `write_outputs_to_shm()` | Static | Считывает IEC outputs через `__GET_VAR` и пишет в Shared Memory |
| `apply_state_from_shm()` | Static | Однократно применяет staged state snapshot после `config_init__()` |
| `run_plc_cycle_loop()` | Static | Главный native PLC scan loop: входы, время, `config_run__`, выходы, диагностика, планирование |
| `thread_entry(arg)` | Static / platform ABI | Entry point системного потока; запускает `run_plc_cycle_loop()` |
| `plc_init_only(shared_buffer_ptr)` | Export | Привязывает Shared Memory, вызывает `config_init__`, применяет входы/состояние и публикует outputs без запуска потока |
| `plc_start(shared_buffer_ptr, start_tick)` | Export | Инициализирует состояние и запускает native thread; отказывает при null buffer или уже работающем/созданном потоке |
| `plc_pause()` | Export, возвращает `int` | Запрашивает паузу, сбрасывает старое подтверждение и ждёт ack до 5 секунд; `1` — подтверждено, `0` — не подтверждено |
| `plc_resume()` | Export | Снимает флаг паузы и сбрасывает ack |
| `plc_is_running()` | Export, возвращает `int` | Под mutex проверяет `is_running && thread_started` |
| `plc_get_tick()` | Export | Возвращает текущий PLC tick |
| `plc_stop()` | Export | Запрашивает остановку, дожидается завершения native thread через join/wait, очищает thread state и указатель Shared Memory |

#### Экспорт модуля

`module.exports = { parseVariablesCsv, generateCRuntime, createMemoryBridge }`.

## 5. Контракты и структуры данных

### 5.1 Shared Memory

Первые 32 байта зарезервированы под заголовок и диагностику. По текущему `codegen.js` поля располагаются так (little-endian в JS `DataView`):

| Offset | Размер | Поле | Смысл |
|---:|---:|---|---|
| 0 | 4 | `out_seq` | Счётчик опубликованных PLC scan результатов |
| 4 | 4 | `in_seq` | Версия input snapshot от Node.js; чётное значение означает завершённую запись |
| 8 | 4 | `last_scan_us` | Время последнего scan в микросекундах |
| 12 | 4 | `max_scan_us` | Максимальное время scan с момента сброса |
| 16 | 4 | `overrun_count` | Число циклов, превысивших заданный период |
| 20 | 4 | `target_cycle_us` | Целевой период PLC scan |
| 24 | 4 | `last_jitter_us` | Отклонение старта scan от планового времени, знаковое значение |
| 28 | 4 | `cmd_flags` | Команды runtime: bit 0 — сброс max scan; bit 1 — применить staged state snapshot |
| 32+ | variable | `inputs`, затем `outputs` | Типизированные IEC значения с выравниванием по `TYPE_MAP` |

`totalSize` округляется вверх до кратного 64 байтам. Layout signature формируется из имён, IEC-типов и offsets входов/выходов.

Синхронизация чтения/записи производится через экспортированные native `plc_shm_lock()` / `plc_shm_unlock()`. `volatile` не используется как замена mutex.

### 5.2 Важная особенность классификации входов

В текущем `parseVariablesCsv()` переменная классифицируется как `IN`, если её leaf name начинается с `IN_`, и как `OUT`, если начинается с `OUT_`. RETAIN также включается во входной snapshot для восстановления/сохранения. Поэтому произвольное имя IEC-переменной само по себе не означает, что она доступна через `writeInputs()`.

Это текущий контракт codegen, а не ограничение стандарта IEC 61131-3. При дальнейшем развитии желательно перейти к классификации по реальным направлениям/атрибутам MatIEC и модели I/O, а не только по префиксам имён.

### 5.3 Типы и значения JS

- BOOL передаётся как `0/1`, в JS outputs преобразуется в boolean.
- REAL/LREAL читаются и записываются как Number.
- LINT/ULINT используют `DataView.getBigInt64/getBigUint64` и возвращают JS `BigInt`.
- При сериализации RETAIN/API значения `BigInt` требуют отдельной стратегии сериализации; обычный `JSON.stringify()` напрямую их не сериализует. Фактическую реализацию `retain.js` и API нужно проверить по исходникам перед изменением этого контракта.

### 5.4 Native ABI

`index.js` связывает следующие сигнатуры через Koffi:

```c
void plc_start(void* ptr, unsigned long start_tick);
int  plc_pause(void);
void plc_resume(void);
unsigned long plc_get_tick(void);
void plc_stop(void);
int  plc_is_running(void);
void plc_shm_lock(void);
void plc_shm_unlock(void);
```

Изменение сигнатуры в `codegen.js` требует синхронного изменения binding в `index.js`. Проверять нужно ABI для каждой целевой платформы, особенно ширину `unsigned long` и соглашение вызова Windows.

## 6. Жизненный цикл runtime

### 6.1 Cold Start

`start(projectDir)`:

1. Проверяет, что Engine не запущен и библиотека не удерживается.
2. Собирает новую версию библиотеки.
3. Загружает библиотеку и связывает ABI.
4. Создаёт Bridge.
5. Загружает RETAIN с диска и записывает его в input area до native start.
6. Передаёт shared buffer в `plc_start()`.
7. Проверяет `plc_is_running()`.
8. Запускает RETAIN autosave и listener.

### 6.2 Pause / Resume

- Native `plc_pause()` устанавливает запрос паузы и ждёт подтверждения от scan thread.
- Подтверждение ограничено 5 секундами.
- Старое подтверждение сбрасывается при новом запросе, чтобы повторный Pause не завершался по устаревшему ack.
- `plc_resume()` снимает паузу и сбрасывает ack.
- JS `isPaused` отражает успешный результат native операции.

### 6.3 Stop

1. Инвалидируется listener token и останавливается RETAIN autosave.
2. Runtime пытается получить подтверждённую паузу.
3. Если пауза подтверждена, снимается финальный RETAIN snapshot.
4. В любом случае вызывается `plc_stop()`, который завершает и join-ит native thread.
5. Если Pause не подтвердился, но Stop завершил thread, snapshot можно безопасно снять после join.
6. JS ссылки на Bridge и Koffi функции обнуляются до `lib.unload()`.

Порядок очистки важен: нельзя оставлять polling-код с доступом к native функциям уже выгруженной библиотеки. Предыдущий SIGSEGV на Stop был связан с опасным порядком жизни Bridge/native library; исправленный порядок подтверждён пользователем как работающий.

### 6.4 Online Change — текущая семантика

**Online Change сейчас не является zero-downtime Hot Swap.** Это экспериментальный контролируемый перезапуск native PLC scan thread.

Алгоритм:

1. Компиляция и загрузка новой библиотеки, пока старая версия работает.
2. Проверка состояния старого native runtime.
3. Pause старого scan thread с подтверждением.
4. Чтение tick и state snapshot.
5. Stop/join старого thread и unload старой библиотеки.
6. Создание нового Bridge. При идентичном layout signature допускается переиспользование прежнего SAB.
7. Перенос значений только при совпадении полного IEC path и точного IEC type.
8. Запуск новой библиотеки с сохранённым tick.
9. При ошибке до остановки старой версии — попытка Resume старой версии.
10. При ошибке после остановки — best-effort rollback путём повторной загрузки старой библиотеки и восстановления snapshot.

**Не переносится гарантированно:** внутреннее состояние функциональных блоков, таймеров, скрытые структуры MatIEC и данные, отсутствующие в `VARIABLES.csv`. Rollback best-effort и сам может завершиться ошибкой. На время переключения PLC scan остановлен; непрерывность управления технологическим процессом не гарантируется.

## 7. RETAIN и перенос состояния

- `RetainManager` создаётся в конструкторе `SoftPlcEngine`.
- На холодном старте сохранённые RETAIN значения загружаются до `plc_start()`.
- Во время работы включается периодическое autosave (по умолчанию 5000 мс, если не переопределено настройкой).
- При Stop делается финальный snapshot после подтверждённой паузы либо после успешного join.
- Online Change использует отдельный snapshot всех скалярных полей `meta.outputs`, а не только RETAIN.
- Идентификатор миграции — полный IEC path плюс точное совпадение IEC type.

Точная структура файла `.ret`, политика атомарной записи, обработка повреждения и сериализация BigInt должны документироваться после проверки актуального `retain.js`.

## 8. Диагностика и наблюдение

Поля диагностики Shared Memory:

- `lastScanUs` — длительность последнего scan;
- `maxScanUs` — максимальная длительность scan;
- `overrunCount` — количество scan, превысивших период;
- `targetCycleUs` — целевой период;
- `lastJitterUs` — отклонение старта scan от дедлайна;
- `outSeq` — номер опубликованного результата;
- `inSeq` — версия входного snapshot.

JS listener опрашивает Bridge примерно каждые 10 мс. Он вызывает `onCycleCallback(outputs, diag)` при изменении `outSeq`, `onOverrunCallback(diag)` при увеличении счётчика overrun, а ошибки передаёт через `onErrorCallback(err, source)` и сохраняет в `lastListenerError`.

Это диагностический механизм, а не safety watchdog. Само наличие поля/комментария Watchdog в runtime не означает наличие сертифицированной защиты процесса.

## 9. Интерфейс и API — текущая продуктовая поверхность

По текущему README проекта заявлены:

- Web-IDE: дерево POU, редактор исходников, привязка PROGRAM к TASK;
- Live-таблица переменных и FORCE/Unforce;
- телеметрия scan time, max scan, overrun, jitter;
- симулятор технологического стенда (уровень, температура, Start/Stop/Fault);
- multi-project и ZIP import/export;
- Modbus TCP на порту 5020.

Известные API-маршруты по текущему описанию:

| Метод | Путь | Назначение |
|---|---|---|
| GET | `/api/projects` | Список проектов |
| POST | `/api/projects/create` | Создание проекта |
| POST | `/api/projects/select` | Выбор проекта |
| GET/POST/DELETE | `/api/files` | Операции с файлами проекта |
| POST | `/api/compile` | Compile & Online Change |
| POST | `/api/force` | Force/Unforce переменной |
| POST | `/api/plant` | Управление симулятором |
| WS | `/` | Live telemetry; в старом описании указано около 20 Гц |

Точные payload, коды ошибок, авторизация, карта Modbus регистров и фактическая частота WS должны уточняться по актуальным `server.js`, `modbus.js` и UI-коду.

## 10. Toolchain, сборка и запуск

### 10.1 Зависимости

- Node.js ≥ 18 (по текущему описанию проекта);
- npm dependencies проекта;
- MatIEC `iec2c` и библиотека `matiec/lib`;
- TinyCC `tcc` и при необходимости `tcc_runtime`.

### 10.2 Раскладка toolchain

Поддерживаемые ключи, известные по `detectPlatformKey()` и README:

```text
bin/
├── matiec/lib/
├── linux-x64/
│   ├── iec2c
│   ├── tcc
│   └── tcc_runtime/
├── linux-arm64/
├── linux-arm/
├── macos-arm64/
└── win32-x64/
```

Также поддерживается legacy плоская раскладка `bin/iec2c`, `bin/tcc` и альтернативное размещение `matiec/lib`.

### 10.3 Установка и запуск

```bash
npm install
npm start
```

Ожидаемые адреса из текущего описания:

- Web-IDE: `http://localhost:3000`;
- Modbus TCP: `localhost:5020`.

Порт HTTP можно переопределить через `PORT`, например:

```bash
PORT=8080 npm start
```

Команды сборки toolchain и GitHub Actions перечислены в историческом README проекта; перед их использованием сверить наличие и актуальность `scripts/` и workflow-файлов.

## 11. Проверки и матрица совместимости

### 11.1 Проверки пакета 2026-12-06

Согласно `PATCH_NOTES.md` пакета исправлений:

| Проверка | Результат в среде подготовки пакета |
|---|---|
| `node --check index.js` | Пройдена |
| `node --check codegen.js` | Пройдена |
| Сгенерированный C: GCC, `-std=c99 -Wall -Wextra -Werror -pthread` | Пройдена |
| Сгенерированный C: Clang, `-std=c99 -Wall -Wextra -Werror -pthread` | Пройдена |
| Native Start → Pause → повторный Pause → Resume → немедленный Pause → Stop | Пройдена на Linux |
| SharedArrayBuffer BigInt / LINT round-trip | Пройдена |
| Генерация C с IEC variable access macros | Пройдена на тестовом MatIEC-compatible stub |

### 11.2 Что не подтверждено

- Точная сборка и запуск на пользовательском TinyCC `0.9.28rc` для macOS ARM64 не проверялись в среде подготовки пакета.
- Windows native build в этой среде не проверялся.
- Linux GCC/Clang тесты не заменяют тестирование конкретного TinyCC на целевой машине.
- Нельзя считать runtime сертифицированным hard real-time, safety PLC или fail-safe контроллером.

### 11.3 Рекомендуемый smoke test на целевой машине

На тестовом проекте, без подключения к опасному технологическому процессу:

1. Compile → Start.
2. Проверить изменение входа и чтение выхода.
3. Pause → повторный Pause → Resume → немедленный Pause.
4. Stop и повторный Start.
5. Проверить RETAIN после Stop/Start.
6. Online Change без изменения layout.
7. Online Change с добавлением/удалением переменной.
8. Проверить сценарий ошибки новой сборки и сценарий rollback.
9. Проверить BigInt-переменные, если они используются в проекте.

## 12. Известные ограничения и технический долг

1. Online Change — restart-based, не zero-downtime.
2. State migration ограничена скалярными переменными, видимыми в `VARIABLES.csv`; скрытое состояние FB/timers не переносится полностью.
3. Rollback Online Change best-effort.
4. Нет подтверждённого hard real-time и сертифицированного safety/watchdog механизма.
5. Входы сейчас определяются по `IN_` префиксу и RETAIN; это нужно развивать в полноценную I/O mapping модель.
6. CSV parser опирается на конкретную структуру MatIEC `VARIABLES.csv`; требуется набор fixture-тестов для разных версий/вариантов POU.
7. BigInt требует явной сериализации в RETAIN и JSON API.
8. Native ABI необходимо тестировать отдельно на macOS, Linux и Windows, включая различия ширины типов C.
9. Native pause/stop не должны зависать бесконечно; тайм-аут Pause реализован, но отдельные fault-injection тесты на зависание scan thread полезны.
10. Каталог функций `bundler.js`, `retain.js`, `server.js`, `modbus.js`, UI и scripts остаётся неполным до просмотра этих файлов.

## 13. Правила дальнейшей разработки и обновления документа

README — обязательный инженерный артефакт проекта. При каждом существенном изменении кода обновлять соответствующие разделы этого документа.

### 13.1 Что обновлять при изменении кода

- Новый модуль: добавить его в каталог файлов, архитектуру и зависимости.
- Новая/изменённая функция: обновить каталог функций, параметры, результат, побочные эффекты и связи.
- Изменение ABI или Shared Memory: обновить таблицы offsets, сигнатуры и обе стороны C/JS контракта.
- Изменение lifecycle: обновить алгоритмы Start/Stop/Pause/Online Change и сценарии ошибок.
- Изменение протокола/API: обновить маршруты, payload и карту регистров.
- Новая проверка: записать точную среду, команду, результат и непроверенные платформы.
- Исправление ошибки: добавить запись в историю с причиной и способом проверки.

### 13.2 Статусы утверждений

Использовать следующие маркеры:

- **Проверено по коду** — соответствующая версия исходника просмотрена.
- **Проверено тестом** — тест реально выполнен; указать платформу и инструмент.
- **Подтверждено на целевой машине** — пользователь выполнил тест на своём устройстве.
- **Требует проверки** — есть основание ожидать такое поведение, но оно не подтверждено.
- **Планируется** — функциональность ещё не реализована.

Не переносить статус проверки с одной платформы на другую.

### 13.3 Как продолжать работу в новом диалоге

Для быстрого восстановления контекста достаточно передать:

1. Этот `README.md`.
2. Исходник модуля, который требуется менять.
3. Только непосредственные зависимости, если изменение затрагивает их контракт.
4. Ошибку/лог/тестовый проект, если задача связана с воспроизведением дефекта.

Перед изменением кода сначала сверить исходники с описанной здесь версией. Если код отличается от README, считать актуальный исходник источником истины, выяснить расхождение и обновить документацию. Не предполагать, что файлы или функции из старых архивов совпадают с текущей рабочей копией.

## 14. История изменений документа и архитектурных решений

| Дата | Изменение | Основание / статус |
|---|---|---|
| 2026-12-06 | Зафиксирован архитектурный обзор и каталог функций `index.js` / `codegen.js`; описаны Shared Memory, native ABI, scan lifecycle, Online Change, проверки и ограничения | По исходникам из `SoftPLC_fixed_2026-12-06.zip` и текущему README |
| 2026-12-06 | Online Change описан как контролируемый перезапуск native scan thread с ограниченным state migration и best-effort rollback | Соответствует текущей реализации `index.js`; не zero-downtime |
| 2026-12-06 | Зафиксирован порядок Stop: остановка listener, native stop/join, обнуление ссылок Bridge/Koffi до unload | Соответствует исправленному `index.js`; пользователь ранее подтвердил исправление Stop |

---

## Приложение A. Минимальный набор исходников для следующих этапов

| Задача | Минимальные файлы для передачи |
|---|---|
| Изменить PLC lifecycle / Online Change | `index.js`, `codegen.js`; при изменении RETAIN — `retain.js` |
| Исправить разбор IEC-переменных | `codegen.js`, пример `VARIABLES.csv`, C output MatIEC; иногда `bundler.js` |
| Добавить/исправить IEC язык или транслятор | `bundler.js`, пример проекта/POU и ожидаемый `bundle.st` |
| Изменить RETAIN persistence | `retain.js`, `index.js`, `codegen.js` |
| Изменить HTTP API / WebSocket | `server.js`, соответствующий участок `index.js` или `modbus.js` |
| Изменить Modbus | `modbus.js`, `server.js`, описание mapping переменных |
| Изменить Web-IDE | `index.html`, API-контракт из `server.js` |
| Изменить toolchain build | соответствующий скрипт из `scripts/`, workflow и структура `bin/` |

**Текущая базовая точка:** `index.js` и `codegen.js` из пакета `SoftPLC_fixed_2026-12-06.zip`. Перед применением дальнейших патчей проверить, что рабочая копия действительно содержит эти версии.

---

## 17. IntraSCADA Plugin Host и I/O Manager (первый интеграционный слой)

**Статус:** реализация подготовлена по исходникам `server.js`, `index.js` и плагина `ih-v5-modbus-plugin-5.6.10`; синтаксис и unit-тесты проверяются в поставляемом патче. Подключение к реальному Modbus slave и промышленная валидация ещё не выполнялись.

### 17.1 Архитектура

```text
Modbus slave/device
       ↕ Modbus TCP / RTU
Original IntraSCADA Modbus driver (child process)
       ↕ process IPC + compatible ih-plugin-api shim
PluginHost (plugin-host.js)
       ↕ data / onAct
IoManager (io-manager.js)
       ↕ SoftPlcEngine.writeInputs() / readOutputs()
Native IEC PLC runtime
```

Драйвер запускается отдельным процессом Node.js через `child_process.fork()`. Его исходники под `plugins/modbus/driver/` сохраняются без изменений. `plugins/ih-plugin-api/index.js` реализует используемый этим драйвером минимум API: `params.get`, `channels.get/onChange`, `onAct`, `onCommand`, `sendData`, `sendWorkingState`, `sendResponse`, `log`, `exit`.

### 17.2 I/O mapping

Конфигурация: `plugins/modbus/config.json`.

- `enabled`: по умолчанию `false`, чтобы примерный IP/адреса регистров не запускали соединение неожиданно.
- `params`: параметры драйвера IntraSCADA.
- `channels`: каналы в формате драйвера Modbus.
- `mappings`: связь канала с IEC-переменной.

Пример:

```json
{
  "channelId": "1",
  "variable": "IN_Temperature",
  "direction": "input",
  "scale": 0.1,
  "offset": -5
}
```

Для `input` преобразование: `IEC = plugin * scale + offset`; значение передаётся через `engine.writeInputs()` и принимается только если переменная есть в `engine.meta.inputs`. Для `output` преобразование обратное: `plugin = (IEC - offset) / scale`; команда отправляется через IPC в `onAct` драйвера, если значение изменилось. Нулевой `scale` для обратного преобразования заменяется на 1.

Качество `chstatus` и timestamp сохраняются в snapshot I/O Manager. Автоматическое обнуление IEC-переменных при потере связи намеренно не выполняется: безопасное поведение при stale/bad quality должно быть задано отдельно на уровне конкретного проекта/сигнала.

### 17.3 Установка и запуск

```bash
cd plugins/modbus/driver
npm install --omit=dev
```

Затем настройте `plugins/modbus/config.json`, установите `enabled: true` и перезапустите SoftPLC. `plugin.json` задаёт entrypoint и политику перезапуска. Драйвер запускается только при наличии хотя бы одного канала. Перезапуски ограничены конфигурацией (по умолчанию до 5 в минуту с экспоненциальной задержкой).

Для тестов интеграционного слоя:

```bash
npm run test:plugins
```

### 17.4 Ограничения первой версии

- Поддерживается первый конкретный драйвер Modbus v5.6.10 и используемая им часть API; это ещё не полная реализация IntraSCADA Plugin API.
- Конфигурация редактируется вручную в JSON; GUI-конфигуратор manifest/v5 пока не интегрирован.
- `chstatus` сохраняется как исходное значение драйвера; универсальная интерпретация кодов качества пока не стандартизована.
- Нет автоматического safe-state для stale/bad quality и нет подтверждения физического исполнения выходной команды на уровне технологического оборудования.
- Проверка реального Modbus TCP/RTU устройства, адресации, endian/scale и поведения при обрыве связи обязательна до эксплуатации.
- I/O Manager не выполняет сетевые запросы внутри native PLC scan thread; команды и данные передаются асинхронно через IPC.

### 17.5 Новые файлы

| Файл | Назначение |
|---|---|
| `plugin-host.js` | Запуск, IPC, логи, контроль и ограниченный restart дочернего плагина |
| `io-manager.js` | Mapping channel ↔ IEC variable, scaling, snapshots, публикация outputs |
| `plugins/ih-plugin-api/index.js` | Совместимый shim API IntraSCADA v5 |
| `plugins/modbus/driver/` | Оригинальный Modbus plugin v5.6.10 |
| `plugins/modbus/config.json` | Параметры, каналы и IEC mapping |
| `plugins/modbus/plugin.json` | Метаданные запуска и restart policy |
| `package.json` | Добавлен скрипт `npm run test:plugins` |
| `test/plugin-integration.test.js` | Unit-тесты disabled path, IPC shim и I/O mapping |
