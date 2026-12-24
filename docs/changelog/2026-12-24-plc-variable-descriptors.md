# PlcVariableDescriptor и выделение SharedMemory bridge

Дата: 2026-12-24

## Изменения

- `plc_runtime.c` больше не содержит сгенерированные операции для каждой IEC-переменной.
- Codegen генерирует `plc_shm.h`, `plc_shm.c` и `plc_variables.c`.
- Добавлена таблица `PlcVariableDescriptor`: стабильный ID, полный IEC-путь, адрес MatIEC-значения, optional IEC flags pointer, тип, размер и offsets SharedArrayBuffer.
- Общие циклы обмена обрабатывают дескрипторы без индивидуальных `read/apply/write/force` фрагментов.
- Для глобальных IEC-переменных адреса назначаются в `plc_variables_init()` после загрузки библиотеки.
- Online Change сохраняет относительный порядок старых переменных с совпадающими IEC-путём и типом; новые и type-changed переменные добавляются в конец нового descriptor table.
- Добавлена проверка native descriptor count и размера SharedArrayBuffer при создании JS bridge.
- Force, Online Write, входные данные, публикация выходов и per-variable state restore сохранены в общем механизме.

## Проверки

- `node --check` для `backend/codegen.js` и `backend/index.js`.
- Node test suite для descriptor generation / Online Change order / ABI mismatch: 3/3 passed.
- GCC `-fsyntax-only` для сгенерированных `plc_runtime.c`, `plc_shm.c`, `plc_variables.c` с тестовыми IEC stub headers: passed.
- Реальная сборка MatIEC + TinyCC и запуск PLC на целевом toolchain не выполнялись; требуется проверка на установленном тулчейне SoftPLC.

### Исправление форматирования IEC TIME

- Добавлена отсутствовавшая `formatIecTimeMilliseconds()` для чтения значений IEC `TIME` из shared memory.
- `readOutputs()` теперь может преобразовывать секунды и наносекунды в миллисекунды без `ReferenceError`.


## Дополнение: Shared Memory ABI v2 и compile timing

- ABI Shared Memory зафиксирован версией `2`, magic `SOFT` и заголовком размером 64 байта.
- В заголовок добавлены `total_size`, `descriptor_count`, `generation`, runtime state и зарезервированное поле.
- Экспортированы native ABI getters и `plc_shm_validate()`. Node.js проверяет ABI version, header size, generation, descriptor count и buffer size до запуска PLC. Native attach повторно валидирует заголовок.
- Смещения полей SharedArrayBuffer начинаются с 64 байта; JS offsets синхронизированы с C header.
- Добавлены состояния runtime: initialized, running, paused, stopped.
- `compileProject()` выводит длительность bundler, MatIEC, Codegen и TinyCC, а при ошибке — неуспешный этап и время до сбоя.
- Тесты: ABI v2 header validation, in_seq offset, descriptor mismatch и Online Change order.


## Дополнение: составные IEC-типы и массивы

- Рекурсивное раскрытие пользовательских STRUCT, вложенных STRUCT и их скалярных листьев.
- Поддержка `ARRAY OF STRUCT`, массивов элементарных типов и массивов, объявленных внутри STRUCT.
- Поддержка многомерных деклараций с перечисленными диапазонами: `ARRAY[a..b, c..d] OF T`; C-адрес строится как `.table[i][j]`.
- Поддержка структурированных переменных внутри пользовательских FB и вложенных экземпляров FB.
- Добавлена поддержка составных GVL-переменных: адреса глобальных структур и массивов привязываются во время `plc_variables_init()`, а не в статических C-инициализаторах.
- Исправлено построение адреса массива внутри STRUCT: используется wrapper-переход `.FIELD.value.table[...]`.
- Сохранены индексы IEC-массивов и их реальные нижние границы в путях дескрипторов.
- Добавлены ограничения безопасности: до 256 элементов на размерность и до 4096 скалярных листьев; неподдерживаемые вложенные `ARRAY OF ARRAY` выводятся в консоль и не получают дескрипторов.
- Добавлены тесты для структур, массивов структур, массивов внутри структур, двумерных массивов, вложенных FB и GVL; добавлена GCC syntax-check проверка с IEC stub headers.

Проверки дополнения: `node --test test/*.test.js` — 10/10; `node test/compile-composite-c.js` — GCC syntax check passed. Эти тесты используют синтетические IEC C-заголовки; полная сборка конкретной версии MatIEC + TinyCC остаётся обязательной интеграционной проверкой.
