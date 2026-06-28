export interface ScheduledTask {
  name: string;
  intervalMs: number;
  run: () => Promise<void>;
}

export interface SchedulerLogger {
  info: (message: string) => void;
  error: (message: string, error?: unknown) => void;
}

const consoleLogger: SchedulerLogger = {
  info: (message) => console.log(message),
  error: (message, error) => console.error(message, error),
};

/**
 * Run each task immediately, then on its interval. Returns a stop function that
 * clears all timers. Task failures are logged and never crash the loop.
 */
export function startScheduler(
  tasks: readonly ScheduledTask[],
  logger: SchedulerLogger = consoleLogger,
): () => void {
  const timers: ReturnType<typeof setInterval>[] = [];
  for (const task of tasks) {
    const tick = (): void => {
      task.run().catch((error) => logger.error(`[worker] task "${task.name}" failed`, error));
    };
    tick();
    timers.push(setInterval(tick, task.intervalMs));
  }
  return () => {
    for (const timer of timers) clearInterval(timer);
  };
}
