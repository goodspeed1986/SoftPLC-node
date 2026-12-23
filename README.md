# SoftPLC Runtime v1.7 — IEC 61131-3 Soft PLC

Программный ПЛК на Node.js с Web-IDE, **Online Change** (правка логики без остановки процесса), Live-отладкой и Modbus TCP.

## Возможности

| Функция | Описание |
|---------|----------|
| **Языки МЭК 61131-3** | ST, SFC, FBD, IL, LD |
| **POU** | PROGRAM, FUNCTION_BLOCK, FUNCTION |
| **Пользовательские типы** | Создание IEC `TYPE ... STRUCT ... END_STRUCT;` в отдельном однопанельном редакторе |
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
- Современная Live-таблица переменных с иерархическим раскрытием STRUCT, массивов и вложенных FB (включая TON/TOF/TP), FORCE/WRITE
- Телеметрия: cycle time, max scan, overrun, jitter
- Симулятор стенда (уровень, температура, кнопки Start/Stop/Fault)
- Multi-project + ZIP


### Пользовательские STRUCT-типы и Live Watch

В категории **Типы данных** создавайте пользовательские типы IEC 61131-3. Тип хранится в отдельном `TYPE_<Имя>.st` и редактируется в одном редакторе исходного объявления (без отдельной панели кода программы). Генератор записывает обязательный разделитель `END_STRUCT;`.

В ONLINE-режиме Live-таблица группирует экспортируемые MatIEC scalar-поля под переменной-экземпляром. Раскрываются вложенные пути STRUCT/FB и поля стандартных таймеров, если MatIEC экспортирует их в `VARIABLES.csv`. Состояние раскрытия сохраняется при поступлении телеметрии. Поля, которые компилятор не экспортирует как доступные scalar-переменные (например, агрегат массива без индексных записей), нельзя показать в Live Watch до расширения compiler bridge.

### Создание TASK из дерева проекта

В категории **Tasks** доступно создание задачи через контекстное меню (правый клик) или кнопку «＋ Создать TASK». Имя проверяется на корректность IEC-идентификатора и уникальность. Новая задача сразу сохраняется в `CONFIGURATION/RESOURCE` файла `config.st` и в `tasks.json`; существующие привязки `PROGRAM` сохраняются. После создания открывается редактор параметров новой задачи. Перед исполнением изменений выполните Compile & Online Change.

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

## Актуальная архитектура SoftPLC (дополнение к исходному описанию)

Текущая сборка использует Node.js Runtime как управляющий процесс, MatIEC (`iec2c`) для генерации C-кода IEC 61131-3, TinyCC для сборки native PLC logic и Koffi/SharedArrayBuffer bridge для взаимодействия с native scan thread. Web-IDE работает через HTTP и WebSocket. Драйверы и полевой обмен выполняются в отдельных дочерних процессах и не включаются в native PLC scan.

### I/O Manager и привязка каналов

Каналы внешних драйверов имеют идентификаторы вида `<instanceId>:<channelId>`. Через **Plugin Channels → I/O Mapping** канал привязывается к полной IEC-переменной GVL. I/O Manager проверяет направление и тип, применяет Scale/Offset и политику качества, накапливает пакет входов для границы scan и отправляет выходные команды драйверам после завершения цикла. Потеря связи сама по себе не обнуляет выходы.

### Online Change, Online Write и Force

- **Online Change** сохраняет значения совместимых существующих переменных; новые или несовместимые переменные получают IEC-инициализаторы.
- **Online Write** выполняет разовую запись значения.
- **Force** хранит отдельное принудительное значение и применяет его на границах цикла, не вмешиваясь в каждое присваивание внутри IEC-кода.

### Standalone и CI

В актуальном CI используются два ручных workflow (`workflow_dispatch`): `build-toolchain.yml` собирает MatIEC/TinyCC для целевых платформ, `build-standalone.yml` собирает приложение с выбранной версией Toolchain. Плагины устанавливаются отдельно в настраиваемый каталог данных и не включаются в базовый дистрибутив SoftPLC.

---

## Совместимость плагинов IntraSCADA

**SoftPLC использует и поддерживает готовые плагины, реализованные по IntraSCADA Plugin API (JavaScript IPC API).** Плагины IntraSCADA можно устанавливать отдельными ZIP-пакетами без переписывания их драйверной логики под SoftPLC. В качестве проверочного пакета используется `ih-v5-modbus-plugin-5.6.10`.

Поддерживается структура пакета IntraSCADA:

- `manifest.json` — манифест возможностей и способа запуска;
- `<plugin>.ih` — идентификатор, описание и версия;
- `<plugin>.json` — схема параметров и каналов;
- `index.js` / `app.js`, локальные модули и `node_modules`;
- запуск JS-модуля отдельным Node.js child process с JSON-аргументом `process.argv[2]` и IPC.

Совместимый `pluginapi` shim реализует основные операции драйверов: `plugin.params.get()`, `plugin.channels.get()`, `plugin.channels.onChange()`, `plugin.onAct()`, `plugin.onCommand()`, `plugin.sendData()`, `plugin.sendResponse()`, `plugin.sendWorkingState()`, `plugin.log()`, `plugin.exit()`, `plugin.send()` и обработчик остановки. Поддерживаются сообщения `get`, `data`, `act`, `command`, `response`, `debug`, `procinfo`, `channels` и `working`. Плагины с `manifest.single=0` могут иметь несколько экземпляров; конфигурации экземпляров хранятся отдельно от файлов пакета.

Каналы IntraSCADA публикуются в каталоге I/O SoftPLC с ID вида `<instanceId>:<channelId>`. Для использования в ST канал связывается через I/O Mapping с глобальной IEC-переменной GVL. Входные значения передаются в I/O Manager и применяются на границе PLC scan; выходные команды отправляются плагину асинхронно после цикла. Драйвер и сетевой обмен никогда не исполняются внутри native PLC scan thread.

Установка выполняется через дерево **Plugins**. После установки откройте **Настроить**, задайте JSON параметров и массива каналов (имена и типы полей берутся из `<plugin>.json` и `manifest.json`), затем включите экземпляр. Для плагинов с `single=0` можно создать дополнительные экземпляры. Каждый экземпляр получает собственные параметры, каналы и состояние запуска.

**Граница совместимости:** реализуется API выполнения плагинов и обмена каналами, но не вся SCADA-платформа IntraSCADA. Функции, зависящие от базы устройств/объектов, истории, визуализаций, административных форм, системных таблиц и хранилища паролей IntraSCADA, не эмулируются. `getPassword()` пока возвращает настроенное значение без расшифровки; не храните production-секреты в параметрах плагина до реализации отдельного хранилища секретов SoftPLC. Для `spawn=1` поддерживается JSON-lines транспорт stdin/stdout; платформозависимые модули должны содержать бинарник для целевой ОС/архитектуры.

Подробности: [`docs/plugins/INTRASCADA_COMPATIBILITY.md`](docs/plugins/INTRASCADA_COMPATIBILITY.md).


## IntraSCADA v5 plugin configuration UI

SoftPLC uses the **IntraSCADA Plugin API** to run existing IntraSCADA extensions rather than requiring drivers to be rewritten for a SoftPLC-specific plugin API. For v5 packages, the Plugin Manager reads the plugin's `manifest.json`, `.ih` shortcut, plugin schema JSON, and the UI definition files `v5/formPluginCommon.json`, `v5/channelform.json`, and `v5/channelfolder.json`.

The IntraSCADA configuration window provides the plugin parameter editor, hierarchical channel/folder editor, channel table, and dedicated debugger/journal/plugin-log tabs. Form layout and controls are generated from the JSON definitions (`grid`, `type`, `data`, `default`, `visible`, `hide`, and field order); Russian labels are resolved from `locale/ru.json` when available. Channel folders and node folders remain in the plugin configuration tree but are not published as process-image I/O channels. Only actual channels are exposed to I/O Mapping.

The supported API contract is the IntraSCADA Plugin API compatibility layer described above. This does not claim to emulate the complete IntraSCADA application (historian, visualization runtime, device database, or unrelated platform services).

### IntraSCADA: экземпляры, узлы и группировка каналов

Для IntraSCADA-плагинов с `manifest.json: { "single": 0 }` Plugin Manager визуально группирует экземпляры в папку пакета. Внутри неё отображаются отдельные экземпляры (`modbus1`, `modbus2` и т. д.); конфигурация, параметры, каналы и состояние запуска каждого экземпляра независимы. Выбор экземпляра открывает справа выдвижную панель конфигуратора с вкладками параметров плагина, каналов, таблицы каналов и диагностики.

В конфигураторе каналы можно располагать в корне, объединять в обычные папки и размещать внутри узлов устройств. Узлы могут содержать вложенные папки и каналы. Для каналов внутри узла форма `channelform.json` получает контекст узла (`parentname`, `parentunitid`, `parentoffset`). Поля, перечисленные в `manifest.json: share_node_folder_fields` (например, `r`, `parentoffset`, `unitid` у Modbus v5), наследуются каналами узла при сохранении конфигурации. Папки и узлы остаются структурными объектами конфигурации и не публикуются как I/O-каналы.


### Plugin Manager UI: дерево Plugins и конфигурация экземпляра

В дереве проекта пункт **Plugins** открывает отдельную рабочую область управления расширениями. В ней доступны установка ZIP-пакета, список всех установленных экземпляров, состояние каждого экземпляра (запущен, запускается, остановлен или ошибка), PID процесса, количество каналов, включение/выключение и перезапуск. Для пакетов IntraSCADA с `single: 0` экземпляры сгруппированы по пакету; создание дополнительного экземпляра доступно из карточки пакета.

Выбор экземпляра открывает его конфигурацию непосредственно в правой рабочей области SoftPLC (без отдельного модального окна) с двумя вкладками:

1. **Общие настройки** — форма строится по `v5/formCommon.json` (совместимый fallback: `formPluginCommon.json`).
2. **Каналы** — список каналов, папок и узлов и форма выбранного элемента строятся по `v5/channelform.json` и `v5/channelfolder.json`. Каналы можно добавлять в корень, объединять в папки и размещать внутри узлов; для дочерних каналов учитываются общие поля узла из `share_node_folder_fields`.

Лишние вкладки диагностики и отдельная таблица каналов не показываются в конфигураторе экземпляра. Общая таблица I/O Mapping остаётся в отдельной категории Plugin Channels.


### Исправление совместимости JSON-списков IntraSCADA v5

Поля `droplist`/`select` в `formCommon.json`, `channelform.json` и `channelfolder.json` могут описывать `data` не только массивом, но и объектом-словарём или строковым списком. Конфигуратор SoftPLC нормализует эти варианты в список опций перед построением HTML-формы. Это предотвращает ошибку `field.data.filter is not a function` при открытии конфигурации плагина.


### Управление каналами и виртуальными папками

- В конфигураторе IntraSCADA v5 правый клик по дереву каналов открывает команды добавления канала, папки, узла и удаления выбранного объекта.
- Каналы и папки можно перетаскивать между узлами/папками; при переносе канала в узел применяются общие поля узла из `share_node_folder_fields`.
- Объекты проекта можно перетаскивать между виртуальными папками своей категории. Перемещение сохраняется в `tree-layout.json` и не меняет расположение ST-файлов или порядок компиляции.
- ZIP-пакеты плагинов устанавливаются автономно: все файлы архива, включая `node_modules`, распаковываются как есть. Установка не запускает `npm install` или `npm ci` и не требует интернета.


### Совместимость форм IntraSCADA Plugin API v5 (уточнение)

Конфигуратор экземпляра использует исходные JSON-схемы пакета IntraSCADA v5:
- `formCommon.json` / `formPluginCommon.json` — общие параметры экземпляра;
- `channelform.json` — параметры канала;
- `channelfolder.json` — параметры папки и узла.

Рендерер поддерживает 12-колоночную сетку `grid` (`xs`), условия `hide` на уровне группы и поля, условия для вариантов `droplist`, вложенные ссылки вида `data.p2.vartype.id`, объектные значения выбранных пунктов и динамические ссылки `__tool.*`. Для Modbus список последовательных портов передаётся в форму через `__tool.comports`; список уровней логирования `loglevelList` содержит уровни 0/1/2 (низкий/средний/высокий). Тип ID пункта `droplist` сохраняется при сохранении формы (число остаётся числом, строка — строкой). Общие поля узла из `share_node_folder_fields` наследуются каналами при добавлении и переносе в узел.

В дереве каналов контекстное меню добавляет канал, папку и узел, удаляет выбранный объект вместе с его дочерним поддеревом. Перетаскивание каналов и папок меняет родительскую связь; циклическое вложение блокируется.

Перетаскивание PRG/FB/Function/TASK/Plugin/GVL между виртуальными папками активирует перенос только для объектов своей категории. Состав исходных файлов и расположение ST/GVL на диске не меняются; метаданные группировки хранятся в `tree-layout.json`.

Офлайн-установка ZIP не запускает `npm install` или `npm ci`: содержимое архива распаковывается как есть, включая `node_modules`, если каталог присутствует в пакете. Лимит загрузки интерфейса — 150 МБ ZIP; лимит распакованного пакета — 1 ГБ. Успешная установка конкретного архива с нативными модулями требует проверки совместимости этих модулей с ОС/архитектурой целевого SoftPLC.

## Пользовательские структурированные типы IEC (STRUCT)

В дереве проекта добавлена категория **«Типы данных»**. Через контекстное меню или кнопку «Создать STRUCT» можно создать пользовательский тип IEC 61131-3 с полями и начальными значениями. SoftPLC сохраняет тип отдельным исходным файлом `TYPE_<Имя>.st`, поэтому он остаётся частью проекта, экспортируется вместе с ним и участвует в общей сборке до POU, которые его используют.

Пример создаваемого исходника:

```iecst
TYPE T_Motor : STRUCT
    Enabled : BOOL := FALSE;
    Speed : REAL := 0.0;
    Samples : ARRAY[0..3] OF INT;
END_STRUCT
END_TYPE
```

После создания тип доступен в объявлениях переменных PRG, FB, FUNCTION и GVL, например `Motor : T_Motor;`. Для изменения состава структуры откройте соответствующий `TYPE_*.st` в редакторе и отредактируйте объявления полей. Изменение типа помечает проект как требующий компиляции и онлайн-загрузки.

Примечание: создание, хранение и включение `TYPE ... STRUCT` в IEC-сборку реализованы. Отображение каждого внутреннего поля пользовательской структуры в Live Watch зависит от того, какие вложенные переменные экспортирует конкретная сборка MatIEC; универсальный shared-memory bridge для произвольных пользовательских структур пока не заявляется.


### Пользовательские STRUCT в Runtime / Live Watch

Runtime поддерживает телеметрию полей пользовательских IEC `TYPE ... STRUCT` даже в конфигурациях MatIEC, где эти поля отсутствуют в `VARIABLES.csv`. При сборке SoftPLC извлекает определения структур из `bundle.st`, связывает декларации POU с экземплярами из `VARIABLES.csv` и добавляет scalar-поля в SharedMemory по полным IEC-путям. Поддерживаются вложенные структуры и массивы структур/скалярных полей (до 256 элементов в одном измерении, глубина 16 уровней, максимум 4096 scalar-полей на генерацию). Существующие поля, уже экспортированные MatIEC, не дублируются.

Для полей `VAR_INPUT`, `VAR_IN_OUT` и `RETAIN` создаются также входные слоты; остальные поля доступны для чтения в Live Watch и для команд Force/Online Write через существующий runtime bridge.

