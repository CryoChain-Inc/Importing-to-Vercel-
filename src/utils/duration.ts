export function hoursLabel(n: number): string {
  return n === 1 ? '1 hour' : `${n} hours`;
}

/** Time left of the booked hours in plain words ("3 hours 28 mins left"), or how far over once they run out. */
export function remainingLabel(startedAt: string, bookedHours: number, now = Date.now()): string {
  const start = new Date(startedAt).getTime();
  if (!Number.isFinite(start) || !(bookedHours > 0)) return '';
  const left = Math.round((start + bookedHours * 3600000 - now) / 60000);
  const mins = Math.abs(left);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const parts = [
    h > 0 ? (h === 1 ? '1 hour' : `${h} hours`) : null,
    m > 0 || h === 0 ? (m === 1 ? '1 min' : `${m} mins`) : null,
  ].filter(Boolean);
  return left >= 0 ? `${parts.join(' ')} left` : `Over by ${parts.join(' ')}`;
}

/** Elapsed trip time from start until end (or now while the trip is running). */
export function elapsedLabel(startedAt: string, endedAt?: string | null, now = Date.now()): string {
  const start = new Date(startedAt).getTime();
  const end = endedAt ? new Date(endedAt).getTime() : now;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '0 min';
  const mins = Math.floor((end - start) / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}
