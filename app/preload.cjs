const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  load: () => ipcRenderer.invoke('state:load'),
  save: state => ipcRenderer.invoke('state:save', state),
  pick: (project, scope = false) => ipcRenderer.invoke('asset:pick', project, scope),
  import: (project, files, scope = false) => ipcRenderer.invoke('asset:import', project, files, scope),
  importDrop: (project, files, scope = false) => ipcRenderer.invoke('asset:import', project, files.map(file => webUtils.getPathForFile(file)).filter(Boolean), scope),
  copy: (source, target, asset) => ipcRenderer.invoke('asset:copy', source, target, asset),
  previewBlend: url => ipcRenderer.invoke('preview:blend', url),
  revealWorkspace: project => ipcRenderer.invoke('workspace:reveal', project),
  filePath: file => webUtils.getPathForFile(file),
  reveal: url => ipcRenderer.invoke('asset:reveal', url),
  web: url => ipcRenderer.invoke('action:web', url),
  export: (name, content) => ipcRenderer.invoke('action:export', name, content),
  window: command => ipcRenderer.send('window:command', command),
  onMaximized: listener => ipcRenderer.on('window:maximized', (_event, value) => listener(value)),
  onClose: listener => ipcRenderer.on('window:flush', () => listener())
});
