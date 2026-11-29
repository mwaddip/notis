// NODE_INTERFACE → Net Integration → "The node stops its networking before it exits"

import { describe, it, expect } from 'vitest';
import { makeShutdownHandler, type ShutdownDeps } from '../src/shutdown.js';

interface Fakes {
  log: string[];
  deps: ShutdownDeps;
  resolveNet(): void;
  rejectNet(err: unknown): void;
}

interface FakeOpts {
  closeDbThrows?: Error;
  emitShuttingDownThrows?: Error;
  stopBlockCreatorThrows?: Error;
  closeServersThrows?: Error;
}

function makeFakes(opts: FakeOpts = {}): Fakes {
  const log: string[] = [];
  let resolve: (() => void) | null = null;
  let reject: ((err: unknown) => void) | null = null;
  const deps: ShutdownDeps = {
    emitSignalReceived: (signal) => { log.push(`emitSignalReceived:${signal}`); },
    stopBlockCreator: () => {
      log.push('stopBlockCreator');
      if (opts.stopBlockCreatorThrows) throw opts.stopBlockCreatorThrows;
    },
    closeServers: () => {
      log.push('closeServers');
      if (opts.closeServersThrows) throw opts.closeServersThrows;
    },
    stopNet: () => {
      log.push('stopNet');
      return new Promise<void>((res, rej) => { resolve = res; reject = rej; });
    },
    closeDb: () => {
      log.push('closeDb');
      if (opts.closeDbThrows) throw opts.closeDbThrows;
    },
    emitShuttingDown: (signal) => {
      log.push(`emitShuttingDown:${signal}`);
      if (opts.emitShuttingDownThrows) throw opts.emitShuttingDownThrows;
    },
    warn: (line) => { log.push(`warn:${line}`); },
    exit: (code) => { log.push(`exit:${code}`); },
  };
  return {
    log,
    deps,
    resolveNet: () => {
      if (resolve === null) throw new Error('stopNet has not been called yet');
      resolve();
    },
    rejectNet: (err) => {
      if (reject === null) throw new Error('stopNet has not been called yet');
      reject(err);
    },
  };
}

// Drain pending microtasks so a .then() chain starts.
async function drain(): Promise<void> {
  await new Promise<void>((r) => { setImmediate(r); });
}

describe('NODE_INTERFACE → Net Integration → "The node stops its networking before it exits"', () => {
  it('the first SIGTERM emits, stops the block creator, closes servers and awaits stopNet, with no closeDb, emitShuttingDown or exit before stopNet settles', async () => {
    const fakes = makeFakes();
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'closeServers',
      'stopNet',
    ]);
  });

  it('once stopNet resolves, the first SIGTERM closes the store, emits shutting_down and exits 0, in that order', async () => {
    const fakes = makeFakes();
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log.slice(-1)[0]).toBe('stopNet');
    fakes.resolveNet();
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'closeServers',
      'stopNet',
      'closeDb',
      'emitShuttingDown:SIGTERM',
      'exit:0',
    ]);
  });

  it('a stopNet that rejects with Error("boom") becomes warn("Net stop error: Error: boom"), then closeDb, emitShuttingDown and exit 0', async () => {
    const fakes = makeFakes();
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log.slice(-1)[0]).toBe('stopNet');
    fakes.rejectNet(new Error('boom'));
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'closeServers',
      'stopNet',
      'warn:Net stop error: Error: boom',
      'closeDb',
      'emitShuttingDown:SIGTERM',
      'exit:0',
    ]);
  });

  it('a second SIGINT while the first SIGTERM is waiting on stopNet exits 1 at once, before stopNet settles', async () => {
    const fakes = makeFakes();
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'closeServers',
      'stopNet',
    ]);
    handler('SIGINT');
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'closeServers',
      'stopNet',
      'exit:1',
    ]);
  });

  it('a SIGINT alone runs the same sequence with SIGINT in both journal calls', async () => {
    const fakes = makeFakes();
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGINT');
    await drain();
    expect(fakes.log.slice(-1)[0]).toBe('stopNet');
    fakes.resolveNet();
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGINT',
      'stopBlockCreator',
      'closeServers',
      'stopNet',
      'closeDb',
      'emitShuttingDown:SIGINT',
      'exit:0',
    ]);
  });

  it('a closeDb that throws is logged — warn("Close db error: Error: db-fail") — and the node exits 1', async () => {
    const fakes = makeFakes({ closeDbThrows: new Error('db-fail') });
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log.slice(-1)[0]).toBe('stopNet');
    fakes.resolveNet();
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'closeServers',
      'stopNet',
      'closeDb',
      'warn:Close db error: Error: db-fail',
      'emitShuttingDown:SIGTERM',
      'exit:1',
    ]);
  });

  it('an emitShuttingDown that throws exits 1 — the only exit call, after one journal emit', async () => {
    const fakes = makeFakes({ emitShuttingDownThrows: new Error('emit-fail') });
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log.slice(-1)[0]).toBe('stopNet');
    fakes.resolveNet();
    await drain();
    expect(fakes.log.filter((l) => l.startsWith('exit:'))).toEqual(['exit:1']);
    expect(fakes.log.filter((l) => l.startsWith('emitShuttingDown:'))).toEqual(['emitShuttingDown:SIGTERM']);
  });

  it('a stopBlockCreator that throws is logged, stopNet is still awaited, closeDb and emitShuttingDown run, and the node exits 1', async () => {
    const fakes = makeFakes({ stopBlockCreatorThrows: new Error('bc-fail') });
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log.slice(-1)[0]).toBe('stopNet');
    fakes.resolveNet();
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'warn:Stop block creator error: Error: bc-fail',
      'closeServers',
      'stopNet',
      'closeDb',
      'emitShuttingDown:SIGTERM',
      'exit:1',
    ]);
  });

  it('a closeServers that throws is logged, stopNet is still awaited, closeDb and emitShuttingDown run, and the node exits 1', async () => {
    const fakes = makeFakes({ closeServersThrows: new Error('srv-fail') });
    const handler = makeShutdownHandler(fakes.deps);
    handler('SIGTERM');
    await drain();
    expect(fakes.log.slice(-1)[0]).toBe('stopNet');
    fakes.resolveNet();
    await drain();
    expect(fakes.log).toEqual([
      'emitSignalReceived:SIGTERM',
      'stopBlockCreator',
      'closeServers',
      'warn:Close servers error: Error: srv-fail',
      'stopNet',
      'closeDb',
      'emitShuttingDown:SIGTERM',
      'exit:1',
    ]);
  });
});
