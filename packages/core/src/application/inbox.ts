/**
 * Messages the user sends to a running run, read by its runtime in order. Reading waits for the
 * next message; it ends once the inbox is closed (the run ended) and every message was read.
 */
export class Inbox implements AsyncIterable<string> {
  private readonly queued: string[] = [];
  private waiting: ((result: IteratorResult<string>) => void) | null = null;
  private closed = false;

  push(text: string): void {
    if (this.closed) return;
    if (this.waiting) {
      const wake = this.waiting;
      this.waiting = null;
      wake({ value: text, done: false });
    } else {
      this.queued.push(text);
    }
  }

  close(): void {
    this.closed = true;
    this.waiting?.({ value: undefined, done: true });
    this.waiting = null;
  }

  [Symbol.asyncIterator](): AsyncIterator<string> {
    return {
      next: (): Promise<IteratorResult<string>> => {
        const text = this.queued.shift();
        if (text !== undefined) return Promise.resolve({ value: text, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => { this.waiting = resolve; });
      },
    };
  }
}
