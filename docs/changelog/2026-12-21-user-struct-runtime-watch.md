# Пользовательские STRUCT в Runtime Live Watch — 2026-12-21

## Исправление

MatIEC в используемой конфигурации может не экспортировать поля пользовательских `STRUCT` в `VARIABLES.csv`, хотя объявления и обращения присутствуют в `bundle.st`. Из-за этого поля не попадали в runtime SharedMemory и Live Watch.

## Реализация

- Bundler извлекает определения `TYPE ... STRUCT ... END_STRUCT; END_TYPE` из итогового ST bundle.
- Codegen получает определения структур вместе с декларациями POU.
- По строкам `FB` из `VARIABLES.csv` связываются экземпляры POU с их IEC-типами.
- Для переменных пользовательского STRUCT рекурсивно строятся scalar-листья с полными IEC-путями и C-выражениями MatIEC.
- Поддержаны вложенные STRUCT и массивы scalar/STRUCT с ограничением диапазона массива до 256 элементов, глубины вложенности до 16 и общего числа синтетических leaf-записей до 4096.
- Для полей формируются обычные runtime output slots; поля VAR_INPUT/VAR_IN_OUT и RETAIN дополнительно получают input slots.
- Уже экспортированные MatIEC поля не дублируются.

## Проверки

- Добавлен тест, в котором `VARIABLES.csv` намеренно не содержит полей `Mytest`, но содержит экземпляр PROGRAM; ожидаемые `Mytest.Enabled` и `Mytest.Value` появляются в runtime metadata.
- `node --check` для `backend/bundler.js`, `backend/codegen.js`, `backend/index.js`.
- Полный `node --test`: 46 passed, 0 failed, 1 skipped (тест офлайн ZIP установки пропущен из-за отсутствия `adm-zip`).
- Компиляция MatIEC/TinyCC и реальный PLC runtime в этом окружении не запускались.
