# Changes — 2026-12-14

## TASK / PROGRAM bindings
- TASK configuration is rebuilt through a dedicated tested helper.
- All configured PROGRAM calls are written into the IEC RESOURCE section.
- PROGRAM instance names are unique, including repeated calls of the same PROGRAM.
- Existing non-TASK / non-PROGRAM RESOURCE lines are preserved.
- The task API falls back to saved bindings if the CONFIGURATION scanner returns no bindings.

## Online Monitoring subscriptions
- Selecting a source file now immediately replaces the active POU subscription.
- Reloading files (including project switch / compile flow) synchronizes or clears the subscription.
- Closing the last workspace tab unsubscribes.
- Incoming packets are accepted for the watch table only when their subscription POU matches the currently selected POU.
- WebSocket transport retains the most recent subscribe/unsubscribe message and replays it after reconnect.

## Runtime toolbar
- Added a top-toolbar toggle: `▶` starts / resumes; `‖` pauses.
- The icon, tooltip and accessible label follow the Runtime state.
- Pause and Online Monitoring remain independent; pausing does not unsubscribe the current POU.

## Verification
- `npm test`: 11 passing tests.
- `npm run test:plugins`: 2 passing tests.
- `node --check` on all JavaScript files: passed.
- Browser, native toolchain, and physical I/O integration were not run in this environment.

### Дополнительное исправление сохранения нескольких TASK
- `saveTaskConfiguration()` теперь объединяет задачи из IEC CONFIGURATION, `tasks.json` и payload интерфейса по имени (без учёта регистра).
- Частичный payload больше не удаляет ранее сохранённые TASK. Параметры переданной задачи имеют приоритет, остальные задачи сохраняют свои параметры.
- Добавлены регрессионные тесты на сохранение неполным payload и обновление одной задачи без потери остальных.
- Проверка: `npm test` — 13/13; `npm run test:plugins` — 2/2; `node --check server.js` — успешно.

## Удаление TASK

- В редактор Task Configuration добавлена кнопка «Удалить Task» для выбранной задачи.
- Перед удалением показывается подтверждение; если у задачи есть PROGRAM calls, интерфейс сообщает, что они также будут удалены.
- Удаление последней TASK запрещено: в RESOURCE должна оставаться хотя бы одна задача.
- После подтверждения удаление сразу сохраняется в IEC CONFIGURATION и `tasks.json`; отдельное нажатие Save не требуется. Сервер получает явный `replaceTasks: true` и записывает точный актуальный список задач; обычные запросы без этого флага по-прежнему объединяются с существующими задачами, чтобы защититься от частичных payload.
- Вместе с задачей удаляются все связанные с ней PROGRAM instance declarations из IEC CONFIGURATION и записи из `tasks.json`.
- Добавлены тесты точной замены списка задач и сохранения старого merge-поведения для обычных частичных запросов.


## Runtime resource telemetry и список PRG

- В верхней панели отображается `App CPU` — загрузка процесса SoftPLC, нормализованная по числу логических CPU, и `RAM` — RSS процесса (включая память нативных модулей).
- Существующий `PLC CPU` оставлен отдельно: это загрузка PLC scan cycle по диагностике Runtime, а не загрузка Node.js процесса.
- `config.st` исключён из списков POU и GVL. Его `PROGRAM <instance> WITH <task> : <PRG>;` остаются привязками PROGRAM к TASK, но больше не интерпретируются как объявления программ.
- Удаление TASK теперь сразу сохраняет точный список TASK и очищает PROGRAM bindings выбранной задачи. Последняя TASK защищена от удаления.

## Verification (обновлено)
- `npm test`: 16/16 passed.
- `npm run test:plugins`: 2/2 passed.
- `node --check server.js` и `node --check` для всех `public/js/*.js`: passed.
- UI в браузере, работающий Node.js Runtime и нативный toolchain в этой среде не запускались; визуальную интеграцию и фактическую телеметрию на целевой машине нужно проверить после установки зависимостей и запуска проекта.
