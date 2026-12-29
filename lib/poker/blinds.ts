// WSOP 2021 Event 48, round one, scaled to a 1/2 start. Continue the
// later rounds' progression up to the largest possible six-seat chip pool.
// https://www.wsop.com/pdfs/structuresheets/structure_4865_19776.pdf
export const bigBlinds = [
  2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 25, 30, 40, 60,
  80, 100, 120, 150, 200, 250, 300, 400, 600, 800, 1000,
  1200, 1500, 2000, 2500, 3000, 4000, 6000,
];

export function smallBlind(big: number) {
  return big === 25 ? 10 : Math.ceil(big / 2);
}

export function levelAt(started: number, minutes: number, now: number) {
  const elapsed = Math.floor((now - started) / (minutes * 60_000));
  return Math.min(1 + Math.max(0, elapsed), bigBlinds.length);
}
