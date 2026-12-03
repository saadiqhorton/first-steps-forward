/** At most `max` events per `windowMs` for each key; the rest are refused. */
export class RateLimiter {
  readonly #hits = new Map<string | number, number[]>();
  readonly max: number;
  readonly windowMs: number;
  readonly now: () => number;

  constructor(max: number, windowMs: number, now: () => number = Date.now) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
  }

  allow(key: string | number): boolean {
    const t = this.now();
    const recent = (this.#hits.get(key) ?? []).filter((at) => t - at < this.windowMs);
    if (recent.length >= this.max) {
      this.#hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.#hits.set(key, recent);
    return true;
  }

  forget(key: string | number): void {
    this.#hits.delete(key);
  }
}
