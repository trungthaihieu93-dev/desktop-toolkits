/** `H:MM:SS.cc` for durations of an hour or more, otherwise `M:SS.cc`. */
export function formatClock(secs: number, { centiseconds = true } = {}): string {
  const total = Math.max(0, secs);
  const wholeCentis = Math.round(total * 100);
  const h = Math.floor(wholeCentis / 360_000);
  const m = Math.floor(wholeCentis / 6_000) % 60;
  const s = Math.floor(wholeCentis / 100) % 60;
  const c = wholeCentis % 100;
  const pad = (n: number) => String(n).padStart(2, "0");
  const base = h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
  return centiseconds ? `${base}.${pad(c)}` : base;
}

/** `H:MM:SS.mmm` (the hour always shown) or, with `hours: false` and under an hour,
 *  `M:SS.mmm`: video times, which step by frames rather than centiseconds. */
export function formatMillis(secs: number, { hours = true } = {}): string {
  const millis = Math.round(Math.max(0, secs) * 1000);
  const h = Math.floor(millis / 3_600_000);
  const m = Math.floor(millis / 60_000) % 60;
  const s = Math.floor(millis / 1000) % 60;
  const ms = millis % 1000;
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  const tail = `${pad(s)}.${pad(ms, 3)}`;
  return hours || h > 0 ? `${h}:${pad(m)}:${tail}` : `${m}:${tail}`;
}

/** Reads a typed time: `H:MM:SS.mmm`, `M:SS.mmm` or plain seconds, with any fraction.
 *  Returns null for anything else. */
export function parseClock(text: string): number | null {
  const match = /^\s*(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!match) return null;
  const [, a, b, c] = match;
  const [h, m] = b !== undefined ? [Number(a), Number(b)] : [0, a !== undefined ? Number(a) : 0];
  const s = Number(c);
  if ((a !== undefined && (m >= 60 || s >= 60)) || (b === undefined && a !== undefined && s >= 60))
    return null;
  return h * 3600 + m * 60 + s;
}

/** `44.1 kHz`, `22.05 kHz`, `48 kHz`. */
export function formatSampleRate(hz: number): string {
  return `${Number((hz / 1000).toFixed(2))} kHz`;
}

/** `stereo` → `Stereo`. */
export function formatChannels(layout: string): string {
  return layout.charAt(0).toUpperCase() + layout.slice(1);
}

/** The file name at the end of a Windows or POSIX path. */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The folder part of a Windows or POSIX path. */
export function dirName(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return index > 0 ? path.slice(0, index) : path;
}

/** A file size in decimal units: `512 bytes`, `48.2 kB`, `182.4 MB`, `1.5 GB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${Math.max(0, Math.round(bytes))} bytes`;
  const units = ["kB", "MB", "GB", "TB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.95 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}
