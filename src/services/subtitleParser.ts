import { SubtitleCue, LyricLine } from '@/types';

export function parseSRT(content: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const blocks = content.trim().split(/\n\s*\n/);

  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length < 3) continue;

    const timeLine = lines[1];
    const timeMatch = timeLine.match(/(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{3})/);

    if (!timeMatch) continue;

    const start =
      parseInt(timeMatch[1]) * 3600 +
      parseInt(timeMatch[2]) * 60 +
      parseInt(timeMatch[3]) +
      parseInt(timeMatch[4]) / 1000;

    const end =
      parseInt(timeMatch[5]) * 3600 +
      parseInt(timeMatch[6]) * 60 +
      parseInt(timeMatch[7]) +
      parseInt(timeMatch[8]) / 1000;

    const text = lines.slice(2).join('\n')
      .replace(/\{[\s\S]*?\}/g, '')
      .replace(/<[^>]+>/g, '')
      .trim();

    if (text) {
      cues.push({ start, end, text });
    }
  }

  return removeOverlapping(cues);
}

export function parseASS(content: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const lines = content.split('\n');
  let inEvents = false;
  const formatMap: Record<string, number> = {};

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('[Events]')) {
      inEvents = true;
      continue;
    }
    if (trimmed.startsWith('[') && trimmed !== '[Events]') {
      inEvents = false;
      continue;
    }

    if (inEvents && trimmed.startsWith('Format:')) {
      const fields = trimmed.replace('Format:', '').trim().split(/\s*,\s*/);
      fields.forEach((f, i) => {
        formatMap[f.trim()] = i;
      });
      continue;
    }

    if (inEvents && trimmed.startsWith('Dialogue:')) {
      const parts = parseDialogueLine(trimmed);
      if (!parts || !formatMap.Start || !formatMap.End || !formatMap.Text) continue;

      const start = parseASSTime(parts[formatMap.Start]);
      const end = parseASSTime(parts[formatMap.End]);
      let text = parts[formatMap.Text] || '';

      text = text
        .replace(/\{[\s\S]*?\}/g, '')
        .replace(/\\[Nn]/g, '\n')
        .replace(/\\h/g, ' ')
        .trim();

      if (text && start >= 0 && end > start) {
        cues.push({ start, end, text });
      }
    }
  }

  return removeOverlapping(cues);
}

export function parseVTT(content: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const lines = content.replace('WEBVTT', '').trim().split('\n');
  let i = 0;

  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === '') i++;
    if (i >= lines.length) break;

    const timeLine = lines[i].trim();
    const timeMatch = timeLine.match(/(\d{2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{2}:)?(\d{2}):(\d{2})[.,](\d{3})/);

    if (!timeMatch) {
      i++;
      continue;
    }

    const startHours = timeMatch[1] ? parseInt(timeMatch[1]) : 0;
    const start = startHours * 3600 + parseInt(timeMatch[2]) * 60 + parseInt(timeMatch[3]) + parseInt(timeMatch[4]) / 1000;

    const endHours = timeMatch[5] ? parseInt(timeMatch[5]) : 0;
    const end = endHours * 3600 + parseInt(timeMatch[6]) * 60 + parseInt(timeMatch[7]) + parseInt(timeMatch[8]) / 1000;

    i++;
    const textLines: string[] = [];
    while (i < lines.length && lines[i].trim() !== '') {
      let textLine = lines[i].trim().replace(/<[^>]+>/g, '');
      if (textLine) textLines.push(textLine);
      i++;
    }

    const text = textLines.join('\n');
    if (text) {
      cues.push({ start, end, text });
    }
    i++;
  }

  return removeOverlapping(cues);
}

export function parseLRC(content: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const contentLines = content.split('\n');

  for (const line of contentLines) {
    const match = line.match(/\[(\d{2}):(\d{2})[.:](\d{2,3})\](.*)/);
    if (!match) continue;

    const time = parseInt(match[1]) * 60 + parseInt(match[2]) + parseInt(match[3]) / (match[3].length === 3 ? 1000 : 100);
    const text = match[4].trim();

    if (text) {
      lines.push({ time, text });
    }
  }

  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function parseDialogueLine(line: string): string[] {
  const prefix = 'Dialogue:';
  const content = line.substring(line.indexOf(prefix) + prefix.length);
  const parts: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;

    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current.trim());
  return parts;
}

function parseASSTime(timeStr: string): number {
  if (!timeStr) return -1;
  const parts = timeStr.trim().split(':');
  if (parts.length !== 3) return -1;
  const seconds = parts[2].split('.');
  return (
    parseInt(parts[0]) * 3600 +
    parseInt(parts[1]) * 60 +
    parseInt(seconds[0]) +
    (seconds[1] ? parseInt(seconds[1]) / Math.pow(10, seconds[1].length) : 0)
  );
}

function removeOverlapping(cues: SubtitleCue[]): SubtitleCue[] {
  if (cues.length === 0) return [];
  const sorted = [...cues].sort((a, b) => a.start - b.start);
  const result: SubtitleCue[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const prev = result[result.length - 1];
    if (sorted[i].start < prev.end) {
      prev.end = Math.max(prev.end, sorted[i].end);
      prev.text = prev.text + '\n' + sorted[i].text;
    } else {
      result.push(sorted[i]);
    }
  }

  return result;
}
