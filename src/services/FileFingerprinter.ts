export interface FileFingerprint {
  hash: string;
  size: number;
  name: string;
}

const electronAPI = (window as any).electronAPI;
const CHUNK_HEAD = 1024 * 1024;
const CHUNK_TAIL = 1024 * 1024;

async function sha256(data: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

export class FileFingerprinter {
  static async fingerprint(filePath: string): Promise<FileFingerprint | null> {
    try {
      const fileInfo = await electronAPI?.getFileInfo?.(filePath);
      if (!fileInfo) return null;

      let headHash = '';
      let tailHash = '';

      if (fileInfo.size <= CHUNK_HEAD + CHUNK_TAIL) {
        const full = await electronAPI?.readBinaryFile?.(filePath);
        if (full) headHash = await sha256(full);
      } else {
        const headData = await electronAPI?.readBinaryChunk?.(filePath, 0, CHUNK_HEAD);
        const tailData = await electronAPI?.readBinaryChunk?.(filePath, fileInfo.size - CHUNK_TAIL, CHUNK_TAIL);
        if (headData) headHash = await sha256(headData);
        if (tailData) tailHash = await sha256(tailData);
      }

      const combined = `${headHash}|${tailHash}|${fileInfo.size}`;
      const hashBuffer = new TextEncoder().encode(combined);
      const finalHash = await sha256(hashBuffer.buffer);

      return { hash: finalHash, size: fileInfo.size, name: fileInfo.name };
    } catch {
      return null;
    }
  }

  static async quickMatch(candidatePaths: string[], targetFingerprint: FileFingerprint): Promise<string | null> {
    for (const p of candidatePaths) {
      try {
        const info = await electronAPI?.getFileInfo?.(p);
        if (!info || info.size !== targetFingerprint.size) continue;

        const fp = await this.fingerprint(p);
        if (fp && fp.hash === targetFingerprint.hash) return p;
      } catch {}
    }
    return null;
  }
}
