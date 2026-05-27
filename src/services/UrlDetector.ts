export interface PlatformInfo {
  type: 'direct' | 'bilibili' | 'youtube' | 'stream' | 'unknown';
  title: string;
  canPlay: boolean;
  canExtract: boolean;
}

export function detectPlatform(url: string): PlatformInfo {
  if (!url.trim()) return { type: 'unknown', title: '', canPlay: false, canExtract: false };
  const u = url.toLowerCase().trim();

  const directExts = /\.(mp4|mkv|avi|mov|wmv|flv|webm|m4v|mpg|mpeg|3gp|ogv|ts|mp3|aac|ogg|wav|flac|wma)(\?|$)/i;
  if (directExts.test(u)) {
    return { type: 'direct', title: '直链媒体', canPlay: true, canExtract: false };
  }

  if (/\.m3u8(\?|$)/i.test(u)) {
    return { type: 'stream', title: 'HLS 直播流', canPlay: true, canExtract: false };
  }

  if (/bilibili\.com|b23\.tv/i.test(u)) {
    return { type: 'bilibili', title: 'B站视频', canPlay: false, canExtract: true };
  }

  if (/youtube\.com|youtu\.be/i.test(u)) {
    return { type: 'youtube', title: 'YouTube 视频', canPlay: false, canExtract: true };
  }

  return { type: 'unknown', title: '', canPlay: false, canExtract: false };
}
