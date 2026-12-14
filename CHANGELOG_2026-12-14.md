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
