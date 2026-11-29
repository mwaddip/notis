// NODE_INTERFACE → Net Integration → "The node stops its networking before it exits"
// (JOURNAL_EVENTS → shutdown_signal_received, JOURNAL_EVENTS → server_shutting_down)

export interface ShutdownDeps {
  emitSignalReceived(signal: string): void;
  stopBlockCreator(): void;
  closeServers(): void;
  stopNet(): Promise<void>;
  closeDb(): void;
  emitShuttingDown(signal: string): void;
  warn(line: string): void;
  exit(code: number): void;
}

export function makeShutdownHandler(
  deps: ShutdownDeps,
): (signal: 'SIGTERM' | 'SIGINT') => void {
  let signaled = false;
  return (signal) => {
    if (signaled) {
      deps.exit(1);
      return;
    }
    signaled = true;
    let code = 0;
    try {
      deps.emitSignalReceived(signal);
    } catch (err) {
      deps.warn(`Emit shutdown_signal_received error: ${String(err)}`);
      code = 1;
    }
    try {
      deps.stopBlockCreator();
    } catch (err) {
      deps.warn(`Stop block creator error: ${String(err)}`);
      code = 1;
    }
    try {
      deps.closeServers();
    } catch (err) {
      deps.warn(`Close servers error: ${String(err)}`);
      code = 1;
    }
    deps.stopNet().then(
      () => { runClose(signal, deps, code); },
      (err: unknown) => {
        deps.warn(`Net stop error: ${String(err)}`);
        runClose(signal, deps, code);
      },
    );
  };
}

// Runs closeDb and emitShuttingDown, then calls exit exactly once. A throw
// from either, or one carried in from the steps before stopNet, is logged and
// the exit follows with code 1; otherwise it exits 0. The exit follows
// whatever the teardown does.
function runClose(signal: string, deps: ShutdownDeps, priorCode: number): void {
  let code = priorCode;
  try {
    deps.closeDb();
  } catch (err) {
    deps.warn(`Close db error: ${String(err)}`);
    code = 1;
  }
  try {
    deps.emitShuttingDown(signal);
  } catch (err) {
    deps.warn(`Emit shutting_down error: ${String(err)}`);
    code = 1;
  }
  deps.exit(code);
}
