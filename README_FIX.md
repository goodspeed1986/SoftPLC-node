# SoftPLC — исправление подписки на составные переменные

## Состав архива

- `public/js/app.js` — полный файл Web IDE с исправленной логикой `syncVariableSubscription()`.
- `backend/codegen.js` — Codegen из загруженного файла `codegen(20261223-065639).js`; содержит фильтрацию повреждённых плоских записей MatIEC для полей пользовательских структур.
- `test/structured-composites.test.js` — синтетический регрессионный тест Codegen.

## Что исправлено в app.js

Ранее `instancePaths` включал переменную только если её тип точно совпадал с типом FB/STRUCT. Для объявления `MYTEST : ARRAY[1..4] OF TEST` сравнивалась вся строка `ARRAY[1..4] OF TEST` с `TEST`, поэтому корень массива не попадал в подписку WebSocket.

Теперь тип массива рекурсивно разворачивается до типа элемента. Корневое имя массива добавляется в `instancePaths`, и сервер получает запрос на вложенные runtime-поля.

## Установка

Сделайте резервную копию текущих файлов и замените:

- `public/js/app.js`
- `backend/codegen.js`

Пути указаны относительно корня проекта SoftPLC.

## Проверки

```bash
node --check public/js/app.js
node --check backend/codegen.js
node test/structured-composites.test.js
```

Тест Codegen синтетический. Реальную сборку MatIEC/TinyCC и проверку живой WebSocket-телеметрии необходимо выполнить в вашей среде SoftPLC.
