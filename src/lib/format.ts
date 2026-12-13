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
