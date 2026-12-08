# SoftPLC — IEC TIME debugger patch

## Изменённые файлы

- `codegen.js`
  - Добавлен тип `TIME` как отдельный bridge type.
  - SharedMemory хранит `tv_sec` и `tv_nsec` в двух `int64_t` полях; это не зависит от размера C `long`.
  - Генерируемый C читает поля существующего `IEC_TIME` через MatIEC accessor.
  - JS bridge преобразует время в строку миллисекунд, например `2250 ms`.
  - TIME не добавляется во входные поля, RETAIN snapshot и Online Change scalar state migration.
  - В `variableRegistry` добавлены `isTime`, `displayUnit: "ms"` и `readOnly: true`.
  - Существующая фильтрация скрытых полей FB сохранена: `EN`, `ENO`, `STATE`, `PREV_IN`, `CURRENT_TIME`, `START_TIME`.
- `README.md`
  - Документированы отображаемые поля TON и ограничения TIME bridge.
- `test/time-debugger.test.js`
  - Добавлен синтетический тест для TON-полей, layout, генерации C и форматирования времени.

## Поля TON в отладчике

Показываются: `IN`, `PT`, `Q`, `ET`.
Скрываются: `EN`, `ENO`, `STATE`, `PREV_IN`, `CURRENT_TIME`, `START_TIME`.

Алгоритм TON, стандартная библиотека MatIEC и код вызова FB не меняются.

## Проверки

```bash
node --check codegen.js
node --check test/time-debugger.test.js
node test/time-debugger.test.js
```

Ожидаемый результат:

```text
PASS IEC TIME read-only bridge, millisecond formatting, TON public fields and internal-field filtering
```

Проверка синтетическая: она подтверждает JS-bridge и структуру генерируемого C-кода, но не заменяет сборку проекта реальным `iec2c`/TinyCC и запуск на целевой машине. Для применения нужно заменить `codegen.js` в текущем проекте и сохранить обновлённый README и тест.
