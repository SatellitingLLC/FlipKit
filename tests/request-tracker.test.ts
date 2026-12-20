import { describe, expect, it } from "vitest";
import { createRequestTracker } from "@/features/inventory/request-tracker";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("request tracker", () => {
  it("ignores stale responses that resolve out of order", async () => {
    const tracker = createRequestTracker();
    const applied: string[] = [];
    const first = deferred<string>();
    const second = deferred<string>();

    const run = async (token: number, request: Promise<string>) => {
      const value = await request;
      if (tracker.isLatest(token)) applied.push(value);
    };

    const firstToken = tracker.next();
    const secondToken = tracker.next();
    const firstRun = run(firstToken, first.promise);
    const secondRun = run(secondToken, second.promise);

    second.resolve("newer");
    await secondRun;
    first.resolve("older");
    await firstRun;

    expect(applied).toEqual(["newer"]);
    expect(tracker.isLatest(firstToken)).toBe(false);
    expect(tracker.isLatest(secondToken)).toBe(true);
  });

  it("invalidates in-flight requests on cleanup", async () => {
    const tracker = createRequestTracker();
    const token = tracker.next();
    tracker.invalidate();
    expect(tracker.isLatest(token)).toBe(false);
    const next = tracker.next();
    expect(tracker.isLatest(next)).toBe(true);
  });
});
