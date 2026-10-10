export function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const onAbort = () => { cleanup(); reject(new DOMException('Search cancelled', 'AbortError')); };
    // Observe the task even if already cancelled, so a later transport rejection
    // cannot become an unhandled rejection.
    task.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

// One pending search per field. An older request can never change the current
// suggestions, including after selection, clearing the field or unmounting.
export class LatestSuggestionSearch<T> {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private controller: AbortController | null = null;
  private version = 0;

  constructor(private callbacks: {
    fetch: (text: string, signal: AbortSignal) => Promise<T>;
    result: (result: T) => void;
    loading: (loading: boolean) => void;
    error: () => void;
    settled: () => void;
  }, private debounceMs = 400, private timeoutMs = 4000) {}

  cancel() {
    this.version += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.controller?.abort();
    this.controller = null;
    this.callbacks.loading(false);
  }

  schedule(text: string) {
    this.cancel();
    const version = this.version;
    this.timer = setTimeout(async () => {
      this.timer = null;
      const controller = new AbortController();
      this.controller = controller;
      const deadline = setTimeout(() => controller.abort(), this.timeoutMs);
      this.callbacks.loading(true);
      try {
        const result = await abortable(this.callbacks.fetch(text, controller.signal), controller.signal);
        if (version === this.version) this.callbacks.result(result);
      } catch {
        if (version === this.version) this.callbacks.error();
      } finally {
        clearTimeout(deadline);
        if (version === this.version) {
          this.controller = null;
          this.callbacks.loading(false);
          this.callbacks.settled();
        }
      }
    }, this.debounceMs);
  }
}
