export declare const NAME: 's11';
export declare function describe(): string[];
export declare function addressInPool(addr: string, pool: string): boolean;
export declare function expandIpv6(text: string): Uint8Array;
export declare function parseDigShortAaaa(stdout: string | Buffer): string | null;
export declare function firstContactMultiaddrFromIdentity(
  identity: unknown,
  poolAddr: string,
  webrtcPort: number,
): string;
export declare function pickSocatPid(psOutput: string, device: string): number | null;
export declare function applyFaults(log: unknown, topology: unknown): void;
export declare function tcpDialIpv6(
  ns: string,
  addr: string,
  port: number,
  options: { user: string; timeoutMs?: number },
): { failed: boolean; reason: 'refused' | 'timed-out' | 'ok' };
export declare function run(ctx: { dryRun: boolean; topology: unknown; [k: string]: unknown }): Promise<{
  scenario: string;
  startedAt: number;
  endedAt: number;
  steps: Array<{ name: string; verdict: 'PASS' | 'FAIL' | 'skipped'; measurement: unknown; timeMs?: number }>;
  faults: string[];
}>;
