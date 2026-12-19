/**
 * Tracks monotonically increasing request tokens so hooks can ignore stale
 * responses that resolve out of order.
 */
export type RequestTracker = {
  next(): number;
  isLatest(token: number): boolean;
  invalidate(): void;
};

export function createRequestTracker(): RequestTracker {
  let latest = 0;
  return {
    next() {
      latest += 1;
      return latest;
    },
    isLatest(token: number) {
      return token === latest;
    },
    invalidate() {
      latest += 1;
    },
  };
}
