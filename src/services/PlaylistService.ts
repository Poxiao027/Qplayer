export interface PlaylistImportResult {
  name: string;
  items: { path: string }[];
}

export function parsePlaylistFile(content: string, fileName: string): PlaylistImportResult {
  const name = fileName.replace(/\.[^.]+$/, '');
  const ext = fileName.split('.').pop()?.toLowerCase() || '';

  if (ext === 'pls') return parsePLS(content, name);
  if (ext === 'xspf') return parseXSPF(content, name);
  return parseM3U(content, name);
}

export function exportToM3U8(name: string, items: { path: string }[]): string {
  const lines = ['#EXTM3U'];
  for (const item of items) {
    const entryName = item.path.split(/[/\\]/).pop() || '';
    lines.push(`#EXTINF:-1,${entryName}`);
    lines.push(item.path);
  }
  return lines.join('\r\n');
}

function parseM3U(content: string, name: string): PlaylistImportResult {
  const items: { path: string }[] = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^[A-Za-z]:[\\/]|^[\\/]|^file:\/\//i.test(trimmed)) {
      items.push({ path: trimmed.replace(/^file:\/\/\//, '') });
    }
  }
  return { name, items };
}

function parsePLS(content: string, name: string): PlaylistImportResult {
  const items: { path: string }[] = [];
  const numMatch = content.match(/NumberOfEntries=(\d+)/i);
  const count = numMatch ? parseInt(numMatch[1]) : 0;
  for (let i = 1; i <= count; i++) {
    const fileMatch = content.match(new RegExp(`File${i}=(.+)`, 'i'));
    if (fileMatch && fileMatch[1]) {
      items.push({ path: fileMatch[1].trim().replace(/^file:\/\/\//, '') });
    }
  }
  return { name, items };
}

function parseXSPF(content: string, name: string): PlaylistImportResult {
  const items: { path: string }[] = [];
  const locRegex = /<location>([^<]+)<\/location>/gi;
  let match: RegExpExecArray | null;
  while ((match = locRegex.exec(content)) !== null) {
    const loc = match[1].trim();
    if (loc) items.push({ path: loc.replace(/^file:\/\/\//, '') });
  }
  return { name, items };
}
