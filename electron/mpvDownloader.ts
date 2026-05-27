import { app } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import * as https from 'https';
import * as http from 'http';
import { execSync, spawn } from 'child_process';

const MPV_ZIP_URL = 'https://github.com/zhongfly/mpv-winbuild/releases/download/latest/mpv-x86_64-latest.7z';
const MPV_INSTALL_DIR = path.join(app.getPath('userData'), 'mpv');
const MPV_EXE = path.join(MPV_INSTALL_DIR, 'mpv.exe');

export interface DownloadProgress {
  stage: 'idle' | 'downloading' | 'extracting' | 'done' | 'error';
  downloaded: number;
  total: number;
  percent: number;
  message: string;
  mpvPath: string | null;
}

let currentProgress: DownloadProgress = { stage: 'idle', downloaded: 0, total: 0, percent: 0, message: '', mpvPath: null };

export function getMpvInstallPath(): string {
  return MPV_EXE;
}

export function isMpvInstalled(): boolean {
  try { return fs.existsSync(MPV_EXE); } catch { return false; }
}

export function getProgress(): DownloadProgress {
  return { ...currentProgress };
}

function find7z(): string | null {
  try { execSync('7z', { stdio: 'ignore' }); return '7z'; } catch {}
  const paths = [
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    path.join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', '7-Zip', '7z.exe'),
  ];
  for (const p of paths) { try { if (fs.existsSync(p)) return p; } catch {} }
  return null;
}

function downloadFile(url: string, destPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? https : http;
    const file = fs.createWriteStream(destPath);

    const req = proto.get(url, { headers: { 'User-Agent': 'QPlayer/1.0' } }, (res) => {
      if (res.statusCode === 302 || res.statusCode === 301) {
        file.close();
        fs.unlinkSync(destPath);
        downloadFile(res.headers.location || '', destPath).then(resolve).catch(reject);
        return;
      }

      if (!res.statusCode || res.statusCode >= 400) {
        file.close();
        fs.unlinkSync(destPath);
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }

      const total = parseInt(res.headers['content-length'] || '0', 10);
      let downloaded = 0;

      currentProgress = { stage: 'downloading', downloaded: 0, total, percent: 0, message: '连接成功，开始下载...', mpvPath: null };

      res.on('data', (chunk: Buffer) => {
        downloaded += chunk.length;
        const pct = total > 0 ? Math.round((downloaded / total) * 100) : 0;
        const mb = (downloaded / 1024 / 1024).toFixed(1);
        const totalMb = total > 0 ? (total / 1024 / 1024).toFixed(1) : '?';
        currentProgress = {
          stage: 'downloading', downloaded, total, percent: pct,
          message: `下载中 ${mb}/${totalMb} MB (${pct}%)`, mpvPath: null,
        };
      });

      res.pipe(file);

      file.on('finish', () => { file.close(); resolve(); });
      file.on('error', (e) => { file.close(); try { fs.unlinkSync(destPath); } catch {} reject(e); });
      res.on('error', (e) => { file.close(); try { fs.unlinkSync(destPath); } catch {} reject(e); });
    });

    req.on('error', (e) => { file.close(); try { fs.unlinkSync(destPath); } catch {} reject(e); });

    req.setTimeout(120000, () => {
      req.destroy();
      file.close();
      try { fs.unlinkSync(destPath); } catch {}
      reject(new Error('下载超时'));
    });
  });
}

async function extract7z(archivePath: string, destDir: string): Promise<void> {
  const sevenZip = find7z();
  if (!sevenZip) {
    throw new Error('7-Zip not found. Please install 7-Zip first.');
  }

  fs.mkdirSync(destDir, { recursive: true });

  return new Promise((resolve, reject) => {
    const proc = spawn(sevenZip, ['x', archivePath, `-o${destDir}`, '-y'], { stdio: 'pipe' });

    let stderr = '';
    proc.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`7z exit code ${code}: ${stderr.slice(-200)}`));
      }
    });

    proc.on('error', reject);
  });
}

function findMpvInDir(dir: string): string | null {
  try {
    const entries = fs.readdirSync(dir, { recursive: true, encoding: 'utf-8' }) as string[];
    for (const entry of entries) {
      const full = path.join(dir, entry);
      if (path.basename(full).toLowerCase() === 'mpv.exe' && fs.statSync(full).isFile()) {
        return full;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function downloadAndInstallMpv(): Promise<string> {
  if (isMpvInstalled()) {
    currentProgress = { stage: 'done', downloaded: 0, total: 0, percent: 100, message: 'mpv 已安装', mpvPath: MPV_EXE };
    return MPV_EXE;
  }

  if (!fs.existsSync(MPV_INSTALL_DIR)) {
    fs.mkdirSync(MPV_INSTALL_DIR, { recursive: true });
  }

  const archivePath = path.join(MPV_INSTALL_DIR, 'mpv.7z');

  try {
    currentProgress = { stage: 'downloading', downloaded: 0, total: 0, percent: 0, message: '准备下载...', mpvPath: null };
    await downloadFile(MPV_ZIP_URL, archivePath);

    currentProgress = { stage: 'extracting', downloaded: 0, total: 0, percent: 95, message: '正在解压...', mpvPath: null };
    const extractDir = path.join(MPV_INSTALL_DIR, 'extracted');
    if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
    fs.mkdirSync(extractDir, { recursive: true });

    await extract7z(archivePath, extractDir);

    const foundExe = findMpvInDir(extractDir);
    if (foundExe) {
      if (fs.existsSync(MPV_EXE)) fs.unlinkSync(MPV_EXE);
      fs.copyFileSync(foundExe, MPV_EXE);

      const srcDir = path.dirname(foundExe);
      const dllFiles = fs.readdirSync(srcDir).filter(f => f.endsWith('.dll'));
      for (const dll of dllFiles) {
        const src = path.join(srcDir, dll);
        const dest = path.join(MPV_INSTALL_DIR, dll);
        try { fs.copyFileSync(src, dest); } catch {}
      }
    } else {
      throw new Error('解压后未找到 mpv.exe');
    }

    fs.unlinkSync(archivePath);
    fs.rmSync(extractDir, { recursive: true, force: true });

    currentProgress = { stage: 'done', downloaded: 0, total: 0, percent: 100, message: 'mpv 安装完成', mpvPath: MPV_EXE };
    return MPV_EXE;
  } catch (e: any) {
    try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch {}
    const errMsg = e.message || String(e);
    currentProgress = { stage: 'error', downloaded: 0, total: 0, percent: 0, message: errMsg, mpvPath: null };
    throw e;
  }
}
