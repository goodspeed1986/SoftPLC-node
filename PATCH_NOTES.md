# SoftPLC — GVL Web-IDE patch (2026-12-07)

## Состав

- `server.js` — API и файловый обмен `.gvl`.
- `public/index.html` — отдельное дерево GVL, создание и редактирование через общий IEC-редактор.
- `bundler.js`, `codegen.js` — GVL compiler patch из предыдущего этапа, включён для целостности.
- `README.md` — актуальная документация.
- `test/` — тесты метаданных, GVL bundling и Web-IDE/API контракта.

## Установка

Сделайте резервные копии текущих файлов, затем замените:

- `server.js` в корне SoftPLC;
- `public/index.html` в каталоге `public`;
- `bundler.js` и `codegen.js` в корне SoftPLC;
- `README.md` в корне SoftPLC;
- тесты в `test/` (не удаляя остальные тесты проекта).

`index.js` намеренно не включён: в текущей архитектуре он уже передаёт `bundleInfo.variableDeclarations` третьим аргументом в `parseVariablesCsv()` и не требует изменений для этого этапа.

## Что реализовано

1. Создание GVL из IDE, например `GVL_Process.gvl`.
2. Отдельная секция Global Variable Lists в дереве проекта.
3. Открытие и редактирование GVL в том же текстовом IEC-редакторе.
4. Сохранение открытого файла перед созданием новой GVL.
5. API `/api/files` принимает и отдаёт `.st` и `.gvl`.
6. ZIP import принимает `.st` и `.gvl`; ZIP export уже архивирует весь `src`.
7. Файлы `GVL_*.st` также отображаются в дереве GVL.
8. GVL компиляторная поддержка предыдущего этапа остаётся включённой.

## Ограничения

- Это текстовый редактор GVL, а не табличный визуальный редактор объявлений.
- `VAR_EXTERNAL` в POU не генерируется автоматически.
- Направление физического I/O и таблица I/O Mapping не реализованы этим патчем.
- GVL global writes из Plugin Host и GVL RETAIN restore остаются отдельными задачами.
- `GVL_*.st` зарезервировано под GVL и не должно использоваться для обычных POU.

## Проверки

Выполнены локально:
- `node --check server.js`
- `node --check` для inline JavaScript из `public/index.html`
- `node --check bundler.js`
- `node --check codegen.js`
- `node test/variable-metadata.test.js`
- `node test/gvl.test.js`
- `node test/web-ide-gvl.test.js`

Синтетические проверки пройдены. Полная сборка через целевой MatIEC/TinyCC и проверка UI в браузере пользователя в этом окружении не выполнялись.
