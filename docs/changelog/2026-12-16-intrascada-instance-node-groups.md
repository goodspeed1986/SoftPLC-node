# 2026-12-16 — IntraSCADA instance folders and node-aware channel configuration

- Grouped `single: 0` IntraSCADA plugin instances under a visual package folder in Plugin Manager; each instance remains independently configurable and controllable.
- Added hierarchical channel rendering for root channels, folders, device nodes, nested folders, and channels.
- Channel forms now receive the selected parent node context (`parentname`, `parentunitid`, `parentoffset`) through the `pnode` form group.
- Fields listed in `manifest.share_node_folder_fields` are copied from the containing node to its child channels when saving, preserving the IntraSCADA v5 shared-node-field behavior.
- Added recursive deletion for selected folder/node groups and their descendants.
- Exposed `single` and `share_node_folder_fields` in the plugin configuration response.
- Updated README with the IntraSCADA instance/folder/node model.
