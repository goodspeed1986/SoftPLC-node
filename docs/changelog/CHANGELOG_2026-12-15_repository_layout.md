# 2026-12-15 — Repository layout cleanup

- Backend implementation is stored only in `backend/`; duplicate root-level CommonJS forwarding modules were removed.
- `server.js` and `launcher.js` now import backend modules directly from `backend/`.
- Unit tests import backend modules from their canonical paths.
- Runtime packaging copies `backend/` rather than a list of obsolete root-level module shims.
- All standalone `CHANGELOG*.md` files were moved to `docs/changelog/`.
- `README.md` documents the canonical backend location and the changelog location/contribution rule.
