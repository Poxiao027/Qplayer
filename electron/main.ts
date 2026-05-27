﻿import { app, BrowserWindow, ipcMain, dialog, Menu, shell } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { spawn, execSync } from 'child_process';
import * as koffi from 'koffi';
import * as http from 'http';
import * as https from 'https';
import * as zlib from 'zlib';
import * as tls from 'tls';
import * as net from 'net';
import * as os from 'os';
import * as crypto from 'crypto';
import { URL } from 'url';
import { createSignalingServer as createSigServer, SimpleWS, QRoom } from './signaling';
import { getMpvInstallPath } from './mpvDownloader';

let mainWindow: BrowserWindow | null = null;
let nativeChildHwnd: bigint = 0n;
const user32 = koffi.load('user32.dll');
const CW = user32.func('int64 CreateWindowExW(uint32, str16, str16, uint32, int32, int32, int32, int32, int64, int64, int64, int64)');
const SWP = user32.func('bool SetWindowPos(int64, int64, int32, int32, int32, int32, uint32)');
const DW = user32.func('bool DestroyWindow(int64)');
const WS_CHILD = 0x40000000, WS_VISIBLE = 0x10000000, SWP_NOZORDER = 0x0004;
let cdnProxyPort: number = 0;
let localProxyUrl: string | null = null;
let signalPort: number = 0;
let signalServer: ReturnType<typeof http.createServer> | null = null;
const isDev = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';

function findLocalProxy(): Promise<string | null> {
  const proxyPorts = [7890, 10809, 1080];
  const tryPort = (port: number): Promise<string | null> => {
    return new Promise((resolve) => {
      const sock = new net.Socket();
      sock.setTimeout(500);
      sock.on('connect', () => {
        sock.destroy();
        console.log(`[proxy] found local proxy at 127.0.0.1:${port}`);
        resolve(`http://127.0.0.1:${port}`);
      });
      sock.on('error', () => resolve(null));
      sock.on('timeout', () => { sock.destroy(); resolve(null); });
      sock.connect(port, '127.0.0.1');
    });
  };
  const checkAll = async (): Promise<string | null> => {
    for (const port of proxyPorts) {
      const result = await tryPort(port);
      if (result) return result;
    }
    return null;
  };
  return checkAll();
}

function ensureNativeChild(): bigint {
  if (nativeChildHwnd !== 0n) return nativeChildHwnd;
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('mainWindow not available');

  const mainHwndBuf = mainWindow.getNativeWindowHandle();
  let parentHwnd: bigint = 0n;
  if (mainHwndBuf) {
    if (mainHwndBuf.length >= 8) parentHwnd = mainHwndBuf.readBigUInt64LE(0);
    else parentHwnd = BigInt(mainHwndBuf.readUInt32LE(0));
  }
  if (parentHwnd === 0n) throw new Error('Failed to get main window HWND');

  const hwnd = CW(0, 'STATIC', '', WS_CHILD | WS_VISIBLE, 0, 0, 640, 360, Number(parentHwnd), 0, 0, 0);
  if (hwnd === 0) throw new Error('CreateWindowExW failed');
  nativeChildHwnd = BigInt(hwnd);
  return nativeChildHwnd;
}

function destroyNativeChild() {
  if (nativeChildHwnd === 0n) return;
  DW(Number(nativeChildHwnd));
  nativeChildHwnd = 0n;
}

app.setPath('userData', path.join(__dirname, '..', '..', '.qplayer-data'));

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 850,
    minWidth: 900,
    minHeight: 600,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0a0a0f',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: false,
    },
    icon: path.join(__dirname, '../../assets/icon.png'),
    show: false,
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
    if (isDev) {
      mainWindow?.webContents.openDevTools({ mode: 'detach' });
    }
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:9000');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mpvManager.destroy();
    destroyNativeChild();
    mainWindow = null;
  });

  mainWindow.on('minimize', () => {});
  mainWindow.on('restore', () => {});

  mainWindow.on('move', () => {
    mainWindow?.webContents.send('mpv:updateOverlay');
  });
  mainWindow.on('resize', () => {
    mainWindow?.webContents.send('mpv:updateOverlay');
  });
  mainWindow.on('maximize', () => {
    setTimeout(() => mainWindow?.webContents.send('mpv:updateOverlay'), 100);
  });
  mainWindow.on('unmaximize', () => {
    setTimeout(() => mainWindow?.webContents.send('mpv:updateOverlay'), 100);
  });

  mainWindow.webContents.on('context-menu', (_event, params) => {
    if (params.isEditable || params.selectionText) {
      const template: Electron.MenuItemConstructorOptions[] = [];
      if (params.isEditable) {
        template.push({ role: 'undo', label: '撤销' });
        template.push({ type: 'separator' });
        template.push({ role: 'cut', label: '剪切' });
        template.push({ role: 'copy', label: '复制' });
        template.push({ role: 'paste', label: '粘贴' });
        template.push({ role: 'delete', label: '删除' });
        template.push({ type: 'separator' });
        template.push({ role: 'selectAll', label: '全选' });
      } else if (params.selectionText) {
        template.push({ role: 'copy', label: '复制' });
      }
      const menu = Menu.buildFromTemplate(template);
      menu.popup({ window: mainWindow! });
    }
  });
}

function setupIPC() {
  ipcMain.handle('dialog:openFile', async (_event, options) => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '媒体文件',
          extensions: [
            'mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg',
            '3gp', '3g2', 'ogv', 'ts', 'm2ts', 'mts', 'vob', 'rm', 'rmvb', 'asf',
            'divx', 'f4v', 'mxf',
          ],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
      ...options,
    });
    return result.canceled ? null : result.filePaths;
  });

  ipcMain.handle('dialog:openSubtitle', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '字幕文件', extensions: ['srt', 'ass', 'ssa', 'vtt', 'sub', 'lrc'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    return result.canceled ? null : result.filePaths;
  });

  ipcMain.handle('dialog:openImage', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [
        { name: '图片文件', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    return result.canceled ? null : result.filePaths;
  });

  ipcMain.handle('dialog:openLyric', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '姝岃瘝鏂囦欢', extensions: ['lrc'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    return result.canceled ? null : result.filePaths;
  });

  ipcMain.handle('dialog:openFolder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const folderPath = result.filePaths[0];
    const videoExts = new Set([
      'mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg',
      '3gp', '3g2', 'ogv', 'ts', 'm2ts', 'mts', 'vob', 'rm', 'rmvb', 'asf',
      'divx', 'f4v', 'mxf',
    ]);
    const videoFiles: { name: string; path: string; size: number; ext: string }[] = [];
    function scanDir(dir: string) {
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            scanDir(path.join(dir, entry.name));
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).toLowerCase().replace('.', '');
            if (videoExts.has(ext)) {
              const fullPath = path.join(dir, entry.name);
              try {
                const stats = fs.statSync(fullPath);
                videoFiles.push({ name: entry.name, path: fullPath, size: stats.size, ext });
              } catch {}
            }
          }
        }
      } catch {}
    }
    scanDir(folderPath);
    return { folderPath, files: videoFiles };
  });

  ipcMain.handle('file:readText', async (_event, filePath: string) => {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      return content;
    } catch {
      return null;
    }
  });

  ipcMain.handle('file:readBinary', async (_event, filePath: string) => {
    try {
      const buf = fs.readFileSync(filePath);
      const arr = new Uint8Array(buf.length);
      arr.set(buf);
      return arr.buffer;
    } catch {
      return null;
    }
  });

  ipcMain.handle('file:readBinaryChunk', async (_event, filePath: string, offset: number, length: number) => {
    try {
      const fd = fs.openSync(filePath, 'r');
      const buf = Buffer.alloc(length);
      fs.readSync(fd, buf, 0, length, offset);
      fs.closeSync(fd);
      const arr = new Uint8Array(buf.length);
      arr.set(buf);
      return arr.buffer;
    } catch {
      return null;
    }
  });

  ipcMain.handle('file:writeText', async (_event, filePath: string, content: string) => {
    try {
      fs.writeFileSync(filePath, content, 'utf-8');
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('dialog:openPlaylist', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入播放列表',
      defaultPath: app.getPath('documents'),
      properties: ['openFile'],
      filters: [
        { name: '播放列表文件 (*.m3u, *.m3u8, *.pls, *.xspf)', extensions: ['m3u', 'm3u8', 'pls', 'xspf'] },
        { name: 'All Files (*.*)', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('dialog:savePlaylist', async (_event, defaultName?: string) => {
    if (!mainWindow) return null;
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: (defaultName || '播放列表') + '.m3u8',
      filters: [
        { name: 'M3U8 播放列表', extensions: ['m3u8'] },
      ],
    });
    return result.canceled ? null : result.filePath;
  });

  ipcMain.handle('playlist:export', async (_event, name: string, content: string) => {
    if (!mainWindow) return null;
    const fileName = name.endsWith('.m3u8') ? name : name + '.m3u8';
    const desktop = app.getPath('desktop');
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出播放列表',
      defaultPath: path.join(desktop, fileName),
      filters: [
        { name: 'M3U8 播放列表', extensions: ['m3u8'] },
      ],
    });
    if (result.canceled || !result.filePath) return null;
    try {
      fs.writeFileSync(result.filePath, content, 'utf-8');
      return result.filePath;
    } catch (err: any) {
      console.error('[playlist:export] write error:', err.message);
      return null;
    }
  });

  const playlistDir = path.join(app.getPath('userData'), 'playlists');

  function ensurePlaylistDir() {
    if (!fs.existsSync(playlistDir)) {
      fs.mkdirSync(playlistDir, { recursive: true });
    }
  }

  ipcMain.handle('playlist:saveAll', (_event, data: string) => {
    try {
      ensurePlaylistDir();
      const parsed: { id: string; name: string; items: { path: string }[] }[] = JSON.parse(data);
      const existing = new Set(fs.readdirSync(playlistDir));
      for (const pl of parsed) {
        const fileName = pl.name.endsWith('.m3u8') ? pl.name : pl.name + '.m3u8';
        const lines = ['#EXTM3U'];
        for (const item of pl.items) {
          const entryName = item.path.split(/[/\\]/).pop() || '';
          lines.push('#EXTINF:-1,' + entryName);
          lines.push(item.path);
        }
        fs.writeFileSync(path.join(playlistDir, fileName), lines.join('\r\n'), 'utf-8');
        existing.delete(fileName);
      }
      for (const stale of existing) {
        if (stale.endsWith('.m3u8')) {
          try { fs.unlinkSync(path.join(playlistDir, stale)); } catch {}
        }
      }
      console.log('[playlist:saveAll] saved', parsed.length, 'playlists to', playlistDir);
      return true;
    } catch (err: any) {
      console.error('[playlist:saveAll] error:', err.message);
      return false;
    }
  });

  ipcMain.handle('playlist:loadAll', () => {
    try {
      ensurePlaylistDir();
      const files = fs.readdirSync(playlistDir).filter(f => f.endsWith('.m3u8'));
      const result: { name: string; items: { path: string }[] }[] = [];
      for (const file of files) {
        try {
          const content = fs.readFileSync(path.join(playlistDir, file), 'utf-8');
          const items: { path: string }[] = [];
          for (const line of content.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            if (/^[A-Za-z]:[\\/]|^[\\/]|^file:\/\//i.test(trimmed)) {
              items.push({ path: trimmed.replace(/^file:\/\/\//, '') });
            }
          }
          result.push({ name: file, items });
        } catch {}
      }
      return result;
    } catch { return []; }
  });

  ipcMain.handle('file:getInfo', async (_event, filePath: string) => {
    try {
      const stats = fs.statSync(filePath);
      return {
        name: path.basename(filePath),
        path: filePath,
        size: stats.size,
        ext: path.extname(filePath).toLowerCase(),
      };
    } catch {
      return null;
    }
  });

  ipcMain.handle('file:findCover', async (_event, mediaPath: string) => {
    try {
      let dir = mediaPath.replace(/^file:\/\/\//, '');
      dir = path.dirname(dir);
      const coverNames = ['cover.jpg', 'cover.jpeg', 'cover.png', 'folder.jpg', 'folder.jpeg', 'folder.png', 'album.jpg', 'album.png', 'front.jpg', 'front.png'];
      for (const name of coverNames) {
        const fullPath = path.join(dir, name);
        if (fs.existsSync(fullPath)) return `file:///${fullPath.replace(/\\/g, '/')}`;
      }
      return null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('fetch:json', async (_event, url: string, options?: { headers?: Record<string, string>; method?: string; body?: string; raw?: boolean }) => {
    return new Promise((resolve) => {
      const doFetch = (u: string, redirects = 0): void => {
        try {
          const parsed = new URL(u);
          const isHttps = parsed.protocol === 'https:';
          const mod = isHttps ? https : http;
          const reqOptions: https.RequestOptions = {
            hostname: parsed.hostname,
            port: parsed.port || undefined,
            path: parsed.pathname + parsed.search,
            method: options?.method || 'GET',
            headers: options?.headers || {},
            rejectUnauthorized: false,
          };

          const sendReq = () => {
            const req = mod.request(reqOptions, (res) => {
              if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && redirects < 5) {
                const loc = res.headers.location;
                if (loc) {
                  const next = new URL(loc, u).toString();
                  console.log(`[fetch] redirect -> ${next}`);
                  return doFetch(next, redirects + 1);
                }
              }
              const chunks: Buffer[] = [];
              res.on('data', (chunk: Buffer) => chunks.push(chunk));
              res.on('end', () => {
                try {
                  let raw = Buffer.concat(chunks);
                  const enc = (res.headers['content-encoding'] || '').toLowerCase();
                  if (enc === 'gzip') raw = zlib.gunzipSync(raw);
                  else if (enc === 'deflate') raw = zlib.inflateSync(raw);
                  else if (enc === 'br') raw = zlib.brotliDecompressSync(raw);
                  const text = raw.toString('utf-8');
                  if (res.statusCode && res.statusCode >= 400) {
                    console.log(`[fetch] HTTP ${res.statusCode} for ${u} body=${text.slice(0, 100)}`);
                    resolve(null);
                    return;
                  }
                  console.log(`[fetch] OK ${u} (${text.length} bytes)`);
                  if (options?.raw) { resolve(text); return; }
                  try { resolve(JSON.parse(text)); } catch { resolve(text); }
                } catch (e: any) {
                  console.log(`[fetch] DECODE-ERR ${u}: ${e.message}`);
                  resolve(null);
                }
              });
            });
            req.on('error', (err: Error) => {
              console.log(`[fetch] ERR ${u}: ${err.message}`);
              resolve(null);
            });
            req.setTimeout(12000, () => { req.destroy(); console.log(`[fetch] TIMEOUT ${u}`); resolve(null); });
            if (options?.body) req.write(options.body);
            req.end();
          };

          if (localProxyUrl) {
            try {
              const proxyParsed = new URL(localProxyUrl);
              if (isHttps) {
                const connectReq = http.request({
                  hostname: proxyParsed.hostname,
                  port: parseInt(proxyParsed.port) || 8080,
                  method: 'CONNECT',
                  path: `${parsed.hostname}:${parsed.port || 443}`,
                  headers: { Host: `${parsed.hostname}:${parsed.port || 443}` },
                });
                connectReq.on('connect', (_res, socket) => {
                  (reqOptions as any).socket = socket;
                  reqOptions.agent = false as any;
                  sendReq();
                });
                connectReq.on('error', () => sendReq());
                connectReq.setTimeout(5000, () => { connectReq.destroy(); sendReq(); });
                connectReq.end();
                return;
              } else {
                reqOptions.hostname = proxyParsed.hostname;
                reqOptions.port = parseInt(proxyParsed.port) || 8080;
                reqOptions.path = u;
                const headers = (reqOptions.headers as Record<string, string>) || {};
                headers.Host = parsed.hostname;
                reqOptions.headers = headers;
              }
            } catch { /* fall through to direct */ }
          }
          sendReq();
        } catch (err: any) {
          console.log(`[fetch] PARSE-ERR ${url}: ${err.message}`);
          resolve(null);
        }
      };
      doFetch(url);
    });
  });

  ipcMain.handle('fetch:base64', async (_event, url: string, headers?: Record<string, string>) => {
    const doFetch = (u: string, redirects = 0): Promise<string | null> => new Promise((resolve) => {
      try {
        const parsed = new URL(u);
        const isHttps = parsed.protocol === 'https:';
        const mod = isHttps ? https : http;
        const reqOptions: https.RequestOptions = {
          hostname: parsed.hostname,
          port: parsed.port || undefined,
          path: parsed.pathname + parsed.search,
          method: 'GET',
          headers: { ...(headers || {}), 'User-Agent': headers?.['User-Agent'] || 'Mozilla/5.0' },
          rejectUnauthorized: false,
        };

        const sendReq = () => {
          const req = mod.request(reqOptions, (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && redirects < 5) {
              const loc = res.headers.location;
              if (loc) {
                const follow = new URL(loc, u).toString();
                console.log(`[fetch:base64] redirect -> ${follow}`);
                resolve(doFetch(follow, redirects + 1));
                return;
              }
            }
            if (res.statusCode && res.statusCode >= 400) {
              console.log(`[fetch:base64] HTTP ${res.statusCode} for ${u}`);
              resolve(null);
              return;
            }
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => {
              const raw = Buffer.concat(chunks);
              const mime = res.headers['content-type'] || 'image/jpeg';
              const b64 = raw.toString('base64');
              const result = `data:${mime};base64,${b64}`;
              console.log(`[fetch:base64] OK ${u} (${raw.length} bytes -> data:${mime})`);
              resolve(result);
            });
          });
          req.on('error', (err: Error) => {
            console.log(`[fetch:base64] ERR ${u}: ${err.message}`);
            resolve(null);
          });
          req.setTimeout(12000, function(this: any) { this.destroy(); console.log(`[fetch:base64] TIMEOUT ${u}`); resolve(null); });
          req.end();
        };

        if (localProxyUrl) {
          try {
            const proxyParsed = new URL(localProxyUrl);
            if (isHttps) {
              const connectReq = http.request({
                hostname: proxyParsed.hostname,
                port: parseInt(proxyParsed.port) || 8080,
                method: 'CONNECT',
                path: `${parsed.hostname}:${parsed.port || 443}`,
                headers: { Host: `${parsed.hostname}:${parsed.port || 443}` },
              });
              connectReq.on('connect', (_res, socket) => {
                (reqOptions as any).socket = socket;
                reqOptions.agent = false as any;
                sendReq();
              });
              connectReq.on('error', () => sendReq());
              connectReq.setTimeout(5000, () => { connectReq.destroy(); sendReq(); });
              connectReq.end();
              return;
            } else {
              reqOptions.hostname = proxyParsed.hostname;
              reqOptions.port = parseInt(proxyParsed.port) || 8080;
              reqOptions.path = u;
              const h = (reqOptions.headers as Record<string, string>) || {};
              h.Host = parsed.hostname;
              reqOptions.headers = h;
            }
          } catch { /* fall through to direct */ }
        }
        sendReq();
      } catch (err: any) {
        console.log(`[fetch:base64] EXCEPTION ${u}: ${err.message}`);
        resolve(null);
      }
    });
    return doFetch(url);
  });

  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('window:maximize', () => {
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow?.maximize();
    }
  });

  ipcMain.handle('window:close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('window:isMaximized', () => {
    return mainWindow?.isMaximized() ?? false;
  });

  ipcMain.handle('window:setFullscreen', (_event, fullscreen: boolean) => {
    mainWindow?.setFullScreen(fullscreen);
  });

  ipcMain.handle('window:isFullscreen', () => {
    return mainWindow?.isFullScreen() ?? false;
  });

  ipcMain.handle('shell:openExternal', (_event, url: string) => {
    shell.openExternal(url);
  });

  ipcMain.handle('extract:url', async (_event, pageUrl: string, quality?: string) => {
    return new Promise<{ success: boolean; videoUrl?: string; audioUrl?: string; title?: string; error?: string }>((resolve) => {
      function findYtDlp(): { cmd: string; args: string[] } {
        const bundledPath = path.join(process.resourcesPath || '', 'tools', 'yt-dlp.exe');
        if (fs.existsSync(bundledPath)) {
          console.log('[yt-dlp] using bundled:', bundledPath);
          return { cmd: bundledPath, args: [] };
        }

        const devPath = path.join(__dirname, '..', '..', 'tools', 'yt-dlp.exe');
        if (fs.existsSync(devPath)) {
          console.log('[yt-dlp] using dev:', devPath);
          return { cmd: devPath, args: [] };
        }

        const exeCandidates: string[] = [];

        const searchForExe = (baseDir: string) => {
          if (fs.existsSync(baseDir)) {
            try {
              fs.readdirSync(baseDir).forEach((d) => {
                const scripts = path.join(baseDir, d, 'Scripts', 'yt-dlp.exe');
                if (fs.existsSync(scripts)) exeCandidates.push(scripts);
              });
            } catch {}
          }
        };

        if (process.env.APPDATA) {
          searchForExe(path.join(process.env.APPDATA, 'Python'));
        }
        if (process.env.LOCALAPPDATA) {
          searchForExe(path.join(process.env.LOCALAPPDATA, 'Programs', 'Python'));
          const pyLocalBin = path.join(process.env.LOCALAPPDATA, 'Python', 'bin', 'yt-dlp.exe');
          if (fs.existsSync(pyLocalBin)) exeCandidates.push(pyLocalBin);
        }
        if (process.env.USERPROFILE) {
          const scoopShims = path.join(process.env.USERPROFILE, 'scoop', 'shims', 'yt-dlp.exe');
          if (fs.existsSync(scoopShims)) exeCandidates.push(scoopShims);
          const pipxDir = path.join(process.env.USERPROFILE, '.local', 'bin', 'yt-dlp.exe');
          if (fs.existsSync(pipxDir)) exeCandidates.push(pipxDir);
        }

        if (exeCandidates.length > 0) {
          console.log('[yt-dlp] found exe:', exeCandidates[0]);
          return { cmd: exeCandidates[0], args: [] };
        }

        const pythonCmds = ['python', 'python3', 'py'];
        for (const py of pythonCmds) {
          try {
            execSync(`"${py}" -c "import yt_dlp; print(yt_dlp.version.__version__)"`, { stdio: 'pipe', timeout: 5000 });
            console.log('[yt-dlp] using:', py, '-m yt_dlp');
            return { cmd: py, args: ['-m', 'yt_dlp'] };
          } catch {}
        }

        const pythonPaths = [
          path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'python.exe'),
          path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'python.exe'),
          path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python313', 'python.exe'),
          path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python314', 'python.exe'),
        ];
        for (const pyPath of pythonPaths) {
          if (fs.existsSync(pyPath)) {
            try {
              execSync(`"${pyPath}" -c "import yt_dlp; print(yt_dlp.version.__version__)"`, { stdio: 'pipe', timeout: 5000 });
              console.log('[yt-dlp] using:', pyPath, '-m yt_dlp');
              return { cmd: pyPath, args: ['-m', 'yt_dlp'] };
            } catch {}
          }
        }

        console.log('[yt-dlp] not found');
        return { cmd: '', args: [] };
      }

      const { cmd, args } = findYtDlp();

      if (!cmd) {
        resolve({
          success: false,
          error: 'yt-dlp 未安装。请在终端运行: pip install yt-dlp',
        });
        return;
      }

      const isBilibili = /bilibili\.com|b23\.tv/i.test(pageUrl);

      const q = (quality && ['360p','480p','720p','1080p','2K','4K'].includes(quality)) ? quality : '720p';
      const heightMap: Record<string, number> = { '360p': 360, '480p': 480, '720p': 720, '1080p': 1080, '2K': 1440, '4K': 2160 };
      const maxHeight = heightMap[q] || 720;

      const formatStr = isBilibili
        ? `bestvideo[height<=${maxHeight}]+bestaudio/bestvideo+bestaudio`
        : `bestvideo[height<=${maxHeight}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${maxHeight}][ext=mp4]/bestvideo[height<=${maxHeight}]+bestaudio/best[height<=${maxHeight}]`;

      const spawnArgs = [
        ...args,
        '-g',
        '--no-playlist',
        '--no-warnings',
        '--format', formatStr,
        '--extractor-retries', '3',
        '--retries', '3',
        '--socket-timeout', '20',
      ];

      if (!isBilibili && localProxyUrl) {
        spawnArgs.push('--proxy', localProxyUrl);
      }

      if (isBilibili) {
        spawnArgs.push(
          '--add-header', 'Referer:https://www.bilibili.com',
          '--add-header', 'User-Agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        );
      }

      spawnArgs.push(pageUrl);

      console.log('[yt-dlp] spawning:', cmd, spawnArgs.join(' '));

      const proc = spawn(cmd, spawnArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (data: Buffer) => {
        stdout += data.toString();
      });

      proc.stderr?.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      const timeout = setTimeout(() => {
        proc.kill();
        resolve({ success: false, error: 'Extraction timeout (30s), please check network' });
      }, 30000);

      proc.on('close', (code) => {
        clearTimeout(timeout);
        console.log('[yt-dlp] exit code:', code);
        console.log('[yt-dlp] stdout:', stdout.slice(0, 300));
        console.log('[yt-dlp] stderr:', stderr.slice(0, 300));

        if (code === 0 && stdout.trim()) {
          const lines = stdout.trim().split('\n').filter((l: string) => l.trim().startsWith('http'));
          const rawVideoUrl = lines[0]?.trim();
          const rawAudioUrl = lines[1]?.trim() || undefined;
          if (rawVideoUrl) {
            const videoUrl = cdnProxyPort ? `http://127.0.0.1:${cdnProxyPort}/proxy?u=${toBase64Url(rawVideoUrl)}` : rawVideoUrl;
            const audioUrl = rawAudioUrl
              ? (cdnProxyPort ? `http://127.0.0.1:${cdnProxyPort}/proxy?u=${toBase64Url(rawAudioUrl)}` : rawAudioUrl)
              : undefined;
            console.log('[yt-dlp] resolved:', { videoUrl: videoUrl.slice(0, 80), audioUrl: audioUrl?.slice(0, 80) });
            resolve({ success: true, videoUrl, audioUrl, title: audioUrl ? '(闊宠棰戝垎绂?' : undefined });
            return;
          }
        }

        const combined = (stderr + stdout).toLowerCase();
        if (combined.includes('not found') || combined.includes('enoent')) {
          resolve({ success: false, error: `yt-dlp 未找到。请运行: pip install yt-dlp\n技术详情: ${stderr.slice(0, 200)}` });
        } else if (combined.includes('video unavailable') || combined.includes('private video')) {
          resolve({ success: false, error: 'Video unavailable or set to private' });
        } else if (combined.includes('login') || combined.includes('sign in') || combined.includes('account')) {
          resolve({ success: false, error: 'B站风控拦截，需要登录凭证。可先用浏览器打开该视频，然后重试' });
        } else if (stderr.trim()) {
          resolve({ success: false, error: `提取失败: ${stderr.trim().split('\n').pop()?.slice(0, 150) || '未知错误'}` });
        } else {
          resolve({ success: false, error: `直链提取失败 (退出码: ${code})。建议用浏览器打开` });
        }
      });

      proc.on('error', (err) => {
        clearTimeout(timeout);
        resolve({ success: false, error: `运行 yt-dlp 出错: ${err.message}` });
      });
    });
  });

  ipcMain.handle('getProxyBase', () => {
    return `http://127.0.0.1:${cdnProxyPort}`;
  });

  ipcMain.handle('getSignalPort', () => {
    const ips: string[] = [];
    const interfaces = os.networkInterfaces();
    for (const [, addrs] of Object.entries(interfaces)) {
      if (!addrs) continue;
      for (const addr of addrs) {
        if (addr.family === 'IPv4' && !addr.internal) ips.push(addr.address);
      }
    }
    return { port: signalPort, ips };
  });

  ipcMain.handle('mpv:find', () => {
    return MPVManager.findMpv();
  });

  ipcMain.handle('mpv:launch', async (_event, mpvPath: string) => {
    await mpvManager.launch(mpvPath);
    return true;
  });

  ipcMain.handle('mpv:launchWid', async (_event, mpvPath: string) => {
    const hwnd = ensureNativeChild();
    const hwndStr = hwnd.toString();
    await mpvManager.launch(mpvPath, hwndStr);
    return true;
  });

  ipcMain.handle('mpv:load', (_event, filePath: string) => {
    mpvManager.loadFile(filePath);
  });

  ipcMain.handle('mpv:command', async (_event, cmd: any[]) => {
    return mpvManager.sendCommand(cmd);
  });

  ipcMain.handle('mpv:commandFire', (_event, cmd: any[]) => {
    mpvManager.sendCommandFire(cmd);
  });

  ipcMain.handle('mpv:getProperty', async (_event, name: string) => {
    return mpvManager.getProperty(name);
  });

  ipcMain.handle('mpv:setOverlayBounds', (_event, x: number, y: number, w: number, h: number, dpr: number) => {
    if (nativeChildHwnd === 0n || !mainWindow || mainWindow.isDestroyed()) return;
    if (w <= 0 || h <= 0) return;
    SWP(Number(nativeChildHwnd), 0, Math.round(x), Math.round(y), Math.round(w), Math.round(h), SWP_NOZORDER);
  });

  ipcMain.handle('mpv:destroy', () => {
    mpvManager.destroy();
    destroyNativeChild();
  });

  ipcMain.handle('mpv:isReady', () => {
    return mpvManager.isReady();
  });
}

function toBase64Url(str: string): string {
  return Buffer.from(str).toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(str: string): string {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) base64 += '=';
  return Buffer.from(base64, 'base64').toString('utf-8');
}

function createProxyServer(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '', `http://127.0.0.1:${cdnProxyPort}`);
      const targetParam = reqUrl.searchParams.get('u');

      if (!targetParam) {
        res.writeHead(400);
        res.end('missing url');
        return;
      }

      let targetUrl: string;
      try {
        targetUrl = fromBase64Url(targetParam);
      } catch {
        res.writeHead(400);
        res.end('invalid url encoding');
        return;
      }

      const parsed = new URL(targetUrl);
      const isBilibili = parsed.hostname.includes('bilivideo') || parsed.hostname.includes('bilibili.com') || parsed.hostname.includes('acgvideo.com') || parsed.hostname.includes('hdslb.com');
      const isHttps = parsed.protocol === 'https:';

      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': '*',
      };

      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      const doRequest = (transport: typeof http | typeof https, options: http.RequestOptions) => {
        const proxyReq = transport.request(options, (proxyRes) => {
          const resHeaders: Record<string, string> = {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
            'Access-Control-Allow-Headers': '*',
          };
          if (proxyRes.headers['content-type'])
            resHeaders['Content-Type'] = proxyRes.headers['content-type'];
          if (proxyRes.headers['content-length'])
            resHeaders['Content-Length'] = proxyRes.headers['content-length'];
          if (proxyRes.headers['content-range'])
            resHeaders['Content-Range'] = proxyRes.headers['content-range'];
          if (proxyRes.headers['accept-ranges'])
            resHeaders['Accept-Ranges'] = proxyRes.headers['accept-ranges'];

          res.writeHead(proxyRes.statusCode || 200, resHeaders);
          proxyRes.pipe(res);
        });

        proxyReq.on('error', (e) => {
          console.error('[proxy] request error:', e.message);
          if (!res.headersSent) { res.writeHead(502); res.end('proxy error'); }
        });
        proxyReq.setTimeout(60000, () => {
          proxyReq.destroy();
          if (!res.headersSent) { res.writeHead(504); res.end('proxy timeout'); }
        });
        req.on('close', () => proxyReq.destroy());
        proxyReq.end();
      };

      const directHeaders: any = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept': '*/*',
        'Accept-Encoding': 'identity',
        'Connection': 'keep-alive',
      };

      const rangeHeader = req.headers['range'];
      if (rangeHeader) {
        directHeaders['Range'] = rangeHeader;
      }
      if (isBilibili) {
        directHeaders['Referer'] = 'https://www.bilibili.com';
        directHeaders['Origin'] = 'https://www.bilibili.com';
      }

      const directOptions: http.RequestOptions = {
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: req.method,
        headers: directHeaders,
      };

      const useProxy = !isBilibili && localProxyUrl;
      if (!useProxy) {
        doRequest(isHttps ? https : http, directOptions);
        return;
      }

      const proxyParsed = new URL(localProxyUrl!);
      if (!isHttps) {
        directOptions.hostname = proxyParsed.hostname;
        directOptions.port = proxyParsed.port || '80';
        directOptions.path = targetUrl;
        doRequest(http, directOptions);
        return;
      }

      const connectReq = http.request({
        hostname: proxyParsed.hostname,
        port: parseInt(proxyParsed.port || '80'),
        method: 'CONNECT',
        path: `${parsed.hostname}:${parsed.port || '443'}`,
        headers: { host: `${parsed.hostname}:${parsed.port || '443'}` },
      });

      connectReq.on('connect', (_connectRes, socket) => {
        const tlsSocket = tls.connect({
          socket,
          servername: parsed.hostname,
          rejectUnauthorized: false,
        }, () => {
          tlsSocket.write(
            `${req.method} ${parsed.pathname + parsed.search} HTTP/1.1\r\n` +
            `Host: ${parsed.hostname}\r\n` +
            `User-Agent: ${directHeaders['User-Agent']}\r\n` +
            `Accept: */*\r\n` +
            `Accept-Encoding: identity\r\n` +
            `Connection: keep-alive\r\n` +
            (rangeHeader ? `Range: ${rangeHeader}\r\n` : '') +
            '\r\n'
          );
        });

        const chunks: Buffer[] = [];
         let headerParsed = false;

         tlsSocket.on('data', (data: Buffer) => {
           if (headerParsed) {
             res.write(data);
             return;
           }
           chunks.push(data);
           const all = Buffer.concat(chunks);
           const idx = all.indexOf('\r\n\r\n');
           if (idx < 0) return;

           headerParsed = true;
           const headerEnd = idx + 4;
           const headStr = all.toString('utf-8', 0, headerEnd);
           const statusLine = headStr.split('\r\n')[0];
           const statusMatch = statusLine?.match(/HTTP\/[\d.]+\s+(\d+)/);
           const statusCode = statusMatch ? parseInt(statusMatch[1]) : 200;

           const hdrs: Record<string, string> = {
             'Access-Control-Allow-Origin': '*',
             'Access-Control-Allow-Methods': 'GET, OPTIONS',
             'Access-Control-Allow-Headers': '*',
           };
           const hdrLines = headStr.split('\r\n').slice(1);
           for (const line of hdrLines) {
             const colon = line.indexOf(':');
             if (colon > 0) {
               const key = line.slice(0, colon).trim().toLowerCase();
               if (['content-type', 'content-length', 'content-range', 'accept-ranges'].includes(key)) {
                 hdrs[key] = line.slice(colon + 1).trim();
               }
             }
           }

           res.writeHead(statusCode, hdrs);
           if (all.length > headerEnd) {
             res.write(all.slice(headerEnd));
           }
         });

        tlsSocket.on('end', () => { if (!res.writableEnded) res.end(); });
        tlsSocket.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end('tls error'); } });
      });
      connectReq.on('error', () => { if (!res.headersSent) { res.writeHead(502); res.end('connect error'); } });
      connectReq.setTimeout(10000, () => { connectReq.destroy(); if (!res.headersSent) { res.writeHead(504); res.end('proxy connect timeout'); } });
      connectReq.end();
    });

    server.on('error', reject);

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (typeof addr === 'object' && addr) {
        cdnProxyPort = addr.port;
        resolve(addr.port);
      } else {
        reject(new Error('Failed to get proxy port'));
      }
    });
  });
}

async function createSignalingServer(): Promise<number> {
  const { server, port } = await createSigServer();
  signalServer = server;
  signalPort = port;
  console.log(`[QPlayer] Signaling server started on port ${port}`);
  return port;
}

class MPVManager {
  private proc: ReturnType<typeof spawn> | null = null;
  private socket: net.Socket | null = null;
  private pipePath: string = '';
  private reqId = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private buf = '';
  private geometry = { x: 0, y: 0, w: 640, h: 360 };
  private useWid = false;
  private observers = new Map<string, Set<(val: any) => void>>();
  private ready = false;
  private onEvent: ((evt: string, data: any) => void) | null = null;

  static findMpv(): string | null {
    const candidates = [
      path.join(process.resourcesPath || '', 'mpv', 'mpv.exe'),
      path.join(app.getAppPath(), 'mpv', 'mpv.exe'),
      path.join(app.getAppPath(), '..', '..', 'mpv', 'mpv.exe'),
      getMpvInstallPath(),
      'mpv.exe',
      'C:\\mpv\\mpv.exe',
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'mpv', 'mpv.exe'),
    ];
    for (const c of candidates) {
      try { if (fs.existsSync(c)) return c; } catch {}
    }
    return null;
  }

  async launch(mpvPath: string, wid?: string): Promise<void> {
    this.destroy();
    const pipeName = `qplayer-mpv-${Date.now()}`;
    this.pipePath = `\\\\.\\pipe\\${pipeName}`;

    const args = [
      `--input-ipc-server=${this.pipePath}`,
      '--idle=yes',
      '--keep-open=yes',
      '--no-terminal',
      '--no-border',
      '--no-taskbar-progress',
      '--osc=no',
      '--osd-level=0',
      '--hwdec=auto-safe',
      '--vo=gpu-next',
      '--gpu-context=win',
      '--sub-auto=fuzzy',
      '--sub-file-paths=subs',
      '--audio-file-auto=fuzzy',
      '--ytdl=no',
      '--cache=yes',
      '--cache-secs=30',
      '--demuxer-max-bytes=200M',
      '--demuxer-max-back-bytes=100M',
    ];

    if (wid) {
      args.push(`--wid=${wid}`);
      this.useWid = true;
    } else {
      args.push('--ontop');
      args.push(`--geometry=${this.geometry.w}x${this.geometry.h}+${this.geometry.x}+${this.geometry.y}`);
      this.useWid = false;
    }

    this.proc = spawn(mpvPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    this.proc.stdout?.on('data', () => {});
    this.proc.stderr?.on('data', () => {});
    this.proc.on('exit', (code) => {
      if (code !== 0 && code !== null) console.error(`[MPV] exited with code ${code}`);
      this.ready = false;
    });

    await new Promise<void>((resolve, reject) => {
      let attempts = 0;
      const tryConnect = () => {
        attempts++;
        const sock = net.createConnection(this.pipePath, () => {
          this.socket = sock;
          this.ready = true;
          this.setupObservers();
          resolve();
        });
        sock.on('error', () => {
          if (attempts < 50) setTimeout(tryConnect, 100);
          else reject(new Error('mpv IPC connect timeout'));
        });
      };
      setTimeout(tryConnect, 300);
    });
  }

  private setupObservers() {
    if (!this.socket) return;
    this.socket.on('data', (data: Buffer) => {
      this.buf += data.toString('utf-8');
      const lines = this.buf.split('\n');
      this.buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.request_id !== undefined && this.pending.has(msg.request_id)) {
            const { resolve, reject } = this.pending.get(msg.request_id)!;
            this.pending.delete(msg.request_id);
            if (msg.error && msg.error !== 'success') reject(new Error(msg.error));
            else resolve(msg.data);
          } else if (msg.event) {
            this.onEvent?.(msg.event, msg);
            if (msg.event === 'property-change' && msg.name) {
              const obs = this.observers.get(msg.name);
              if (obs) for (const cb of obs) cb(msg.data);
            }
            if (msg.event === 'end-file') {
              this.onEvent?.('end-file', msg);
            }
          }
        } catch {}
      }
    });

    this.observe('time-pos', () => {});
    this.observe('duration', () => {});
    this.observe('pause', () => {});
    this.observe('speed', () => {});
  }

  async sendCommand(cmd: any[]): Promise<any> {
    if (!this.socket || !this.ready) return;
    const id = ++this.reqId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket!.write(JSON.stringify({ command: cmd, request_id: id }) + '\n');
    });
  }

  sendCommandFire(cmd: any[]): void {
    if (!this.socket || !this.ready) return;
    this.socket.write(JSON.stringify({ command: cmd }) + '\n');
  }

  async getProperty(name: string): Promise<any> {
    return this.sendCommand(['get_property', name]);
  }

  observe(name: string, cb: (val: any) => void) {
    if (!this.observers.has(name)) {
      this.observers.set(name, new Set());
      this.sendCommandFire(['observe_property', this.reqId + 1000, name]);
    }
    this.observers.get(name)!.add(cb);
  }

  setOnEvent(cb: (evt: string, data: any) => void) { this.onEvent = cb; }

  loadFile(filePath: string) {
    this.sendCommandFire(['loadfile', filePath, 'replace']);
  }

  destroy() {
    if (this.proc) {
      try { this.sendCommandFire(['quit']); } catch {}
      setTimeout(() => { try { this.proc?.kill(); } catch {} }, 500);
      this.proc = null;
    }
    this.socket?.destroy();
    this.socket = null;
    this.ready = false;
    this.pending.clear();
    this.observers.clear();
    this.buf = '';
  }

  isReady() { return this.ready; }
}

const mpvManager = new MPVManager();

function setupMenu() {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        {
          label: '打开文件...',
          click: () => {
            mainWindow?.webContents.send('menu:openFile');
          },
        },
        {
          label: 'Open Folder...',
          click: () => {
            mainWindow?.webContents.send('menu:openFolder');
          },
        },
        {
          label: '打开 URL...',
          click: () => {
            mainWindow?.webContents.send('menu:openUrl');
          },
        },
        { type: 'separator' },
        { role: 'quit', label: 'Quit' },
      ],
    },
    {
      label: '播放',
      submenu: [
        {
          label: '播放/暂停',
          click: () => {
            mainWindow?.webContents.send('menu:togglePlay');
          },
        },
        {
          label: 'Previous',
          click: () => {
            mainWindow?.webContents.send('menu:previous');
          },
        },
        {
          label: 'Next',
          click: () => {
            mainWindow?.webContents.send('menu:next');
          },
        },
        { type: 'separator' },
        {
          label: '全屏',
          click: () => {
            mainWindow?.setFullScreen(!mainWindow?.isFullScreen());
          },
        },
      ],
    },
    {
      label: '联机',
      submenu: [
        {
          label: '创建房间',
          click: () => {
            mainWindow?.webContents.send('menu:createRoom');
          },
        },
        {
          label: '加入房间',
          click: () => {
            mainWindow?.webContents.send('menu:joinRoom');
          },
        },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 QPlayer',
          click: () => {
            dialog.showMessageBox(mainWindow!, {
              type: 'info',
              title: '关于 QPlayer',
              message: 'QPlayer v1.0.0',
              detail: '功能强大的桌面播放器\n支持多格式解码 | 字幕歌词 | 联机同步观看',
            });
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(async () => {
  localProxyUrl = await findLocalProxy();
  try {
    const port = await createProxyServer();
    console.log(`[QPlayer] Proxy server started on port ${port}`);
  } catch (err) {
    console.error('[QPlayer] Failed to start proxy server:', err);
  }
  try {
    await createSignalingServer();
  } catch (err) {
    console.error('[QPlayer] Failed to start signaling server:', err);
  }
  setupIPC();
  setupMenu();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (signalServer) { try { signalServer.close(); } catch {} }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
