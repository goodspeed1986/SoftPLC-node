# SoftPLC Runtime v1.7 — IEC 61131-3 Soft PLC

Программный ПЛК на Node.js с Web-IDE, **Online Change** (правка логики без остановки процесса), Live-отладкой и Modbus TCP.

## Возможности

| Функция | Описание |
|---------|----------|
| **Языки МЭК 61131-3** | ST, SFC, FBD, IL, LD |
| **POU** | PROGRAM, FUNCTION_BLOCK, FUNCTION |
| **Online Change** | Hot-swap при неизменной раскладке памяти или миграция состояния |
| **Live Debugger** | Force/Unforce, Online Write, телеметрия цикла, overrun |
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

### 2. Подготовка тулчейна (iec2c + tcc)

MatIEC (`iec2c` и стандартная библиотека `lib/`) загружается из готовых релизов [Autonomy-Logic/matiec](https://github.com/Autonomy-Logic/matiec/releases) для Windows x64, macOS ARM64, Linux x64 и Linux ARM64. TinyCC собирается на runner целевой платформы. Linux ARMv7 временно исключён из CI и релизной матрицы.

```bash
npm ci
npm run build:toolchain:linux-x64  # Linux x64
# либо для текущей платформы:
bash scripts/build_toolchain.sh <platform-key>
```

Поддерживаемые ключи: `win32-x64`, `macos-arm64`, `linux-x64`, `linux-arm64`. Для каждого target используется runner соответствующей архитектуры. `MATIEC_RELEASE_TAG` фиксирует бинарный release MatIEC; `MATIEC_ASSET_URL` позволяет явно указать архив.

Результат сохраняется в `toolchain/<platform-key>/` и `toolchain/matiec/lib/`.

### 3. Запуск

```bash
npm start
# Web-IDE:  http://localhost:3000
# Modbus:   TCP :5020
```

Порт можно задать: `PORT=8080 npm start`


## GitHub Actions / Releases

CI/CD разделён на два независимых workflow (оба запускаются вручную через Actions):

1. **Build SoftPLC Toolchain** (`.github/workflows/build-toolchain.yml`) — собирает MatIEC/TinyCC для Windows x64, macOS ARM64, Linux x64 и Linux ARM64. Публикует версионированные архивы `softplc-toolchain-<target>.zip` в GitHub Release с тегом `toolchain-vX.Y.Z`. Linux ARMv7 временно исключён.
2. **Build SoftPLC Application** (`.github/workflows/build-standalone.yml`) — скачивает выбранную версию Toolchain Release, собирает приложение в Node.js SEA executable и публикует платформенные пакеты в Release `vX.Y.Z`. В каталоге приложения остаются исполняемый файл и runtime-ресурсы (Koffi, Web UI, библиотеки и Toolchain). Плагины устанавливаются отдельно в настраиваемый каталог данных.

Сначала запустите **Build SoftPLC Toolchain**, укажите версию и дождитесь публикации `toolchain-vX.Y.Z`. Затем запустите **Build SoftPLC Application** с той же версией Toolchain. Для публикации общего релиза приложения выберите `target=all` и `publish_release=true`.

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
| POST | `/api/force` | Force/Unforce переменной через native scan |
| POST | `/api/write` | Однократная запись переменной перед следующим scan |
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
- Windows x64, macOS ARM64, Linux x64 и Linux ARM64

## Лицензия

MIT


## Отладка IEC TIME и таймеров TON

`TIME` в MatIEC представлен структурой `IEC_TIMESPEC` с полями `tv_sec` и `tv_nsec`, а не скалярным целым числом. В диагностическом SharedMemory bridge значение передаётся двумя фиксированными `int64_t` полями, чтобы не зависеть от разрядности `long int` на целевой платформе.

В Live Debugger значения типа `TIME` возвращаются как строка в миллисекундах (например, `2250 ms`). Для TON отображаются только поля интерфейса:
- `IN` — вход BOOL;
- `PT` — заданное время, миллисекунды;
- `Q` — выход BOOL;
- `ET` — прошедшее время, миллисекунды.

Внутренние поля `EN`, `ENO`, `STATE`, `PREV_IN`, `CURRENT_TIME`, `START_TIME` не выводятся. Алгоритмы и вызовы TON не изменяются.

**Ограничения текущей реализации:** TIME доступен только для чтения в диагностическом мосте. TIME не включается в запись входов, RETAIN snapshot и миграцию состояния Online Change. Поддержка записи/force и восстановления TIME требует отдельной реализации и проверки.

### История изменений

- **2026-12-07 — IEC TIME в Live Debugger:** добавлено чтение `IEC_TIMESPEC` через два фиксированных `int64_t` поля SharedMemory, отображение в миллисекундах, фильтрация внутренних полей TON сохранена. Добавлен синтетический тест `test/time-debugger.test.js`.


## Online Change: инициализация новых переменных и перенос состояния

При Online Change runtime сначала выполняет `config_init__()` новой версии программы, после чего применяет снимок значений старой версии. Чтобы восстановление существующих переменных не затирало инициализаторы новых переменных нулями, SharedMemory содержит отдельный `uint8_t` restore-marker для каждого скалярного поля, участвующего в миграции.

Правила переноса:

- Совпали полный IEC-путь (`fullPath`) и точный IEC-тип (`iecType`) — значение переносится, marker устанавливается в `1`.
- Переменная новая, удалённая из snapshot или изменившая IEC-тип — marker остаётся `0`; значение, установленное `config_init__()` по `:=`, сохраняется.
- TIME остаётся вне state migration: для него используется отдельный read-only диагностический путь.
- Глобальный `cmd_flags` bit 1 сигнализирует о наличии staged snapshot, но решение о восстановлении принимается отдельно для каждого поля.

**Важно про изменение `:=` у уже существующей переменной.** Инициализатор IEC — это значение при инициализации экземпляра, а не команда записи в работающую переменную. При Online Change текущее runtime-значение существующей переменной сохраняется. Поэтому изменение `ADDER : REAL := 1.0` на `ADDER : REAL := 5.0` само по себе не изменит живое значение `ADDER`, и шаг `CNT := CNT + REAL_TO_INT(ADDER)` останется прежним. Для изменения уставки во время работы используйте отдельную операцию Online Write (`POST /api/write`) для поддерживаемых скалярных переменных. Force (`POST /api/force`) реализован отдельно от обычной записи входов и поддерживает внутренние `VAR`, входы, выходы и глобальные скалярные переменные, экспортированные в `VARIABLES.csv`.

### Проверка

Из корня проекта:

```bash
node --test test/online-change-state.test.js
```

Синтетические тесты проверяют перенос совпадающей переменной, отсутствие восстановления для новой/несовместимой переменной, очистку stale marker в повторно используемом SharedArrayBuffer, независимость Force/Online Write slots и точки применения команд в generated C. Проверка полного C-сборочного цикла требует MatIEC/TinyCC и проекта с реальными `POUS.h`/`Config0.h`; она в этом патче не выполнялась.

### История изменений

- **2026-12-08 — Per-variable Online Change restore:** добавлены индивидуальные restore-markers в SharedMemory layout; generated C восстанавливает только переменные с установленным marker. Новые и несовместимые переменные сохраняют IEC initializer. Добавлены тесты `test/online-change-state.test.js`.


## Force / Unforce и Online Write

Force и Online Write реализованы как команды SharedMemory, которые исполняются **в native PLC scan thread**. Node.js только публикует команду под общей блокировкой; он не изменяет IEC-объекты напрямую.

### Force / Unforce

- `POST /api/force` с `{ "name": "PRG_MAIN.ADDER", "value": 5.0, "enabled": true }` включает Force.
- `POST /api/force` с `{ "name": "PRG_MAIN.ADDER", "enabled": false }` снимает Force.
- Значение Force хранится в отдельном слоте SharedMemory для каждой поддерживаемой скалярной переменной, не смешивается с обычным входным snapshot.
- Native runtime применяет Force перед выполнением логики и повторно после `config_run__()`. Поэтому принудительное значение сохраняется в конце каждого цикла, даже если ST присвоил переменной другое значение.
- При Online Change Force-карта Node.js сохраняется и повторно применяется к новой версии, если переменная с таким именем поддерживается новой раскладкой.

**Граница семантики:** это runtime Force на границах scan. Запись ST в середине одного scan может временно изменить переменную и повлиять на последующие вычисления в том же scan; после завершения логики Force будет восстановлен, а следующее выполнение начнётся с forced value. Полное подавление каждой операции присваивания внутри generated IEC C-кода (assignment-level force) пока не реализовано. Не использовать как замену аппаратной блокировке/защитам.

### Online Write

- `POST /api/write` с `{ "name": "PRG_MAIN.ADDER", "value": 5.0 }` ставит одноразовую команду.
- Команда потребляется native scan thread один раз перед следующим `config_run__()`.
- Online Write не включает Force: программа может изменить переменную последующими ST-операторами.
- Для BOOL Web-IDE переключает значение; для числовых типов запрашивает новое значение.

TIME и прочие read-only/неподдерживаемые поля не принимают Force/Online Write. Числовые типы, перечисленные в TYPE_MAP codegen, используют соответствующий DataView ABI; TIME исключён.

### История изменений

- **2026-12-08 — Native Force / Online Write:** добавлены отдельные force/write slots на каждую скалярную переменную, применение команд в native scan thread, API `/api/force` и `/api/write`, кнопка WRITE в Live Debugger. Force повторно устанавливается после выполнения логики; assignment-level suppression не заявляется.


## I/O Mapping: привязка IEC-переменных к каналам оборудования

Поток данных отделён от PLC scan thread:

1. `PluginManager` запускает каждый установленный драйвер в отдельном Node.js child process и принимает его IPC-сообщения.
2. `IoManager` проверяет mapping, тип, направление и качество, применяет transform.
3. Все входы одного пакета драйвера записываются одним вызовом `engine.writeInputs()` в SharedArrayBuffer.
4. Native runtime забирает согласованный snapshot на границе scan через `apply_inputs_from_shm()`.
5. После scan `IoManager` публикует изменившиеся выходы через IPC обратно в Plugin Host.

Сетевые запросы, ожидания и Modbus I/O не выполняются внутри native PLC scan thread.

### Формат mapping

Сохраняется обратная совместимость с прежними полями `channelId`, `variable`, `direction`, `scale`, `offset`:

```json
{
  "channelId": "vendor.modbus-tcp:holding-register-0",
  "variable": "STD_CONF.G_TEMPERATURE",
  "direction": "input",
  "scale": 1,
  "offset": 0,
  "enabled": true,
  "quality": {
    "timeoutMs": 2000,
    "onBad": "HOLD",
    "safeValue": 0,
    "strict": false
  }
}
```

`variable` может быть полным IEC-путём из `variableRegistry` или коротким именем, если оно однозначно. При неоднозначном коротком имени mapping не активируется — используйте `fullPath`.

`direction` должен совпадать с направлением IEC-декларации:
- `input` — физический канал → IEC-переменная;
- `output` — IEC-переменная → физический канал.

GVL-переменные с `%I` экспортируются как входы. Для них SharedMemory содержит отдельный input slot, а native C-код записывает значение через `__GET_GLOBAL_<NAME>()`. `%Q` globals остаются выходами. Это не смешивает input snapshot и output telemetry.

### Качество и таймаут

`quality.onBad` для входов:
- `HOLD` — оставить последнее принятое значение;
- `SAFE_VALUE` — один раз записать `quality.safeValue` при переходе в плохое/устаревшее состояние;
- `DISABLE_UPDATE` — не обновлять значение до восстановления качества.

`quality.timeoutMs` ограничивает возраст последнего хорошего значения. Таймаут проверяется в JS-контексте вне native scan. При плохом качестве выходной mapping блокирует отправку команды; выход не заменяется нулём.

Семантика `chstatus` зависит от конкретного драйвера. Boolean и текстовые статусы `GOOD/OK/VALID` и `BAD/ERROR/OFFLINE` распознаются напрямую. Числовые статусы намеренно не интерпретируются без конфигурации `quality.goodValues` / `quality.badValues`; `quality.strict: true` запрещает принимать неизвестный статус как хороший. Для legacy mapping без строгого режима неизвестный статус сохраняет прежнюю совместимость.

### API для редактора

- `GET /api/io-mappings` — mappings, их runtime status, доступные IEC variables и Modbus channels.
- `POST /api/io-mappings` с телом `{ "mappings": [...] }` — сохранить mapping в пользовательском системном каталоге настроек и применить его без перезапуска PLC.

`GET`/`POST` возвращают runtime-поля `resolved`, `quality`, `ageMs` и `error` в `status`. После компиляции или Online Change registry перечитывается автоматически при следующем обмене I/O.

### Каналы установленных расширений

Состав каналов поступает от установленных плагинов через IPC `io:channels`. Глобальный ID канала имеет формат `<pluginId>:<localChannelId>`. Драйверы не поставляются в составе SoftPLC и устанавливаются отдельно через Plugin Manager.


## Изменения интерфейса

- Компоновка в стиле OpenPLC: Project Explorer и Library слева, редактор в центре, Debugger и Control Center снизу.
- Два редакторских поля сохранены: объявления переменных и тело ST-программы.
- Scan telemetry размещена в верхней правой части заголовка.
- Индикатор WebSocket-соединения находится рядом с телеметрией.
- Переключение OFFLINE/ONLINE выполняется в редакторе переменных; верхняя панель не содержит отдельной кнопки Online.
- Кнопка «Компилировать и загрузить» вызывает `/api/compile`; при успешной загрузке редактор переходит в ONLINE.
- Таблица Variables снизу показывает live-переменные и предоставляет FORCE/UNFORCE.
- Сохранены существующие ID элементов и inline handlers, необходимые текущему `app.js`.
- CSS встроен в `index.html`, чтобы избежать повторения проблемы с недоступными CSS URL.

## Обновление интерфейса (resizable workspace)

Замените каталог `public` содержимым каталога `public` из архива, сохранив структуру.
Верхняя панель содержит компактную телеметрию, индикатор WebSocket, Start/Pause, системные настройки и Compile & Load. Отдельной кнопки Online нет.
Нижняя панель Variables / Controller / Tasks / Plugins скрыта из рабочего пространства;
консоль остаётся под редактором. Ширина дерева, высота области объявлений и высота консоли
меняются перетаскиванием разделителей. Тема оформления настраивается в System Settings.

## Вкладки объектов

Верхняя панель теперь является панелью открытых документов. Выбор PROGRAM, FB, FUNCTION,
GVL, TASK, Plugin, категории или Controller в дереве открывает соответствующую вкладку.
Переключение между вкладками возвращает выбранный объект, а крестик закрывает вкладку.
Один и тот же узел не дублируется в панели вкладок.


UI adjustment: removed the redundant “Structured Text · Program body” bar; the declaration/body boundary is now a thin divider. Non-editor tree objects hide the entire editor stack and breadcrumb, so no blank editor/declaration regions remain. Delete action is retained in the editor breadcrumb.

## Исправление переключения FB / PROGRAM

Перед переключением между документами активный редактор сохраняет буферы объявлений и тела программы в исходный файл. Поиск исходного файла POU теперь сначала использует структуру проекта, а при отсутствии/устаревшем `fileName` выполняет резервное сопоставление по объявлению `FUNCTION_BLOCK`, `PROGRAM` или `FUNCTION` в содержимом файлов. Это устраняет зависимость открытия следующего POU от того, какой объект был открыт первым.

## Заголовок POU и нумерация объявлений

- В заголовке панели объявлений показывается реальная IEC-декларация: `PROGRAM <имя>`, `FUNCTION_BLOCK <имя>` или `FUNCTION <имя>`; подпись `VAR · Объявление переменных` удалена.
- В панели объявлений добавлена нумерация строк с синхронизацией вертикальной прокрутки.
- Навигационная цепочка отображает актуальный тип POU (Program / FB / Function) и имя объекта.

## Task Configuration and selective Online Monitoring

- `server.js` now accepts per-WebSocket `subscribe` / `unsubscribe` messages. Each client receives only variables matching the active POU's declaration names and FB instance paths.
- PLC cycle diagnostics remain independent of variable subscriptions and continue to be sent to every connected WebSocket client.
- The frontend subscribes when an IEC POU is active in ONLINE mode and unsubscribes when switching to Task, Plugin, Controller, project overview, or OFFLINE.
- The desired subscription is replayed after WebSocket reconnect.
- Task Configuration is available from the Tasks tree. It edits task interval/priority and ordered PROGRAM calls, writes TASK/PROGRAM bindings back into the IEC CONFIGURATION resource, and stores watchdog UI settings in `tasks.json`.
- Watchdog settings are persisted but are not enforced by the current Runtime. Cycle type is currently supported in the editor; event-task scheduling is not implemented.
- Project scanning now recognizes POU declarations in a combined `.st` file that also contains CONFIGURATION and/or VAR_GLOBAL sections.

## SoftPLC telemetry correction (2026-12-11)

- Telemetry now reads the compiler registry fields actually emitted by `codegen.js` (`ownerType`, `scopeKind`, `fullPath`) instead of relying only on legacy `pouName` / `scope` / `program` fields.
- Runtime telemetry de-duplicates by IEC `fullPath`, so same-named variables in different POUs are not collapsed before subscription filtering.
- WebSocket subscriptions include the configured PROGRAM instance names from the project's IEC CONFIGURATION. This lets the server scope flattened FB internals (for example `MainInst.Timer1.ET`) to the selected PROGRAM.
- Subscription matching is isolated in `telemetry-filter.js` and covered by tests for same-name POU locals, TON internals, and nested FB instance paths.
- WebSocket transport now also times out a socket stuck in CONNECTING for 8 seconds and schedules a reconnect.

## Validation performed

- `node --check` passed for the changed JavaScript modules and frontend bundle.
- `npm test`: 30 tests passed in the current validation run.
- Plugin Manager, PluginHost compatibility, and platform path tests: 11 tests passed.
- Dependencies were not installed in this environment (`node_modules` is absent), so full HTTP server startup, browser interaction, and ZIP installation through the real `adm-zip` dependency were not executed.
- MatIEC/TinyCC compilation, native PLC scan, macOS code signing, and physical fieldbus communication were not tested in this environment.

The archive is a full replacement project tree, including backend, frontend, tests, scripts, documentation, and GitHub Actions workflows. Preserve your existing user projects, runtime data, system settings, and locally built Toolchain artifacts when replacing the source tree.

## Системные настройки и библиотека IDE

Системные настройки хранятся в `system-settings.json`. Поддерживаются пути к TinyCC (`tcc`), MatIEC (`iec2c`) и `matiec/lib`, каталогам проектов, библиотек и устанавливаемых плагинов, уровень и файл логирования, HTTP/WebSocket порт, период телеметрии, WebSocket watchdog, автоматические ZIP-резервные копии (интервал, каталог и глубина хранения), а также тема интерфейса. HTTP и WebSocket используют один порт; изменение порта требует перезапуска сервера.

В настройках доступна диагностика наличия файлов toolchain и каталогов. Она проверяет доступность путей и право запуска исполняемых файлов, но не заменяет тестовую компиляцию IEC-проекта.

Стандартные Function Blocks и Functions представлены элементами дерева Library. Их можно перетащить в ST editor. Для FB диалог запрашивает имя экземпляра: объявление добавляется в верхнюю секцию declarations, вызов — в тело ST в позицию курсора. Для функции диалог запрашивает имя переменной результата, тип результата и аргументы; переменная объявляется в declarations, вызов вставляется в ST. Список стандартных функций является каталогом IDE; фактическая доступность определяется конкретной сборкой MatIEC.

Пользовательские FB хранятся в каталоге `libraries/user` (или в настроенном каталоге библиотек). В текущей реализации поддерживаются создание, редактирование и удаление пользовательского FB и перенос его исходника в проект при вставке. Полноценное управление версиями, зависимостями, импортом/экспортом библиотечных пакетов и разрешением зависимостей между FB остаётся следующим этапом разработки.

### Изменения 2026-12-14

- Расширены System Settings: каталоги проектов/библиотек, логирование, HTTP/WebSocket порт, период телеметрии, WebSocket watchdog, автоматические резервные копии и диагностика toolchain.
- Standard FB / Standard Functions доступны как draggable элементы непосредственно в дереве Library.
- Вставка FB создаёт объявление экземпляра в declarations и вызов в ST по позиции курсора; вставка функции создаёт переменную результата и вызов.

## Автономная установка и каталоги данных

SoftPLC распространяется как standalone application directory. Для каждой целевой ОС/архитектуры поставляется отдельный пакет с нативным исполняемым файлом Node.js SEA, Koffi, MatIEC (`iec2c`) и TinyCC (`tcc`). Node.js и npm на целевом компьютере не требуются.

### Поддерживаемые целевые платформы

- Windows x64 (`win32-x64`)
- macOS ARM64 (`macos-arm64`, Apple Silicon)
- Linux x64 (`linux-x64`)
- Linux ARM64 (`linux-arm64`)

### Каталоги приложения и пользовательских данных

Platform Manager определяет ОС/архитектуру и вычисляет пути. Storage Manager создаёт каталоги и переносит данные из старой раскладки проекта без перезаписи существующих файлов.

| Данные | Windows | macOS | Linux |
|---|---|---|---|
| Настройки | `%LOCALAPPDATA%\\SoftPLC\\config` | `~/Library/Application Support/SoftPLC/config` | `~/.config/softplc` |
| Проекты | `~/Documents/SoftPLC/Projects` | `~/Documents/SoftPLC/Projects` | `~/Documents/SoftPLC/Projects` |
| Библиотеки пользователя | `~/Documents/SoftPLC/Libraries` | `~/Documents/SoftPLC/Libraries` | `~/Documents/SoftPLC/Libraries` |
| Логи | `%LOCALAPPDATA%\\SoftPLC\\state\\logs` | `~/Library/Logs/SoftPLC` | `~/.local/state/softplc/logs` |
| Кэш/сборки | `%LOCALAPPDATA%\\SoftPLC\\cache` | `~/Library/Caches/SoftPLC` | `~/.cache/softplc` |
| Резервные копии | `%LOCALAPPDATA%\\SoftPLC\\Backups` | `~/Library/Application Support/SoftPLC/Backups` | `~/.local/share/softplc/Backups` |

### Portable mode

Для portable-режима положите пустой файл `portable.flag` рядом с приложением. Настройки, проекты, библиотеки, логи, кэш и резервные копии будут размещаться в `portable-data/` рядом с приложением. Portable-каталог должен быть доступен для записи.

Также доступны переменные окружения `SOFTPLC_APP_ROOT`, `SOFTPLC_PROJECTS_DIR`, `SOFTPLC_LIBRARIES_DIR`, `SOFTPLC_TOOLCHAIN_DIR`, `SOFTPLC_NODE_BINARY`, `SOFTPLC_HOST` и `SOFTPLC_NO_BROWSER=1`.

### Запуск из исходного дерева

```bash
npm install
npm start
# или автономный launcher с открытием браузера:
npm run start:standalone
```

### Сборка standalone-бинарника

Сборка выполняется на runner целевой платформы. В workflow устанавливаются `esbuild` и `postject`, JavaScript приложения объединяется и встраивается в Node.js SEA executable. Рядом с executable остаются необходимые ресурсы: `public/`, стандартные библиотеки, Toolchain, нативный модуль Koffi и отдельный Node.js runtime, который используется для запуска внешних процессов плагинов. Каталог с пакетами плагинов в приложение не копируется. Исходные файлы backend приложения (`server.js`, `index.js` и остальные модули) в пакет не копируются.

Локально для сборки требуются Node.js 22.16.0, `npm ci`, `npm install --no-save --no-package-lock esbuild@0.25.5 postject@1.0.0-alpha.6`, а также Toolchain соответствующей платформы. Затем выполните `node scripts/build-app-binary.js <target> <version>`.

## Standalone releases via GitHub Actions

CI/CD состоит из двух ручных workflow:

1. **Actions → Build SoftPLC Toolchain** — выберите `target=all`, задайте `toolchain_version` и включите `publish_toolchain_release`. Workflow собирает MatIEC/TinyCC и публикует архивы `softplc-toolchain-<target>.zip` в release `toolchain-vX.Y.Z`.
2. **Actions → Build SoftPLC Application** — укажите `version`, ту же `toolchain_version`, выберите `target=all` и включите `publish_release`, если нужно опубликовать итоговый релиз. На выходе формируются Windows Setup `.exe` (Inno Setup), macOS `.dmg` и Linux `.deb` для amd64/arm64.

Поддерживаемые targets: `win32-x64`, `macos-arm64`, `linux-x64`, `linux-arm64`. Linux ARMv7 временно исключён. Toolchain собирается на runner соответствующей архитектуры; приложение также собирается на нативном runner, чтобы Koffi и SEA executable соответствовали целевой платформе.

### Упаковка и защита исходников

Backend JavaScript объединяется через esbuild и встраивается в Node.js Single Executable Application с помощью postject. В дистрибутив не копируются исходные файлы backend приложения. Рядом с бинарником остаются нативный модуль Koffi, frontend assets, IEC-библиотеки и Toolchain. Устанавливаемые плагины размещаются вне каталога приложения. Это усложняет извлечение исходников, но не является криптографической защитой от реверс-инжиниринга. Для macOS выполняется ad-hoc code signing; для публичной поставки потребуется полноценная подпись и notarization, а для Windows — Authenticode signing.

## Структура backend

Реализация серверной части и PLC runtime находится в `backend/`: `index.js` (SoftPlcEngine), `bundler.js` и `codegen.js` (IEC/ST pipeline), `io-manager.js`, `modbus.js`, `plugin-manager.js`, `plugin-host.js` (legacy adapter), `retain.js`, `telemetry-filter.js`, `task-config-utils.js`, `platform-manager.js`, `storage-manager.js`.

Реализация backend хранится только в `backend/`; дублирующих CommonJS-файлов в корне нет. Корневые `server.js` и `launcher.js` — точки входа приложения. `public/`, `toolchain/` и `scripts/` остаются в корне как ресурсы интерфейса, компиляторов и сборки. Плагины хранятся отдельно в настраиваемом каталоге данных. Сборочные пакеты включают каталог `backend/` либо встраивают его код в SEA executable.


## Структура репозитория и история изменений

Исходный код серверной части и PLC runtime находится в `backend/`. В корне оставлены только точки запуска приложения (`server.js`, `launcher.js`), конфигурация проекта, пользовательский интерфейс (`public/`), Toolchain (`toolchain/`) и инструменты сборки (`scripts/`). Устанавливаемые драйверы находятся вне приложения. Не создавайте копии backend-модулей в корне: при добавлении нового серверного модуля размещайте его в `backend/` и импортируйте через путь `./backend/<module>`.

Все отдельные файлы журнала изменений `CHANGELOG*.md` хранятся в `docs/changelog/`. Новые changelog-файлы также добавляйте только в эту папку. Основной `README.md` остаётся в корне и содержит актуальную документацию и краткое описание структуры проекта.

### Журнал изменений

Все файлы CHANGELOG хранятся в `docs/changelog/`. Новые журналы изменений добавляйте только в эту папку; не размещайте CHANGELOG-файлы в корне репозитория.

## Сборка приложения и GitHub Actions

Workflow **Build SoftPLC Application** запускается вручную через **Actions → Build SoftPLC Application → Run workflow** (`workflow_dispatch`). Он не стартует автоматически после сборки Toolchain и не запускается при `git push`. После публикации Toolchain Release нужно отдельно запустить workflow приложения и указать соответствующий `toolchain_version`.

Задания Windows, macOS и Linux описаны матрицей и запрашивают отдельные GitHub-hosted runners. После нажатия Run workflow задания могут некоторое время находиться в состоянии `Queued` / `Waiting for a runner`; это ожидание доступности runner, а не выполнение скрипта сборки. После выделения runner шаги одного задания выполняются последовательно.

Для macOS DMG перед ad-hoc подписью из `.app` удаляются каталоги метаданных репозиториев и CI (`.git`, `.github`, `.svn`), а также служебные файлы Finder. Эти каталоги не нужны приложению и не должны попадать в подписываемый bundle.


## Независимые плагины и Plugin Manager

Драйверы оборудования устанавливаются как отдельные ZIP-пакеты и **не входят** в установщик SoftPLC. Каталог расширений задаётся в System Settings (`pluginRoot`) или переменной окружения `SOFTPLC_PLUGINS_DIR`. По умолчанию используется `Plugins` внутри пользовательского каталога данных SoftPLC; в Portable Mode — внутри `portable-data`.

Каждый пакет содержит `plugin.json`, entry-файл и при необходимости собственные зависимости (например, `node_modules`). SoftPLC не выполняет `npm install` и не запускает install-скрипты из пакета. Плагин запускается отдельным дочерним процессом встроенного Node.js Runtime.

Минимальный манифест:

```json
{
  "id": "vendor.modbus-tcp",
  "name": "Modbus TCP Driver",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "index.js",
  "enabled": false,
  "channels": [],
  "defaultConfig": {}
}
```

### IPC Plugin API v1

| Направление | Тип сообщения | Назначение |
|---|---|---|
| Host → Plugin | `softplc:configure` | Первичная конфигурация и параметры запуска |
| Plugin → Host | `softplc:hello` / `softplc:ready` | Handshake и готовность; `hello` содержит `apiVersion` |
| Plugin → Host | `io:channels` | Публикация списка каналов `{ channels: [{ id, title, ... }] }` |
| Plugin → Host | `io:input` | Снимок входных значений `{ items: [{ id, value, quality }] }` |
| Host → Plugin | `io:output` | Новые значения выходных каналов |
| Host → Plugin | `plugin:command` | Команда расширению |
| Plugin → Host | `plugin:response` | Ответ на команду, включая `requestId` |
| Plugin → Host | `plugin:log` / `plugin:status` | Журнал и состояние расширения |
| Host → Plugin | `softplc:shutdown` | Корректное завершение процесса |

Канал получает глобальный идентификатор `<pluginId>:<localChannelId>`. Это исключает коллизии одинаковых локальных ID разных драйверов. Для I/O mapping используется именно глобальный ID. Входные пакеты проходят через I/O Manager и применяются Runtime согласованным снимком на границе PLC scan. Выходы публикуются после scan и отправляются процессу драйвера через IPC. Сетевой обмен плагина никогда не выполняется в native PLC scan thread.

Пакет устанавливается в Web-IDE → Plugins → «Установить пакет». После установки он выключен; включение выполняется явно. Управление также доступно через `GET /api/plugins`, `POST /api/plugins/install` и `POST /api/plugins/{id}/{enable|disable|restart|uninstall|command}`. Конфигурации плагинов и I/O mappings хранятся отдельно от файлов пакета в системном каталоге настроек пользователя.

Пример минимального расширения и подробный контракт: `docs/plugins/PLUGIN_API.md`, `examples/plugin-template/` и готовый архив `examples/plugin-template.zip`.
