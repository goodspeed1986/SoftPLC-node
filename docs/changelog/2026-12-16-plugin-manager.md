# 2026-12-16 — Независимые плагины SoftPLC

- Добавлен Plugin Manager с отдельными пакетами расширений, манифестом `plugin.json`, версионированием Plugin API и отдельными конфигурациями в каталоге настроек пользователя.
- Плагины запускаются как отдельные Node.js child processes через IPC. Определены сообщения `softplc:configure`, `softplc:hello`, `softplc:ready`, `io:channels`, `io:input`, `io:output`, `plugin:command`, `plugin:response`, `plugin:log`, `plugin:status`, `softplc:shutdown`.
- Каналы получают глобальные ID `<pluginId>:<localChannelId>`, чтобы исключить коллизии между расширениями.
- Каталог плагинов настраивается в System Settings и через `SOFTPLC_PLUGINS_DIR`; по умолчанию используется пользовательский каталог данных, чтобы не требовать прав администратора для установки расширений.
- Добавлены API установки ZIP-пакетов, включения/выключения, перезапуска, удаления и отправки команд.
- Сборка SoftPLC больше не копирует `plugins/` и не поставляет драйверы внутри приложения.
- PLC scan thread не выполняет IPC или сетевые операции: Plugin Manager и I/O Manager обрабатывают данные вне native scan, входы применяются через существующий snapshot на границе цикла.
