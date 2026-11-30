export declare const NAME: 's12';
export declare function describe(): string[];
export declare function webrtcDirectAddrsOf(multiaddrs: readonly string[] | unknown): string[];
export declare function relayAddrsOf(multiaddrs: readonly string[] | unknown): string[];
export declare function fipsAddrOf(multiaddrs: readonly string[] | unknown): string | null;
export declare function applyFaults(log: unknown, topology: unknown): void;
export declare function run(ctx: { dryRun: boolean; topology: unknown; [k: string]: unknown }): Promise<{
  scenario: string;
  startedAt: number;
  endedAt: number;
  steps: Array<{ name: string; verdict: 'PASS' | 'FAIL' | 'skipped'; measurement: unknown; timeMs?: number }>;
  faults: string[];
}>;
