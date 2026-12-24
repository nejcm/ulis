export function throwIfAborted(signal?: AbortSignal, cause?: unknown): void {
  if (signal?.aborted) throw new Error("Install stopped by user.", { cause });
}

export interface InterruptGuard {
  readonly signal: AbortSignal | undefined;
  track<T>(work: () => Promise<T>): Promise<T>;
  onCleanup(cleanup: () => void): void;
  release(): void;
}

// Not SIGABRT, SIGBUS or SIGPIPE: handling those in JS would keep an unsound process running.
const TERMINATION_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"] as const;

export function createInterruptGuard(
  active: boolean,
  handleInterrupt?: (signal: (typeof TERMINATION_SIGNALS)[number]) => void,
): InterruptGuard {
  const controller = active ? new AbortController() : undefined;
  const cleanups: (() => void)[] = [];
  let inFlight = 0;
  let interrupted = false;

  const runCleanups = () => {
    while (cleanups.length > 0) {
      try {
        cleanups.pop()!();
      } catch {
        // Removal can throw (EBUSY on Windows); that must not strand the cleanups still on the stack.
      }
    }
  };

  const offInterrupt = () => {
    for (const signal of TERMINATION_SIGNALS) process.off(signal, onInterrupt);
  };

  const onInterrupt = (signal: (typeof TERMINATION_SIGNALS)[number]) => {
    if (handleInterrupt) {
      handleInterrupt(signal);
      return;
    }
    if (controller && inFlight > 0 && !controller.signal.aborted) {
      controller.abort();
      interrupted = true;
      return;
    }
    // A second press must always stop: otherwise only SIGKILL ends the process while a clone hangs.
    interrupted = false; // The exit happens here, so `release` must not repeat it.
    runCleanups();
    offInterrupt();
    __test.exitOnInterrupt();
  };
  if (controller) for (const signal of TERMINATION_SIGNALS) process.on(signal, onInterrupt);

  return {
    signal: controller?.signal,
    async track(work) {
      inFlight += 1;
      try {
        return await work();
      } finally {
        inFlight -= 1;
      }
    },
    onCleanup(cleanup) {
      cleanups.push(cleanup);
    },
    release() {
      // Delete first, deregister second: a Ctrl-C in between must still reach this handler.
      try {
        runCleanups();
      } finally {
        if (controller) offInterrupt();
        if (interrupted) __test.exitOnInterrupt();
      }
    },
  };
}

// The installers are synchronous, so only a macrotask turn lets a queued signal handler run.
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolveYield) => {
    setImmediate(resolveYield);
  });
}

export const __test = {
  exitOnInterrupt: (): void => {
    process.kill(process.pid, "SIGINT");
  },
};
