(() => {
  if (location.href !== 'https://studio.workspace/index.html' || window.top !== window) return;
  const web = window.chrome.webview;
  const requests = new Map();
  const listeners = new Map();
  let next = 0;

  function invoke(method, args = [], attachments) {
    return new Promise((resolve, reject) => {
      const id = ++next;
      requests.set(id, { resolve, reject });
      try {
        if (attachments) web.postMessageWithAdditionalObjects({ id, method, args }, attachments);
        else web.postMessage({ id, method, args });
      } catch (error) { requests.delete(id); reject(error); }
    });
  }

  web.addEventListener('message', ({ data }) => {
    if (data.event) { listeners.get(data.event)?.forEach(callback => callback(data.value)); return; }
    const request = requests.get(data.id);
    if (!request) return;
    requests.delete(data.id);
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data.value);
  });

  function on(name, callback) {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(callback);
  }

  Object.defineProperty(window, 'desktop', { value: Object.freeze({
    load: () => invoke('state:load'), save: state => invoke('state:save', [state]),
    pick: (project, scope = false) => invoke('asset:pick', [project, scope]),
    pickLinked: (project, scope = false) => invoke('asset:pick-linked', [project, scope]),
    pickFolder: project => invoke('asset:pick-folder', [project]),
    externalFiles: project => invoke('asset:external:list', [project]),
    migrateExternalFiles: (state, project, urls, remove) => invoke('asset:external:migrate', [state, project, urls, remove]),
    import: (project, files, scope = false) => invoke('asset:import', [project, files, scope]),
    importDrop: (project, files, scope = false, linked = false) => invoke('asset:drop', [project, scope, linked], files),
    reveal: url => invoke('asset:reveal', [url]),
    editFile: url => invoke('asset:edit', [url]),
    copy: (source, target, asset) => invoke('asset:copy', [source, target, asset]),
    previewBlend: url => invoke('preview:blend', [url]),
    previewImage: url => invoke('preview:image', [url]),
    revealWorkspace: id => invoke('workspace:reveal', [id]),
    revealWorkspaceRoot: () => invoke('workspace:root'),
    connectWorkspace: () => invoke('workspace:connect'),
    versions: id => invoke('workspace:versions', [id]),
    checkUpdate: () => invoke('app:check-update', []),
    saveVersion: id => invoke('workspace:version-save', [id]),
    restoreVersion: (id, version) => invoke('workspace:version-restore', [id, version]),
    packWorkspace: (id, name) => invoke('workspace:pack', [id, name]),
    unpackWorkspace: () => invoke('workspace:unpack'),
    export: (name, content) => invoke('action:export', [name, content]),
    web: url => invoke('action:web', [url]),
    window: command => web.postMessage({ method: 'window:command', args: [command] }),
    windowTheme: theme => web.postMessage({ method: 'window:theme', args: [theme] }),
    onMaximized: callback => on('maximized', callback), onClose: callback => on('flush', callback)
  }) });
})();
