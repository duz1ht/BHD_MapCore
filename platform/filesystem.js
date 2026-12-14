// Platform boundary: browser file handles are opaque to the editor.
// Electron uses native resources, missions and project companions.
globalThis.BHDPlatform = (() => {
  const runtime = window.mapcoreDesktop?.runtime === 'electron' ? 'electron'
    : window.location.protocol === 'file:' ? 'browser-file' : 'browser-web';
  const nativeResources = runtime === 'electron' && typeof window.mapcoreDesktop.listResources === 'function';
  const nativeMissions = runtime === 'electron' && typeof window.mapcoreDesktop.openMission === 'function';
  const nativeCompanions = nativeMissions && typeof window.mapcoreDesktop.writeProject === 'function';
  const usesFolderResources = nativeResources || window.location.protocol === 'file:';
  const nativeHandle = (kind, path, name) => Object.freeze({ kind, path, name, nativeResource: true });
  const automaticRoot = nativeResources ? nativeHandle('directory', '', 'BHD MapCore') : null;
  const resourcePath = (root, parts) => [root.path, ...parts].filter(Boolean).join('/');

  async function directoryAt(root, parts) {
    if (root?.nativeResource) return nativeHandle('directory', resourcePath(root, parts), parts.at(-1) || root.name);
    let directory = root;
    for (const part of parts) directory = await directory.getDirectoryHandle(part);
    return directory;
  }

  async function readFile(handle) {
    if (handle.nativeMission) {
      const result = await window.mapcoreDesktop.readMission(handle.id);
      return new File([result.bytes], handle.name, { lastModified: result.lastModified });
    }
    if (!handle.nativeResource) return handle.getFile();
    const url = '/' + handle.path.split('/').map(encodeURIComponent).join('/');
    const response = await window.fetch(url);
    if (!response.ok) throw Error('Resource not found: ' + handle.path + ' (HTTP ' + response.status + ')');
    const blob = await response.blob();
    return new File([blob], handle.name, { type: blob.type });
  }

  async function* entries(directory) {
    if (!directory.nativeResource) { yield* directory.entries(); return; }
    const list = await window.mapcoreDesktop.listResources(directory.path);
    for (const entry of list) yield [entry.name, nativeHandle(entry.kind, resourcePath(directory, [entry.name]), entry.name)];
  }

  async function readRelativeFile(root, path) {
    const parts = String(path || '').split('/').filter(Boolean);
    if (root.nativeResource) return readFile(nativeHandle('file', resourcePath(root, parts), parts.at(-1)));
    const directory = await directoryAt(root, parts.slice(0, -1));
    return readFile(await directory.getFileHandle(parts[parts.length - 1]));
  }

  const toBytes = data => typeof data === 'string' ? new TextEncoder().encode(data)
    : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);

  async function writeFile(handle, data) {
    if (handle.nativeMission) return window.mapcoreDesktop.writeMission(handle.id, toBytes(data));
    const writable = await handle.createWritable();
    try {
      await writable.write(data);
      await writable.close();
    } catch (error) {
      try { await writable.abort(); } catch (_) {}
      throw error;
    }
  }

  function browserOptions(options) {
    if (!options?.startIn?.nativeMission) return options;
    const { startIn, ...rest } = options;
    return rest;
  }

  async function openMission(options) {
    if (!nativeMissions) return window.showOpenFilePicker(options);
    const handle = await window.mapcoreDesktop.openMission();
    if (!handle) throw new DOMException('Open canceled', 'AbortError');
    return [handle];
  }

  async function saveMission(format, options) {
    if (!nativeMissions) return window.showSaveFilePicker(options);
    const handle = await window.mapcoreDesktop.saveMission(format, options.suggestedName, options.startIn?.id);
    if (!handle) throw new DOMException('Save canceled', 'AbortError');
    return handle;
  }

  function download(name, data, type) {
    const blob = new Blob([data], { type });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return Object.freeze({
    runtime,
    usesFolderResources,
    automaticRoot,
    nativeCompanions,
    get appVersion(){return nativeMissions?window.mapcoreDesktop.appVersion():Promise.resolve(null);},
    listRecentMissions:()=>nativeMissions?window.mapcoreDesktop.listRecentMissions():Promise.resolve([]),
    openRecentMission:id=>window.mapcoreDesktop.openRecentMission(id),
    recordOpenedMission:handle=>handle?.nativeMission?window.mapcoreDesktop.recordOpenedMission(handle.id):Promise.resolve(),
    findCompanion: (mission, type) => mission?.nativeMission && nativeCompanions ? window.mapcoreDesktop.findCompanion(mission.id, type) : null,
    findReference: mission => mission?.nativeMission && nativeCompanions ? window.mapcoreDesktop.findReference(mission.id) : null,
    openAsset: (type, mission) => window.mapcoreDesktop.openAsset(type, mission?.nativeMission ? mission.id : null),
    async readDependency(handle, relative) {
      const result = await window.mapcoreDesktop.readDependency(handle.id, relative);
      return new File([result.bytes], result.name);
    },
    referenceLocation: (mission, glb) => glb?.nativeMission ? window.mapcoreDesktop.referenceLocation(mission.id, glb.id) : null,
    writeProject: (mission, data, til, sidecar, removeReference) => window.mapcoreDesktop.writeProject(mission.id, toBytes(data), til == null ? null : toBytes(til), sidecar == null ? null : toBytes(sidecar), removeReference),
    get canOpenMission() { return nativeMissions || typeof window.showOpenFilePicker === 'function'; },
    get canSaveMission() { return nativeMissions || typeof window.showSaveFilePicker === 'function'; },
    openMission,
    saveMission,
    get canPickDirectory() { return typeof window.showDirectoryPicker === 'function'; },
    get canOpenFile() { return typeof window.showOpenFilePicker === 'function'; },
    get canSaveFile() { return typeof window.showSaveFilePicker === 'function'; },
    pickDirectory: options => window.showDirectoryPicker(options),
    openFiles: options => window.showOpenFilePicker(browserOptions(options)),
    saveFile: options => window.showSaveFilePicker(browserOptions(options)),
    directoryAt,
    entries,
    readRelativeFile,
    readFile,
    writeFile,
    fetchResource: (url, options) => window.fetch(url, options),
    fileSource: file => file.path || file.webkitRelativePath || file.name,
    download
  });
})();
