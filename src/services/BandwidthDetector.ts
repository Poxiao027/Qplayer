import { VideoQuality, qualityFromBandwidth, getQualityTier } from './VideoQualityService';

export type BandwidthCallback = (quality: VideoQuality, bandwidthMbps: number) => void;

export class BandwidthDetector {
  private lastBandwidth: number = 5;
  private measureTimer: ReturnType<typeof setInterval> | null = null;
  private sampleCount: number = 0;
  private sourceType: 'local' | 'online';
  private onChange: BandwidthCallback | null = null;

  constructor(sourceType: 'local' | 'online') {
    this.sourceType = sourceType;
  }

  start(callback: BandwidthCallback, intervalMs: number = 10000) {
    this.onChange = callback;
    this.measureOnce(callback);
    this.measureTimer = setInterval(() => {
      this.measureOnce(callback);
    }, intervalMs);
  }

  stop() {
    if (this.measureTimer) {
      clearInterval(this.measureTimer);
      this.measureTimer = null;
    }
    this.onChange = null;
  }

  private measureOnce(callback: BandwidthCallback) {
    this.measureViaFetch(callback);
    this.measureViaNavigator(callback);
  }

  private measureViaFetch(callback: BandwidthCallback) {
    const startTime = performance.now();
    const testUrl = 'https://www.baidu.com/favicon.ico';

    const doFetch = (url: string) => {
      fetch(url, { mode: 'no-cors', cache: 'no-store' })
        .then(() => {
          const elapsed = performance.now() - startTime;
          if (elapsed < 50) return;
          const bandwidthMbps = 0.5 / (elapsed / 1000);
          this.updateBandwidth(bandwidthMbps, callback);
        })
        .catch(() => {});
    };

    doFetch(testUrl);
  }

  private measureViaNavigator(callback: BandwidthCallback) {
    const conn = (navigator as any).connection;
    if (conn && typeof conn.downlink === 'number') {
      const downlinkMbps = conn.downlink;
      if (downlinkMbps > 0) {
        this.updateBandwidth(downlinkMbps, callback);
      }
    }
  }

  reportBuffering() {
    if (!this.onChange) return;
    this.sampleCount++;
    if (this.sampleCount >= 2) {
      const reduced = Math.max(0.5, this.lastBandwidth * 0.6);
      this.updateBandwidth(reduced, this.onChange);
      this.sampleCount = 0;
    }
  }

  resetBuffering() {
    this.sampleCount = 0;
  }

  getEstimatedBandwidth(): number {
    return this.lastBandwidth;
  }

  getCurrentQuality(): VideoQuality {
    return qualityFromBandwidth(this.lastBandwidth, this.sourceType);
  }

  private updateBandwidth(mbps: number, callback: BandwidthCallback | null) {
    const smoothed = this.lastBandwidth * 0.7 + mbps * 0.3;
    this.lastBandwidth = Math.round(smoothed * 10) / 10;
    if (callback) {
      const quality = qualityFromBandwidth(this.lastBandwidth, this.sourceType);
      callback(quality, this.lastBandwidth);
    }
  }
}
