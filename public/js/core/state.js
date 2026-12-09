// Shared UI state. Feature modules receive explicit dependencies instead of reading globals.
export const appState = { projectDirty: false, activeWorkspace: 'project' };
export const expandedRuntimeNodes = new Set();
