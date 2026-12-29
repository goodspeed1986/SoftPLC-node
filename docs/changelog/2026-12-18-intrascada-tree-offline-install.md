# 2026-12-18 — IntraSCADA forms, tree editing and offline plugin packages

- Improved schema grid rendering and `hide` expression evaluation for IntraSCADA v5 form definitions.
- Added right-click actions for channel, folder and node creation/deletion.
- Added channel drag-and-drop between folders/nodes, including shared node field propagation.
- Added drag-and-drop between virtual project folders; source files are not moved.
- Kept ZIP extraction offline and preserved package contents including `node_modules`; raised bounded archive size limits.
- Added an offline installation regression test and documented the workflow.
