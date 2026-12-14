# Library tree and ST insertion fixes — 2026-12-14

- Moved the Library category to the top of the project tree so expanded Standard FB / Standard Functions nodes and their entries appear immediately below the Library node rather than at the bottom of the tree.
- Drag-and-drop of a function block now adds the instance declaration to an existing plain `VAR ... END_VAR` section when present. `VAR_INPUT`, `VAR_OUTPUT`, and other typed sections are not mistaken for plain `VAR`; if no plain `VAR` exists, a new one is created.
- ST call insertion is line-oriented: the snippet is inserted after the line containing the drop/caret position, never in the middle of an identifier or expression. The drop handler uses the textarea selection offset rather than a DOM Range offset (which is not a textarea character offset).
- Added unit tests for declaration placement and line-oriented code insertion.
