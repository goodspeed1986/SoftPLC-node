# macOS DMG codesign и запуск GitHub Actions — 2026-12-16

- Перед подписью `SoftPLC.app` удаляются каталоги `.git`, `.github`, `.svn` из дерева приложения. Это устраняет попадание CI-метаданных npm-зависимостей (в частности `iconv-lite/.github`) в область `codesign --deep`.
- Удаляются `.DS_Store` и AppleDouble `._*` файлы.
- Добавлены `plutil -lint` и `codesign --verify --deep --strict` после подписи.
- В README описано, что workflow приложения запускается вручную (`workflow_dispatch`), не запускается автоматически после Toolchain и что jobs могут ожидать свободный GitHub-hosted runner.
