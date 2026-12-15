# Tree Explorer redesign — 2026-12-14

- Reworked project tree markup so library groups and their entries are nested under their actual parent nodes instead of being appended as sibling rows at the end of the tree.
- Added independent expansion state for Library, Standard FB, Standard Functions and User FB. Selecting an expanded node no longer controls expansion through the active-selection state.
- Kept Library in its existing position in the controller tree; it was not moved to the top of the explorer.
- Preserved the active ST editor while expanding library nodes and retained drag payloads for standard and user library items.
- Preserved tree scroll position across rerenders to avoid jumping to the bottom/top while expanding nodes.
- Added a dedicated modern tree stylesheet with indentation guides, compact rows, clearer disclosure arrows, hover/active states, item-kind hints and an inline action for creating user FBs.
- Loaded the tree stylesheet from `public/index.html`.

## Verification

- `node --check` passed for all JavaScript files under `public/js` and `server.js`.
- `npm test`: 21/21 passed.
- `npm run test:plugins`: 2/2 passed.
- ZIP integrity checked after packaging.
- Browser interaction was not executed in this environment.
