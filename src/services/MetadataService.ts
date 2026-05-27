import { LyricLine, CoverArt, SubtitleTrack, SubtitleCue } from '@/types';

const electronAPI = (window as any).electronAPI;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

async function ipcFetch(url: string, headers?: Record<string, string>): Promise<any> {
  if (!electronAPI?.fetchJson) return null;
  return electronAPI.fetchJson(url, { headers });
}
async function ipcFetchRaw(url: string, headers?: Record<string, string>): Promise<string | null> {
  if (!electronAPI?.fetchJson) return null;
  return electronAPI.fetchJson(url, { headers, raw: true });
}
async function ipcFetchPost(url: string, body: string, headers?: Record<string, string>): Promise<any> {
  if (!electronAPI?.fetchJson) return null;
  return electronAPI.fetchJson(url, { method: 'POST', headers, body });
}
async function ipcFetchBase64(url: string, headers?: Record<string, string>): Promise<string | null> {
  if (!electronAPI?.fetchBase64) return null;
  return electronAPI.fetchBase64(url, headers);
}

export interface LyricResult {
  source: string;
  artist: string;
  title: string;
  lines: LyricLine[];
}

function extractArtistTitle(name: string): { artist: string; title: string } {
  const cleaned = name.replace(/\.[^.]+$/, '');
  for (const sep of [' - ', ' – ', ' — ', '_', '–']) {
    const idx = cleaned.indexOf(sep);
    if (idx > 0 && idx < cleaned.length - 1) {
      return { artist: cleaned.slice(0, idx).trim(), title: cleaned.slice(idx + sep.length).trim() };
    }
  }
  return { artist: '', title: cleaned.trim() };
}

function parseLrcLines(lrc: string, tlrc?: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const trans = new Map<number, string>();
  if (tlrc) {
    for (const line of tlrc.split(/\r?\n/)) {
      const m = line.match(/\[(\d{2}):(\d{2})[.:](\d{2,3})\](.*)/);
      if (m) trans.set(Math.round((+m[1]*60 + +m[2] + +m[3]/(m[3].length===3?1e3:1e2))*1e2)/1e2, m[4].trim());
    }
  }
  for (const line of lrc.split(/\r?\n/)) {
    const m = line.match(/\[(\d{2}):(\d{2})[.:](\d{2,3})\](.*)/);
    if (!m) continue;
    const t = Math.round((+m[1]*60 + +m[2] + +m[3]/(m[3].length===3?1e3:1e2))*1e2)/1e2;
    const txt = m[4].trim();
    if (txt) lines.push({ time: t, text: txt, translation: trans.get(t) });
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function b64safe(s: string): string {
  if (!s) return '';
  try { return atob(s); } catch { return s; }
}

// ====================== NETEASE ======================

async function neteaseLyricResults(query: string): Promise<LyricResult[]> {
  const results: LyricResult[] = [];
  const h = { 'Referer': 'https://music.163.com/', 'User-Agent': UA };
  const urls = [
    `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(query)}&type=1&limit=5`,
    `https://music.163.com/api/search/get?s=${encodeURIComponent(query)}&type=1&limit=5`,
  ];
  for (const u of urls) {
    const d = await ipcFetch(u, h);
    const songs: any[] = d?.result?.songs || [];
    for (const s of songs) {
      if (!s.id) continue;
      const lr = await ipcFetch(`https://music.163.com/api/song/lyric?id=${s.id}&lv=1`, h);
      if (lr?.lrc?.lyric) {
        const lines = parseLrcLines(lr.lrc.lyric, lr.tlyric?.lyric);
        if (lines.length > 0) {
          const ar = (s.ar || s.artists || []);
          results.push({ source: '网易云', artist: ar.map((a: any) => a.name).join('/'), title: s.name, lines });
        }
      }
    }
  }
  return results;
}

async function neteaseCoverUrls(query: string): Promise<CoverArt[]> {
  const results: CoverArt[] = [];
  const h = { 'Referer': 'https://music.163.com/', 'User-Agent': UA };
  const urls = [
    `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(query)}&type=1&limit=3`,
    `https://music.163.com/api/search/get?s=${encodeURIComponent(query)}&type=1&limit=3`,
  ];
  for (const u of urls) {
    const d = await ipcFetch(u, h);
    const songs: any[] = d?.result?.songs || [];
    for (const s of songs) {
      if (!s.id) continue;
      const dt = await ipcFetch(`https://music.163.com/api/song/detail?ids=[${s.id}]`, h);
      const pic = dt?.songs?.[0]?.al?.picUrl;
      if (pic) {
        const dataUrl = await ipcFetchBase64(pic, { 'Referer': 'https://music.163.com/' });
        if (dataUrl) results.push({ url: dataUrl, source: 'online' });
      }
    }
  }
  return results;
}

// ====================== QQ MUSIC ======================

async function qqLyricResults(query: string): Promise<LyricResult[]> {
  const results: LyricResult[] = [];
  try {
    const h = { 'Referer': 'https://y.qq.com/', 'User-Agent': UA };
    const d = await ipcFetch(`https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(query)}&format=json`, h);
    const items = d?.data?.song?.itemlist || [];
    for (const item of items.slice(0, 3)) {
      if (!item.mid) continue;
      const lr = await ipcFetch(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${item.mid}&format=json&nobase64=1`, h);
      if (!lr) continue;
      const lrc = b64safe(String(lr.lyric||''));
      const tlrc = b64safe(String(lr.trans||''));
      if (lrc) {
        const lines = parseLrcLines(lrc, tlrc);
        if (lines.length > 0) results.push({ source: 'QQ音乐', artist: item.singer||item.name||'', title: item.name||'', lines });
      }
    }
  } catch {}
  return results;
}

async function qqCoverUrls(query: string): Promise<CoverArt[]> {
  const results: CoverArt[] = [];
  try {
    const h = { 'Referer': 'https://y.qq.com/', 'User-Agent': UA };
    const d = await ipcFetch(`https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(query)}&format=json`, h);
    const items = d?.data?.song?.itemlist || [];
    for (const item of items.slice(0, 3)) {
      if (!item.mid) continue;
      const url = `https://y.qq.com/music/photo_new/T002R300x300M000${item.mid}.jpg`;
      const dataUrl = await ipcFetchBase64(url, { 'Referer': 'https://y.qq.com/' });
      if (dataUrl) results.push({ url: dataUrl, source: 'online' });
    }
  } catch {}
  return results;
}

// ====================== LRCLIB ======================

async function lrclibLyricResults(query: string): Promise<LyricResult[]> {
  const results: LyricResult[] = [];
  try {
    const { artist, title } = extractArtistTitle(query);
    const p = new URLSearchParams();
    if (artist) p.set('artist_name', artist);
    p.set('track_name', title || query);
    const data = await ipcFetch(`https://lrclib.net/api/search?${p.toString()}`, { 'User-Agent': UA });
    const items = data || [];
    for (const item of items) {
      if (item.syncedLyrics) {
        results.push({ source: 'LRCLIB', artist: item.artistName||'', title: item.trackName||'', lines: parseLrcLines(item.syncedLyrics) });
      } else if (item.plainLyrics) {
        const ls = item.plainLyrics.split(/\r?\n/).filter((l:string) => l.trim()).map((t:string,i:number) => ({time:i*3, text:t.trim()}));
        results.push({ source: 'LRCLIB', artist: item.artistName||'', title: item.trackName||'', lines: ls });
      }
    }
  } catch {}
  return results;
}

async function lrclibCoverUrls(query: string): Promise<CoverArt[]> {
  const results: CoverArt[] = [];
  try {
    const { artist, title } = extractArtistTitle(query);
    const p = new URLSearchParams();
    if (artist) p.set('artist_name', artist);
    p.set('track_name', title || query);
    const data = await ipcFetch(`https://lrclib.net/api/search?${p.toString()}`, { 'User-Agent': UA });
    for (const item of (data||[])) {
      const coverUrl = (item as any).artworkUrl || (item as any).coverUrl;
      if (coverUrl) {
        const dataUrl = await ipcFetchBase64(coverUrl, {});
        if (dataUrl) results.push({ url: dataUrl, source: 'online' });
      }
    }
  } catch {}
  return results;
}

// ====================== PUBLIC MULTI ======================

export async function searchOnlineLyricsMulti(mediaName: string): Promise<LyricResult[]> {
  const { artist, title } = extractArtistTitle(mediaName);
  const query = artist ? `${artist} ${title}` : title;
  const all: LyricResult[] = [];

  for (const fn of [neteaseLyricResults, qqLyricResults, lrclibLyricResults]) {
    const r = await fn(query);
    all.push(...r);
    if (all.length >= 6) break;
  }
  return uniqueLyrics(all);
}

export async function searchOnlineCoverMulti(mediaName: string): Promise<CoverArt[]> {
  const { artist, title } = extractArtistTitle(mediaName);
  const query = artist ? `${artist} ${title}` : title;
  const all: CoverArt[] = [];

  for (const fn of [neteaseCoverUrls, qqCoverUrls, lrclibCoverUrls]) {
    const r = await fn(query);
    all.push(...r);
    if (all.length >= 4) break;
  }
  return uniqueCovers(all);
}

function uniqueLyrics(list: LyricResult[]): LyricResult[] {
  const seen = new Set<string>();
  return list.filter(item => {
    const key = `${item.source}|${item.artist}|${item.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function uniqueCovers(list: CoverArt[]): CoverArt[] {
  const seen = new Set<string>();
  return list.filter(item => {
    if (seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}

// ====================== LEGACY SINGLE ======================

export async function searchOnlineLyrics(mediaName: string): Promise<LyricLine[]> {
  const results = await searchOnlineLyricsMulti(mediaName);
  return results[0]?.lines || [];
}

export async function searchOnlineCover(mediaName: string): Promise<CoverArt | null> {
  const results = await searchOnlineCoverMulti(mediaName);
  return results[0] || null;
}

// ====================== SUBTITLES ======================

export async function searchOnlineSubtitles(name: string): Promise<SubtitleTrack[]> {
  const clean = name.replace(/\.[^.]+$/, '');
  try {
    const data = await ipcFetch(
      `https://api.opensubtitles.com/api/v1/subtitles?languages=zh,en&query=${encodeURIComponent(clean)}&order_by=download_count`,
      { 'Api-Key': 'TmmBpUmlXcvJXkVGVxkMNCjkHcVgANFw', 'Content-Type': 'application/json', 'User-Agent': UA }
    );
    const items = data?.data || [];
    return items.slice(0, 8).map((item: any) => {
      const a = item.attributes || {};
      return {
        id: `os_${item.id}`,
        name: `${a.feature_details?.movie_name || clean} [${a.language||'und'}] [${a.release||''}]`,
        language: a.language || 'und',
        type: 'online' as const,
        format: a.subtitle_format || 'srt',
        path: `opensub_${item.id}`,
      };
    });
  } catch { return []; }
}

export async function downloadOnlineSubtitle(fileId: number): Promise<SubtitleCue[] | null> {
  try {
    const resp = await ipcFetchPost('https://api.opensubtitles.com/api/v1/download',
      JSON.stringify({ file_id: fileId }),
      { 'Api-Key': 'TmmBpUmlXcvJXkVGVxkMNCjkHcVgANFw', 'Content-Type': 'application/json' });
    if (!resp) return null;
    const url = resp.link || resp.file_url || '';
    if (!url) return null;
    const content = await ipcFetchRaw(url);
    if (!content) return null;
    const { parseSRT } = await import('./subtitleParser');
    return parseSRT(content);
  } catch { return null; }
}

export function detectMediaType(filePath: string): 'video' | 'audio' {
  return new Set(['mp3','aac','ogg','wav','flac','wma','m4a','opus','ape','wv']).has(filePath.split('.').pop()?.toLowerCase()||'') ? 'audio' : 'video';
}
