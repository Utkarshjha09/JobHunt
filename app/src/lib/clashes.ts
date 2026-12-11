import type { EventItem } from "./api";

const MIN = 60_000;
const PRIORITY: Record<string, number> = { high: 3, medium: 2, low: 1 };
const KIND_WEIGHT: Record<string, number> = { interview: 4, assessment: 3, quiz: 2, class: 1, deadline: 0 };

export const startOf = (e: EventItem) => new Date(e.startsAt).getTime();
/** Events without an end time are treated as an hour long. */
export const endOf = (e: EventItem) => (e.endsAt ? new Date(e.endsAt).getTime() : startOf(e) + 60 * MIN);

export type Clash = {
  id: string;
  /** The one to keep: higher priority, then interviews before tests before classes. */
  keep: EventItem;
  /** The one to move. */
  move: EventItem;
  overlapStart: number;
  overlapMinutes: number;
};

function rank(e: EventItem) {
  return (PRIORITY[e.priority] ?? 1) * 10 + (KIND_WEIGHT[e.kind] ?? 0);
}

/** Finds pairs of events whose times overlap. Deadlines are a moment, not a block, so they never clash. */
export function findClashes(events: EventItem[]): Clash[] {
  const blocks = events.filter((e) => e.kind !== "deadline" && endOf(e) > Date.now()).sort((a, b) => startOf(a) - startOf(b));
  const out: Clash[] = [];
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i];
      const b = blocks[j];
      if (startOf(b) >= endOf(a)) break;
      const overlapStart = Math.max(startOf(a), startOf(b));
      const overlapEnd = Math.min(endOf(a), endOf(b));
      const [keep, move] = rank(a) >= rank(b) ? [a, b] : [b, a];
      out.push({ id: `${a.id}_${b.id}`, keep, move, overlapStart, overlapMinutes: Math.round((overlapEnd - overlapStart) / MIN) });
    }
  }
  return out;
}

/** Earliest half-hour slot the same day (9 AM–9 PM) that leaves 15 minutes around everything else. */
export function nextFreeSlot(target: EventItem, all: EventItem[]): Date | null {
  const length = endOf(target) - startOf(target);
  const day = new Date(target.startsAt);
  const others = all.filter((e) => e.id !== target.id && e.kind !== "deadline" && new Date(e.startsAt).toDateString() === day.toDateString());
  const buffer = 15 * MIN;
  const dayStart = new Date(day);
  dayStart.setHours(9, 0, 0, 0);
  const dayEnd = new Date(day);
  dayEnd.setHours(21, 0, 0, 0);
  const candidates: number[] = [];
  for (let t = startOf(target) + 30 * MIN; t + length <= dayEnd.getTime(); t += 30 * MIN) candidates.push(t);
  for (let t = dayStart.getTime(); t < startOf(target); t += 30 * MIN) candidates.push(t);
  for (const t of candidates) {
    if (t < Date.now()) continue;
    const free = others.every((o) => t + length <= startOf(o) - buffer || t >= endOf(o) + buffer);
    if (free) return new Date(t);
  }
  return null;
}
