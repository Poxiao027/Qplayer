import { contextBridge, ipcRenderer } from 'electron';

const electronAPI = {
  openFile: () => ipcRenderer.invoke('dialog:openFile'),
  openFolder: () => ipcRenderer.invoke('dialog:openFolder'),
  openSubtitle: () => ipcRenderer.invoke('dialog:openSubtitle'),
  openImage: () => ipcRenderer.invoke('dialog:openImage'),
  openLyric: () => ipcRenderer.invoke('dialog:openLyric'),
  openDirectory: () => ipcRenderer.invoke('dialog:openDirectory'),
  readTextFile: (filePath: string) => ipcRenderer.invoke('file:readText', filePath),
  readBinaryFile: (filePath: string) => ipcRenderer.invoke('file:readBinary', filePath),
  readBinaryChunk: (filePath: string, offset: number, length: number) => ipcRenderer.invoke('file:readBinaryChunk', filePath, offset, length),
  writeTextFile: (filePath: string, content: string) => ipcRenderer.invoke('file:writeText', filePath, content),
  getFileInfo: (filePath: string) => ipcRenderer.invoke('file:getInfo', filePath) as Promise<{ name: string; size: number; path: string }>,
  findCover: (mediaPath: string) => ipcRenderer.invoke('file:findCover', mediaPath),
  openPlaylist: () => ipcRenderer.invoke('dialog:openPlaylist'),
  savePlaylist: (defaultName?: string) => ipcRenderer.invoke('dialog:savePlaylist', defaultName),
  saveAllPlaylists: (data: string) => ipcRenderer.invoke('playlist:saveAll', data),
  loadAllPlaylists: () => ipcRenderer.invoke('playlist:loadAll'),
  exportPlaylist: (name: string, content: string) => ipcRenderer.invoke('playlist:export', name, content),
  fetchJson: (url: string, options?: { headers?: Record<string, string>; method?: string; body?: string; raw?: boolean }) =>
    ipcRenderer.invoke('fetch:json', url, options),
  fetchBase64: (url: string, headers?: Record<string, string>) =>
    ipcRenderer.invoke('fetch:base64', url, headers),
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  maximizeWindow: () => ipcRenderer.invoke('window:maximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  setFullscreen: (fullscreen: boolean) => ipcRenderer.invoke('window:setFullscreen', fullscreen),
  isFullscreen: () => ipcRenderer.invoke('window:isFullscreen'),
  openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  extractUrl: (pageUrl: string, quality?: string) => ipcRenderer.invoke('extract:url', pageUrl, quality),
  getSignalPort: () => ipcRenderer.invoke('getSignalPort') as Promise<{ port: number; ips: string[] }>,
  mpvFind: () => ipcRenderer.invoke('mpv:find'),
  mpvLaunch: (mpvPath: string) => ipcRenderer.invoke('mpv:launch', mpvPath),
  mpvLaunchWid: (mpvPath: string) => ipcRenderer.invoke('mpv:launchWid', mpvPath),
  mpvLoad: (filePath: string) => ipcRenderer.invoke('mpv:load', filePath),
  mpvCommand: (cmd: any[]) => ipcRenderer.invoke('mpv:command', cmd),
  mpvCommandFire: (cmd: any[]) => ipcRenderer.invoke('mpv:commandFire', cmd),
  mpvGetProperty: (name: string) => ipcRenderer.invoke('mpv:getProperty', name),
  mpvSetOverlayBounds: (x: number, y: number, w: number, h: number, dpr: number) => ipcRenderer.invoke('mpv:setOverlayBounds', x, y, w, h, dpr),
  mpvDestroy: () => ipcRenderer.invoke('mpv:destroy'),
  mpvIsReady: () => ipcRenderer.invoke('mpv:isReady'),
  onMpvUpdateOverlay: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('mpv:updateOverlay', handler);
    return () => { ipcRenderer.removeListener('mpv:updateOverlay', handler); };
  },
  onMenuEvent: (channel: string, callback: (...args: any[]) => void) => {
    const validChannels = [
      'menu:openFile', 'menu:openFolder', 'menu:openUrl', 'menu:togglePlay',
      'menu:previous', 'menu:next', 'menu:createRoom', 'menu:joinRoom',
    ];
    if (validChannels.includes(channel)) {
      const subscription = (_event: any, ...args: any[]) => callback(...args);
      ipcRenderer.on(channel, subscription);
      return () => {
        ipcRenderer.removeListener(channel, subscription);
      };
    }
    return () => {};
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);

export type ElectronAPI = typeof electronAPI;
