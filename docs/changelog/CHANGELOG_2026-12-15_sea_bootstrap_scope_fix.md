# SEA bootstrap scope fix — 2026-12-15

## Исправление
Убрано top-level объявление `const __dirname` из esbuild banner в
`scripts/build-app-binary.js`. esbuild сам генерирует `__dirname` для
Node.js bundle, если исходные модули его используют. Два объявления в одной
области видимости приводили к `Identifier '__dirname' has already been declared`
и срывали генерацию V8 code cache на всех целевых платформах.

Инициализация `SOFTPLC_APP_ROOT`, `SOFTPLC_PACKAGED` и `globalThis.require`
теперь выполняется внутри изолированной bootstrap-функции. Это не конфликтует
с переменными, которые генерирует esbuild.

## Проверки
- Статически проверена структура bootstrap banner и отсутствие top-level
  `const __dirname` / `const require`.
- Полная SEA-сборка и запуск GitHub Actions требуют целевых runner и в этой
  среде не подтверждались.
