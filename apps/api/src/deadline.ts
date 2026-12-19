/**
 * Settles with `promise`, or rejects as soon as the deadline passes or the
 * signal aborts. Use it for work that cannot be cancelled itself, such as an OS
 * hostname lookup. The timer and abort listener never outlive the result.
 */
export function withDeadline<T>(promise: Promise<T>, label: string, timeoutMs: number, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => { cleanup(); reject(new Error(`${label} cancelled`)); };
    const timer = setTimeout(() => { cleanup(); reject(new Error(`${label} timed out`)); }, timeoutMs);
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    promise.then(
      (value) => { cleanup(); resolve(value); },
      (error) => { cleanup(); reject(error); },
    );
  });
}
