const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');

const MPV_DIR = path.join(__dirname, '..', 'mpv');

const ARCHIVE_URL = 'https://github.com/zhongfly/mpv-winbuild/releases/download/2026-05-27-d05814ceef/mpv-x86_64-20260527-git-d05814ceef.7z';

function find7z() {
  const paths = [
    '7z',
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    path.join(process.env.ProgramFiles || 'C:\\Program Files', '7-Zip', '7z.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', '7-Zip', '7z.exe'),
  ];
  for (const p of paths) {
    try {
      if (p === '7z') { execSync('7z', { stdio: 'ignore' }); return '7z'; }
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return null;
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const proto = url.startsWith('https') ? https : http;
    console.log('Downloading:', url);

    const req = proto.get(url, { headers: { 'User-Agent': 'QPlayer' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        console.log('Redirect to:', res.headers.location);
        download(res.headers.location, dest).then(resolve).catch(reject);
        return;
      }
      if (res.statusCode >= 400) {
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const total = parseInt(res.headers['content-length'] || '0', 10);
      let downloaded = 0;
      const file = fs.createWriteStream(dest);

      res.on('data', (chunk) => {
        downloaded += chunk.length;
        if (total > 0 && downloaded % (1024 * 512) < chunk.length) {
          process.stdout.write(`\r  ${((downloaded / total) * 100).toFixed(0)}%  ${(downloaded / 1024 / 1024).toFixed(0)} MB`);
        }
      });

      res.pipe(file);
      file.on('finish', () => { file.close(); process.stdout.write('\n'); resolve(); });
      file.on('error', reject);
    });

    req.on('error', (e) => {
      reject(new Error(`Download failed: ${e.message}`));
    });

    req.setTimeout(300000, () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

function extract(archive, dest) {
  const sevenZip = find7z();
  if (!sevenZip) throw new Error('7-Zip not found');

  fs.mkdirSync(dest, { recursive: true });
  return new Promise((resolve, reject) => {
    const p = spawn(sevenZip, ['x', archive, `-o${dest}`, '-y'], { stdio: 'inherit' });
    p.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`7z exit ${code}`));
    });
    p.on('error', reject);
  });
}

function findMpvExe(dir) {
  const queue = [dir];
  while (queue.length) {
    const d = queue.shift();
    try {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) { queue.push(full); continue; }
        if (entry.name.toLowerCase() === 'mpv.exe') return full;
      }
    } catch {}
  }
  return null;
}

async function main() {
  console.log('=== QPlayer: Download mpv ===\n');

  if (!fs.existsSync(MPV_DIR)) fs.mkdirSync(MPV_DIR, { recursive: true });

  const mpvExe = path.join(MPV_DIR, 'mpv.exe');
  if (fs.existsSync(mpvExe)) {
    console.log('mpv.exe already exists, skipping download.');
    return;
  }

  const archivePath = path.join(MPV_DIR, 'mpv.7z');
  const extractDir = path.join(MPV_DIR, '_extract');

  await download(ARCHIVE_URL, archivePath);

  console.log('Extracting...');
  if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
  await extract(archivePath, extractDir);

  const foundExe = findMpvExe(extractDir);
  if (!foundExe) throw new Error('mpv.exe not found after extraction');

  const foundDir = path.dirname(foundExe);
  for (const entry of fs.readdirSync(foundDir)) {
    const src = path.join(foundDir, entry);
    const dest = path.join(MPV_DIR, entry);
    if (fs.existsSync(dest)) fs.unlinkSync(dest);
    fs.copyFileSync(src, dest);
  }

  fs.unlinkSync(archivePath);
  fs.rmSync(extractDir, { recursive: true, force: true });

  console.log(`\nDone. mpv installed to: ${mpvExe}`);
}

main().catch(e => { console.error(e.message); process.exit(1); });
