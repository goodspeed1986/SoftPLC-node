# SoftPLC Runtime v1.7 — IEC 61131-3 Soft PLC

Программный ПЛК на Node.js с Web-IDE, **Online Change** (обновление логики без перезапуска Node.js; PLC scan временно приостанавливается), Live-отладкой и Modbus TCP.

## Возможности

| Функция | Описание |
|---------|----------|
| **Языки МЭК 61131-3** | ST, SFC, FBD, IL, LD |
| **POU** | PROGRAM, FUNCTION_BLOCK, FUNCTION |
| **Online Change** | Экспериментальный перезапуск runtime с ограниченным переносом значений; полноценная миграция состояния ещё не реализована |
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

## Online Change (обновление логики с паузой PLC scan)

1. Откройте Web-IDE → выберите файл программы
2. Измените логику (ST / JSON-модель SFC/FBD)
3. Нажмите **▶ Compile & Online Change**

Сервер вызывает `engine.onlineUpdate()`:

- **hot_swap_zero_downtime** — историческое имя режима: native-поток ставится на паузу и перезапускается с прежним SharedArrayBuffer; состояние IEC может сброситься при `config_init__()`
- **state_migrated** — ограниченный перенос совпавших по имени значений из старого output snapshot в новые inputs/RETAIN; полное состояние программы не переносится
- **cold_start** — ПЛК ещё не был запущен

Важно: текущая реализация приостанавливает и останавливает native-поток ПЛК, затем запускает его заново. Это не zero-downtime. RETAIN восстанавливается отдельно; полное состояние IEC-переменных и FB пока не мигрирует.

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


---

## Инженерный контекст и текущее состояние разработки

> Этот раздел — рабочая памятка по фактически реализованной архитектуре и известным ограничениям. При дальнейших изменениях обновляйте его вместе с кодом, чтобы не потерять контекст между сессиями.

### Состояние на 2026-12-04

- Пользователь подтвердил: обновлённый runtime **скомпилировался и запустился на целевой машине**.
- Целевой компилятор пользователя: TinyCC `0.9.28rc` (сборка AArch64 Darwin, указанная ранее пользователем).
- Это подтверждает успешную сборку и запуск, но само по себе ещё не подтверждает детерминизм цикла, отсутствие гонок под нагрузкой, корректность всех сценариев Online Change или промышленную надёжность.
- В качестве рабочего компилятора C сохраняем TinyCC. Не добавлять GNU `__atomic_*`, inline assembly и предположения о поддержке C11 atomics без отдельной проверки конкретной сборки TCC.

### Runtime и поток исполнения

1. Node.js обслуживает проект, Web-IDE, HTTP/WebSocket API, компиляцию IEC, диагностику и внешние протоколы.
2. `bundler.js` собирает IEC-проект в `bundle.st`.
3. MatIEC (`iec2c`) генерирует C-код, конфигурационные файлы и `VARIABLES.csv`.
4. `codegen.js` разбирает `VARIABLES.csv` и генерирует `plc_runtime.c` с C-мостом к SharedArrayBuffer.
5. TinyCC собирает динамическую библиотеку (`.so`/`.dll`).
6. `index.js` загружает библиотеку через Koffi. IEC-цикл выполняется в отдельном native C-потоке; Node.js не исполняет IEC-логику в JS event loop.
7. `retain.js` отвечает за энергонезависимое сохранение RETAIN; `modbus.js` — за Modbus TCP; `server.js` — за API и WebSocket; `index.html` — за Web-IDE.

### Межпоточная синхронизация

Текущая версия C-runtime использует OS mutex для доступа к общей памяти:

- macOS/Linux: `pthread_mutex_t`;
- Windows: `SRWLOCK`.

Экспортируемые функции native-библиотеки:

- `plc_shm_lock()`;
- `plc_shm_unlock()`.

`index.js` получает эти функции через Koffi и передаёт их в `createMemoryBridge(meta, fns)`. Операции JS Bridge чтения/записи разделяемой памяти выполняются под этим mutex. C-поток также блокирует доступ при чтении входов, записи выходов и обновлении диагностических полей.

Не возвращаться к схеме, где `volatile`, compiler barrier или обычные чтения/записи payload объявляются достаточной синхронизацией между C и JS. Также не использовать `Atomics.waitAsync` как обязательный механизм пробуждения цикла. Текущий JS listener использует polling примерно 10 мс; это канал обновления UI, а не период PLC scan.

### Контракт `codegen.js` ↔ `index.js`

`createMemoryBridge(meta, fns, existingSab?)` требует native-функции `plc_shm_lock` и `plc_shm_unlock`. Bridge предоставляет:

- `writeInputs(values)` — запись только в `meta.inputs`;
- `readOutputs()` — чтение выходного отображения;
- `readRetainSnapshot()` — чтение RETAIN-переменных из выходного отображения;
- `readDiagnostics()` — `outSeq`, `inSeq`, `lastScanUs`, `maxScanUs`, `overrunCount`, `targetCycleUs`, `lastJitterUs`;
- `resetDiagnostics()` — запрос сброса `maxScanUs` через `cmd_flags`.

Порядок старта важен: сначала загрузить библиотеку и связать `fns`, затем создать Bridge, после этого вызвать `plc_start()`.

`compileProject()` не должен удалять весь `workDir`: в каталоге могут находиться динамические библиотеки, которые ещё загружены процессом. Выходные библиотеки версионируются.

### Online Change: фактические ограничения

Текущие названия режимов API исторически оптимистичны и не должны трактоваться как гарантия непрерывности:

- `hot_swap_zero_downtime`: на практике pause → получение tick → stop native thread → unload старой библиотеки → bind новой → запуск нового native thread с прежним SharedArrayBuffer. Поток ПЛК останавливается; это не zero-downtime.
- При старте новой библиотеки выполняется `config_init__()`. Поэтому обычные IEC-переменные и внутреннее состояние FB могут сброситься даже при одинаковой раскладке памяти.
- `state_migrated`: сейчас переносится снимок старого `readOutputs()` в `writeInputs()` нового Bridge. Это ограниченный перенос совпавших по имени входов/RETAIN, а не экспорт полного состояния ПЛК.
- Полноценные `plc_export_state()` / `plc_import_state()` пока не реализованы. Нет гарантированного переноса внутренних VAR, состояний TON/TOF/TP, экземпляров FB, таймеров и состояния шагов SFC.

Не заявлять zero-downtime и полную state migration, пока это не реализовано и не покрыто тестами. Следующий крупный этап — спроектировать версионируемый state snapshot и безопасный экспорт/импорт IEC-состояния, включая FB и таймеры. Нужно определить политику для несовместимых типов, удалённых/переименованных переменных и изменившейся структуры FB.

### Диагностика и период цикла

C-runtime публикует:

- `last_scan_us` — длительность последнего скана;
- `max_scan_us` — максимальная длительность;
- `overrun_count` — число сканов, превысивших период;
- `target_cycle_us` — целевой период;
- `last_jitter_us` — отклонение старта скана от планового времени;
- `out_seq` / `in_seq` — счётчики обновления данных.

Наличие счётчиков не означает, что реализован fail-safe watchdog. Отдельно спроектировать реакцию на длительный overrun, зависание логики, потерю связи и отказ native thread.

### Известные задачи / порядок дальнейшей работы

1. **Тесты runtime после подтверждённого запуска:** start/stop/restart, pause/resume, многократная запись входов, чтение выходов, RETAIN restore/save, диагностика, длительный прогон с контролем jitter/overrun.
2. **ABI и жизненный цикл:** проверить сигнатуры Koffi и передачу буфера на целевой Node.js/macOS ARM64; обработать ошибки `pthread_create`/`CreateThread`, повторный старт и корректное освобождение mutex/библиотек.
3. **Полноценный Online Change:** спроектировать state snapshot/export/import, затем тесты совместимости layout и миграции.
4. **RT-поведение:** измерить jitter/overrun под нагрузкой; отдельно определить допустимые пределы и поведение при нарушении deadline. Не обещать hard real-time на обычной desktop OS.
5. **Modbus TCP:** проверить TCP stream fragmentation/coalescing, MBAP length, exception responses, лимиты кадров и malformed packets.
6. **IEC 61131-3 coverage:** расширять и тестировать семантику ST/SFC/FBD/LD/IL; не считать упрощённые транспиляторы полной реализацией стандарта.
7. **Безопасность:** проверить HTTP API authentication/authorization, сетевую привязку Modbus и безопасные настройки по умолчанию.

### Правила дальнейшей работы с проектом

- Перед правками читать актуальные файлы проекта, а не полагаться только на эту памятку или старые фрагменты из чата.
- Сохранять существующий интерфейс между `codegen.js`, `index.js`, `retain.js` и `server.js`; если контракт меняется, обновлять все стороны и тесты в одном изменении.
- После изменений выполнять `node --check`, unit/smoke-тесты и сборку целевым TinyCC. Отдельно отмечать, какие проверки действительно выполнены, а какие только запланированы.
- Не называть runtime промышленно сертифицированным или hard real-time. Это инженерный прототип/платформа разработки, пока не пройдены отдельные safety, security и determinism проверки.


### Исправление жизненного цикла native-библиотеки при Stop (2026-12-04)

Обнаружен риск use-after-unload в `SoftPlcEngine.stop()`: после `this.lib.unload()` поля `this.bridge` и `this.fns` ранее оставались доступными. `createMemoryBridge()` замыкает Koffi-функции `plc_shm_lock()` / `plc_shm_unlock()`, поэтому последующий HTTP/WebSocket polling через `readOutputs()`, `getDiagnostics()` или `resetDiagnostics()` мог вызвать native-функцию из уже выгруженной библиотеки и привести к `SIGSEGV`.

Изменённый порядок остановки в `index.stop-fix.js`:

1. Сохранить локальные ссылки на `lib`, `fns`, `bridge`.
2. Отключить JS listener через `isRunning = false` и остановить RETAIN autosave.
3. Вызвать `plc_pause()` и читать RETAIN snapshot только после возврата из pause (native thread подтвердил границу скана).
4. В любом случае вызвать `plc_stop()` для остановки и join native thread.
5. Обнулить `bridge`, `fns`, `lib`, `meta`, чтобы последующие API-запросы получили безопасные `null`/пустые результаты.
6. Только после этого вызвать `lib.unload()`.

`readOutputs()` после остановки должен вернуть `{}`, `getDiagnostics()` — `null`, `resetDiagnostics()` — ничего не делать, поскольку `bridge` уже `null`. Ошибки этапов остановки не должны пропускать вызов `plc_stop()`.

Статус проверки: `node --check index.stop-fix.js` выполнен; полное воспроизведение на целевой macOS ARM64/TinyCC и длительный тест повторных start/stop должны быть выполнены на машине пользователя. Этот патч устраняет найденный в JS-контракте use-after-unload риск, но без native crash backtrace нельзя утверждать, что он единственная причина SIGSEGV.
