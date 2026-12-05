/** IPC channel names shared by main and preload. The renderer only sees `window.gather`. */
export const CH = {
  command: 'gather:command',
  event: 'gather:event',
  authStatus: 'gather:auth:status',
  authSet: 'gather:auth:set',
  pickWorkspace: 'gather:workspace:pick',
  newWorkspace: 'gather:workspace:new',
  recentWorkspaces: 'gather:workspace:recent',
  openRecentWorkspace: 'gather:workspace:open-recent',
  listFiles: 'gather:files:list',
  readFile: 'gather:files:read',
  termOpen: 'gather:term:open',
  termInput: 'gather:term:input',
  termResize: 'gather:term:resize',
  termClose: 'gather:term:close',
  termData: 'gather:term:data',
  termExit: 'gather:term:exit',
} as const;
