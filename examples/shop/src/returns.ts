const DAY = 24 * 60 * 60 * 1000;

// BR-04: return window, counted from delivery
export function canReturn(deliveredAt: Date, now = new Date()): boolean {
  return now.getTime() - deliveredAt.getTime() <= 30 * DAY;
}
