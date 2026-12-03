// Least-recently-used cap on live server views. Opening a server touches it; when more
// than `max` are live, the least recently used ones are returned for unloading. The one
// just touched is never evicted. An unloaded server reloads when it is opened again.

export class LiveViewCap {
  readonly max: number;
  #order: string[] = []; // least recent first

  constructor(max: number) {
    if (!Number.isInteger(max) || max < 1) throw new Error(`max must be a positive integer, got ${max}`);
    this.max = max;
  }

  /** Mark `id` most recently used; returns the ids to unload, least recent first. */
  touch(id: string): string[] {
    this.#order = this.#order.filter((x) => x !== id);
    this.#order.push(id);
    const evicted: string[] = [];
    while (this.#order.length > this.max) evicted.push(this.#order.shift() as string);
    return evicted;
  }

  delete(id: string): void {
    this.#order = this.#order.filter((x) => x !== id);
  }

  has(id: string): boolean {
    return this.#order.includes(id);
  }

  /** Live ids, least recent first. */
  list(): string[] {
    return [...this.#order];
  }
}
