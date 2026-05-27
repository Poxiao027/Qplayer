export type VideoQuality = '360p' | '480p' | '720p' | '1080p' | '2K' | '4K';

export interface QualityTier {
  label: string;
  height: number;
  bitrate: number;
}

export const QUALITY_TIERS: Record<VideoQuality, QualityTier> = {
  '360p': { label: '360P 流畅', height: 360, bitrate: 800_000 },
  '480p': { label: '480P 标清', height: 480, bitrate: 1_500_000 },
  '720p': { label: '720P 高清', height: 720, bitrate: 3_000_000 },
  '1080p': { label: '1080P 超清', height: 1080, bitrate: 6_000_000 },
  '2K': { label: '2K 极清', height: 1440, bitrate: 12_000_000 },
  '4K': { label: '4K 原画', height: 2160, bitrate: 25_000_000 },
};

export const LOCAL_QUALITY_OPTIONS: VideoQuality[] = ['360p', '480p', '720p', '1080p', '2K'];

export const ONLINE_QUALITY_OPTIONS: VideoQuality[] = ['360p', '480p', '720p', '1080p'];

export function getDefaultQuality(sourceType: 'local' | 'online'): VideoQuality {
  return sourceType === 'local' ? '1080p' : '720p';
}

export function getMaxQuality(sourceType: 'local' | 'online'): VideoQuality {
  return sourceType === 'local' ? '2K' : '1080p';
}

export function getQualityTier(quality: VideoQuality): QualityTier {
  return QUALITY_TIERS[quality];
}

const QUALITY_ORDER: VideoQuality[] = ['360p', '480p', '720p', '1080p', '2K', '4K'];

export function clampQuality(quality: VideoQuality, sourceType: 'local' | 'online'): VideoQuality {
  const maxQ = getMaxQuality(sourceType);
  const maxIdx = QUALITY_ORDER.indexOf(maxQ);
  const qIdx = QUALITY_ORDER.indexOf(quality);
  if (qIdx <= maxIdx) return quality;
  return maxQ;
}

export function qualityFromBandwidth(bandwidthMbps: number, sourceType: 'local' | 'online'): VideoQuality {
  const options = sourceType === 'local' ? LOCAL_QUALITY_OPTIONS : ONLINE_QUALITY_OPTIONS;
  const maxQ = getMaxQuality(sourceType);
  for (let i = options.length - 1; i >= 0; i--) {
    const tier = QUALITY_TIERS[options[i]];
    const requiredMbps = (tier.bitrate / 1_000_000) * 2.5;
    if (bandwidthMbps >= requiredMbps && QUALITY_ORDER.indexOf(options[i]) <= QUALITY_ORDER.indexOf(maxQ)) {
      return options[i];
    }
  }
  return options[0];
}

export function qualityFromHeight(height: number): VideoQuality {
  if (height >= 2160) return '4K';
  if (height >= 1440) return '2K';
  if (height >= 1080) return '1080p';
  if (height >= 720) return '720p';
  if (height >= 480) return '480p';
  return '360p';
}

export function ytDlpFormatForQuality(quality: VideoQuality): string {
  const h = QUALITY_TIERS[quality].height;
  return `bestvideo[height<=${h}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${h}][ext=mp4]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]`;
}
