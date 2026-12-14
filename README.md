# SoftPLC frontend — OpenPLC-inspired layout

Архив содержит полную замену каталога `public` для текущего Node.js сервера SoftPLC.

## Установка

1. Остановите SoftPLC сервер.
2. Сделайте резервную копию текущего `public`.
3. Распакуйте архив в корень проекта.
4. Замените каталог `public` каталогом `public` из архива (не создавайте `public/public`).
5. Запустите сервер и обновите страницу с очисткой кеша (`Ctrl+Shift+R`).

## Изменения интерфейса

- Компоновка в стиле OpenPLC: Project Explorer и Library слева, редактор в центре, Debugger и Control Center снизу.
- Два редакторских поля сохранены: объявления переменных и тело ST-программы.
- Scan telemetry размещена в верхней правой части заголовка.
- Индикатор WebSocket-соединения находится рядом с телеметрией.
- Кнопка Online переключает представление редактора в ONLINE; переход блокируется при несобранных изменениях.
- Кнопка «Компилировать и загрузить» вызывает существующий `/api/compile`; при успешной загрузке автоматически включает ONLINE.
- Таблица Variables снизу показывает live-переменные и предоставляет FORCE/UNFORCE.
- Сохранены существующие ID элементов и inline handlers, необходимые текущему `app.js`.
- CSS встроен в `index.html`, чтобы избежать повторения проблемы с недоступными CSS URL.

## Проверки

- `node --check` выполнен для всех JS-модулей.
- HTML проверен парсером.
- Реальная браузерная проверка и интеграция с запущенным SoftPLC Runtime в этой среде не выполнялись.


## Обновление интерфейса (resizable workspace)

Замените каталог `public` содержимым каталога `public` из архива, сохранив структуру.
Верхняя панель сохраняет Scan telemetry, индикатор WebSocket и кнопки Online / Compile & Online Load.
Нижняя панель Variables / Controller / Tasks / Plugins скрыта из рабочего пространства;
консоль остаётся под редактором. Ширина дерева, высота области объявлений и высота консоли
меняются перетаскиванием разделителей. По умолчанию включена тёмная тема; кнопка в шапке
переключает светлую и тёмную темы.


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

- `node --check` passed for all JavaScript files in this package.
- `npm test`: 6 tests passed.
- `npm run test:plugins`: 2 tests passed (PluginHost configuration normalization and IPC event routing).
- `npm ci` could not complete in the execution environment because DNS resolution for `registry.npmjs.org` failed (`EAI_AGAIN`). Therefore dependency installation and full server startup were not verified here.
- The uploaded archive did not include `scripts/`, the native MatIEC/TinyCC toolchain, or a runnable PLC project fixture. Compiler execution, native runtime scan, browser interaction, and physical Modbus communication were not tested.

The archive is a replacement bundle for the available frontend/backend source files and package manifests. Merge it into the existing SoftPLC project root; preserve your local `scripts/`, `bin/`, project data, and configuration directories.
