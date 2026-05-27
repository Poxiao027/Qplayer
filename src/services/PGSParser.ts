export interface PGSImage {
  timestamp: number;
  endTimestamp: number;
  width: number;
  height: number;
  x: number;
  y: number;
  rgba: Uint8ClampedArray;
}

interface PGSComposition {
  pts: number;
  endPts: number;
  x: number;
  y: number;
  width: number;
  height: number;
  palette: number[][];
  objects: PGSPaletteObject[];
}

interface PGSPaletteObject {
  objectId: number;
  width: number;
  height: number;
  rleData: Uint8Array;
}

const PGS_SEGMENT_PCS = 0x16;
const PGS_SEGMENT_WDS = 0x17;
const PGS_SEGMENT_PDS = 0x14;
const PGS_SEGMENT_ODS = 0x15;
const PGS_SEGMENT_END = 0x80;

export class PGSParser {
  private compositions: PGSImage[] = [];
  private currentComposition: Partial<PGSComposition> = {};
  private palette: number[][] = [];
  private objects: Map<number, PGSPaletteObject> = new Map();
  private pendingPTS = 0;
  private pendingDTS = 0;

  parse(data: Uint8Array): PGSImage[] {
    this.compositions = [];
    this.currentComposition = {};
    this.palette = [];
    this.objects.clear();

    return this.compositions;
  }

  parseSegments(segments: Array<{ timestamp: number; duration: number; data: ArrayBuffer }>): PGSImage[] {
    this.compositions = [];
    this.currentComposition = {};
    this.palette = [];
    this.objects.clear();

    for (const seg of segments) {
      const data = new Uint8Array(seg.data);
      this.pendingPTS = seg.timestamp;
      this.pendingDTS = seg.timestamp;
      this.feedSegment(data);
    }

    this.finalizeComposition();
    return this.compositions;
  }

  private feedSegment(data: Uint8Array): PGSImage[] {
    const results: PGSImage[] = [];
    let offset = 0;

    while (offset + 3 <= data.length) {
      const segType = data[offset];
      const segSize = (data[offset + 1] << 8) | data[offset + 2];
      const segEnd = offset + 3 + segSize;

      if (segEnd > data.length) break;

      const segData = data.subarray(offset + 3, segEnd);

      switch (segType) {
        case PGS_SEGMENT_PCS:
          this.parsePCS(segData);
          break;
        case PGS_SEGMENT_WDS:
          this.parseWDS(segData);
          break;
        case PGS_SEGMENT_PDS:
          this.parsePDS(segData);
          break;
        case PGS_SEGMENT_ODS:
          this.parseODS(segData);
          break;
        case PGS_SEGMENT_END:
          const image = this.composeImage();
          if (image) {
            results.push(image);
            this.compositions.push(image);
          }
          this.currentComposition = {};
          break;
      }

      offset = segEnd;
    }

    return results;
  }

  private parsePCS(data: Uint8Array) {
    if (data.length < 11) return;
    this.currentComposition = {};
    this.currentComposition.x = (data[4] << 8) | data[5];
    this.currentComposition.y = (data[6] << 8) | data[7];
    this.currentComposition.width = (data[8] << 8) | data[9];
    this.currentComposition.height = (data[10] << 8) | data[11];
    this.currentComposition.pts = this.pendingPTS;
    this.currentComposition.objects = [];

    let off = 13;
    while (off + 6 <= data.length) {
      const objectId = (data[off] << 8) | data[off + 1];
      const objX = (data[off + 4] << 8) | data[off + 5];
      const objY = (data[off + 6] << 8) | data[off + 7];
      off += 8;

      const obj = this.objects.get(objectId);
      if (obj) {
        this.currentComposition.objects!.push({
          objectId,
          width: obj.width,
          height: obj.height,
          rleData: obj.rleData,
        });
      }
      break;
    }
  }

  private parseWDS(data: Uint8Array) {
    if (data.length < 11) return;
    const numWindows = data[0];
    let off = 1;
    for (let i = 0; i < numWindows && off + 8 <= data.length; i++) {
      const winWidth = (data[off + 4] << 8) | data[off + 5];
      const winHeight = (data[off + 6] << 8) | data[off + 7];
      off += 8;
    }
  }

  private parsePDS(data: Uint8Array) {
    if (data.length < 3) return;
    const paletteId = data[0];
    const version = data[1];
    this.palette = [];

    let off = 2;
    while (off + 4 <= data.length) {
      const entryId = data[off];
      const y = data[off + 1];
      const cr = data[off + 2];
      const cb = data[off + 3];
      const alpha = data[off + 4];
      off += 5;

      const r = Math.min(255, Math.max(0, y + 1.402 * (cr - 128)));
      const g = Math.min(255, Math.max(0, y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128)));
      const b = Math.min(255, Math.max(0, y + 1.772 * (cb - 128)));

      this.palette[entryId] = [r | 0, g | 0, b | 0, alpha];
    }
  }

  private parseODS(data: Uint8Array) {
    if (data.length < 7) return;
    const objectId = (data[0] << 8) | data[1];
    const version = data[2];
    const seqFlag = data[3] >> 6;
    const objWidth = (data[5] << 8) | data[6];
    const objHeight = (data[7] << 8) | data[8];
    const rleData = data.subarray(7);

    if (seqFlag === 0x00 || seqFlag === 0x01) {
      this.objects.set(objectId, { objectId, width: objWidth, height: objHeight, rleData });
    } else if (seqFlag === 0x02) {
      const existing = this.objects.get(objectId);
      if (existing) {
        const merged = new Uint8Array(existing.rleData.length + rleData.length);
        merged.set(existing.rleData, 0);
        merged.set(rleData, existing.rleData.length);
        this.objects.set(objectId, { ...existing, rleData: merged });
      }
    }
  }

  private composeImage(): PGSImage | null {
    const comp = this.currentComposition;
    if (!comp.objects || comp.objects.length === 0) return null;
    const w = comp.width || 1920;
    const h = comp.height || 1080;
    if (w <= 0 || h <= 0) return null;

    const rgba = new Uint8ClampedArray(w * h * 4);

    for (const obj of comp.objects) {
      const decoded = this.decodeRLE(obj.rleData, obj.width, obj.height);
      if (!decoded) continue;

      for (let py = 0; py < obj.height; py++) {
        for (let px = 0; px < obj.width; px++) {
          const si = py * obj.width + px;
          const paletteIdx = decoded[si];
          if (paletteIdx === 0 || paletteIdx >= this.palette.length) continue;
          const color = this.palette[paletteIdx] || [0, 0, 0, 0];
          const dx = px;
          const dy = py;
          if (dx < 0 || dx >= w || dy < 0 || dy >= h) continue;
          const di = (dy * w + dx) * 4;
          const srcAlpha = color[3] / 255;
          const dstAlpha = rgba[di + 3] / 255;
          const outAlpha = srcAlpha + dstAlpha * (1 - srcAlpha);
          if (outAlpha > 0) {
            rgba[di] = ((color[0] * srcAlpha + rgba[di] * dstAlpha * (1 - srcAlpha)) / outAlpha) | 0;
            rgba[di + 1] = ((color[1] * srcAlpha + rgba[di + 1] * dstAlpha * (1 - srcAlpha)) / outAlpha) | 0;
            rgba[di + 2] = ((color[2] * srcAlpha + rgba[di + 2] * dstAlpha * (1 - srcAlpha)) / outAlpha) | 0;
            rgba[di + 3] = (outAlpha * 255) | 0;
          }
        }
      }
    }

    return {
      timestamp: comp.pts || 0,
      endTimestamp: 0,
      width: w,
      height: h,
      x: comp.x || 0,
      y: comp.y || 0,
      rgba,
    };
  }

  private decodeRLE(rleData: Uint8Array, width: number, height: number): Uint8Array | null {
    const result = new Uint8Array(width * height);
    let outIdx = 0;
    let i = 0;
    const total = width * height;

    while (i < rleData.length && outIdx < total) {
      let color: number;
      let run: number;

      if (rleData[i] === 0x00) {
        i++;
        if (i >= rleData.length) break;
        const flag = rleData[i];
        i++;

        if (flag === 0x00) {
          break;
        } else if ((flag & 0xC0) === 0x40) {
          run = (flag & 0x3F);
          if (i >= rleData.length) break;
          color = rleData[i];
          i++;
        } else if ((flag & 0xC0) === 0x80) {
          run = ((flag & 0x3F) << 8);
          if (i >= rleData.length) break;
          run |= rleData[i];
          i++;
          if (i >= rleData.length) break;
          color = rleData[i];
          i++;
        } else if ((flag & 0xC0) === 0xC0) {
          run = (flag & 0x3F);
          color = 0;
        } else {
          run = flag;
          if (run > 0) {
            if (i + run > rleData.length) break;
            for (let j = 0; j < run && outIdx < total; j++, i++, outIdx++) {
              result[outIdx] = rleData[i];
            }
            continue;
          }
          run = flag;
          color = 0;
        }

        for (let j = 0; j < run && outIdx < total; j++) {
          result[outIdx++] = color;
        }
      } else {
        color = rleData[i];
        i++;
        result[outIdx++] = color;
      }
    }

    return result;
  }

  private finalizeComposition() {
    const comp = this.currentComposition;
    if (comp.objects && comp.objects.length > 0) {
      const image = this.composeImage();
      if (image) this.compositions.push(image);
    }
  }

  getImages(): PGSImage[] { return this.compositions; }
  clear() { this.compositions = []; this.objects.clear(); }
}
