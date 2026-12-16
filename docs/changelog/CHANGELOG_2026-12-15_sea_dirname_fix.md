# CHANGELOG — исправление SEA bootstrap (__dirname)

Дата: 2026-12-15

- Исправлен `scripts/build-app-binary.js`: bootstrap-код SEA помещён в IIFE.
- Удалено верхнеуровневое объявление `const __dirname`, конфликтовавшее с `var __dirname`, генерируемым esbuild.
- Для внешних CommonJS-зависимостей используется `globalThis.require ||= Module.createRequire(process.execPath)`.
- Сохранены переменные `SOFTPLC_APP_ROOT` и `SOFTPLC_PACKAGED`.

Проверено локально: синтаксис скрипта Node.js и отсутствие конфликта между IIFE-bootstrap и верхнеуровневым `var __dirname`.
Кроссплатформенная SEA-сборка и запуск установщиков в GitHub Actions этим изменением не подтверждены.
