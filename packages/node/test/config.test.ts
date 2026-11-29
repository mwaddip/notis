import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  NETWORK_PROFILES,
  MAGIC_MAINNET,
  MAGIC_TESTNET,
  MAGIC_DEVNET,
  TREE_KEY_LENGTH,
  CREDIT_INITIAL_REWARD,
  CREDIT_REWARD_REDUCTION,
  MAX_BLOCK_BODY_BYTES,
  ORDERING_BLOCK_POW_TARGET_FLOOR,
} from '@dagsocial/types';

const TEST_KEYS = [
  'PORT',
  'ADMIN_PORT',
  'DB_PATH',
  'BLOCK_BODY_BUDGET_BYTES',
  'MAX_MEMPOOL_ENTRIES',
  'MAX_PEERS',
  'MAX_READERS',
  'MIN_PEERS',
  'PEER_DB_CAP',
  'OUTBOUND_REDIAL_COOLDOWN_MS',
  'PENALTY_SCORE_THRESHOLD',
  'TEMPORAL_BAN_DURATION_MS',
  'PENALTY_DECAY_INTERVAL_MS',
  'SYNC_REQUEST_TIMEOUT_MS',
  'NETWORK_TYPE',
  'MINING_SECRET',
  'NODE_ROLE',
  'BOOTSTRAP_PEERS',
  'NODE_KEY_PATH',
  // NODE_INTERFACE → Configuration — the `MESH_*` rows.
  'MESH_ROLE',
  'MESH_LISTEN',
  'MESH_ANNOUNCE',
  'MESH_STUN',
  'MESH_STUN_SERVERS',
  'MESH_WSS',
  'MESH_ACME_DIRECTORY',
  'MESH_ACME_CHALLENGE_PORT',
  // NODE_INTERFACE → Configuration — the `FIPS_*` rows.
  'FIPS_PUBLIC',
  'FIPS_IPV6',
  'FIPS_PUBLIC_PEERS',
  'FIPS_UDP_LISTEN',
  // Dead: consensus values are selected by NETWORK_TYPE, never set
  // individually. Section 7 sets these to prove they are ignored.
  //
  // ⚠ These are ENVIRONMENT VARIABLE names, and an entry does not track the
  // constant a live read of it once reached — `CREDIT_TREASURY_PCT` is the
  // string an operator may still carry in a `.env`, which is the only thing
  // that makes asserting it inert worth anything. Renaming one to follow a
  // constant leaves the guard pointed at a variable nobody has ever set.
  'ORDERING_BLOCK_POW_TARGET_BITS',
  'KARMA_DECAY_INTERVAL_BLOCKS',
  'KARMA_STALE_THRESHOLD_BLOCKS',
  'KARMA_DECAY_AMOUNT',
  'KARMA_MINIMUM',
  'CREDIT_TREASURY_PCT',
  'CREDIT_INITIAL_REWARD',
  'TREASURY_PUBKEY',
  'AVL_KEY_LENGTH',
  'MAX_PROOF_HISTORY',
  'PROOF_RETENTION_BLOCKS',
  'PROOF_RETENTION_BYTES',
  'PROOF_WINDOW_BLOCKS',
  'PROOF_WINDOW_NODES',
];

function clearTestEnv() {
  for (const key of TEST_KEYS) {
    delete process.env[key];
  }
}

describe('config', () => {
  beforeEach(() => {
    vi.resetModules();
    // `resetModules` drops the module registry but not the mock registry, so a
    // `vi.doMock('@dagsocial/types', …)` registered by one section is still
    // installed for every test after it. Each section that wants a mocked
    // profile registers its own inside the test body, after this runs.
    vi.doUnmock('@dagsocial/types');
    clearTestEnv();
  });

  describe('1. defaults', () => {
    it('returns defaults when no env vars are set', async () => {
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(cfg.port).toBe(3000);
      expect(cfg.dbPath).toBe('dagsocial.db');
      expect(cfg.blockBodyBudgetBytes).toBe(MAX_BLOCK_BODY_BYTES);
      expect(cfg.maxMempoolEntries).toBe(10000);
      expect(cfg.networkType).toBe('testnet');
      // toEqual, not toBe: vi.resetModules() gives the dynamically imported
      // config a fresh @dagsocial/types instance, so table identity does not
      // hold across the boundary — structural equality is the assertion.
      expect(cfg.profile).toEqual(NETWORK_PROFILES.testnet);
      expect(cfg.miningSecret).toBe('');
    });
  });

  describe('2. env overrides (operational and local vars only)', () => {
    it('reads overrides from env vars', async () => {
      process.env['PORT'] = '8080';
      process.env['DB_PATH'] = '/tmp/test.db';
      process.env['BLOCK_BODY_BUDGET_BYTES'] = '500';
      process.env['MAX_MEMPOOL_ENTRIES'] = '25';
      process.env['NETWORK_TYPE'] = 'mainnet';
      process.env['MINING_SECRET'] = 'sekret';

      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(cfg.port).toBe(8080);
      expect(cfg.dbPath).toBe('/tmp/test.db');
      expect(cfg.blockBodyBudgetBytes).toBe(500);
      expect(cfg.maxMempoolEntries).toBe(25);
      expect(cfg.networkType).toBe('mainnet');
      expect(cfg.miningSecret).toBe('sekret');
    });
  });

  describe('3. numeric parsing', () => {
    it('parses numeric strings correctly', async () => {
      process.env['PORT'] = '3001';
      process.env['BLOCK_BODY_BUDGET_BYTES'] = '2000';

      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(typeof cfg.port).toBe('number');
      expect(cfg.port).toBe(3001);
      expect(cfg.blockBodyBudgetBytes).toBe(2000);
    });
  });

  describe('4. port is integer', () => {
    it('port is an integer', async () => {
      process.env['PORT'] = '3000';

      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(Number.isInteger(cfg.port)).toBe(true);
    });
  });

  // Each throwing case below has a control differing only in the guarded field.
  describe('5. mining auth fail-fast', () => {
    it('throws when a miner has no MINING_SECRET', async () => {
      // Import under a safe env so module-level `config` builds, then flip.
      const { loadConfig } = await import('../src/config.js');

      process.env['NODE_ROLE'] = 'miner';
      delete process.env['MINING_SECRET'];

      expect(() => loadConfig()).toThrow(/MINING_SECRET/);
    });

    it('throws when MINING_SECRET is whitespace only', async () => {
      const { loadConfig } = await import('../src/config.js');

      process.env['NODE_ROLE'] = 'miner';
      process.env['MINING_SECRET'] = '   ';

      expect(() => loadConfig()).toThrow(/MINING_SECRET/);
    });

    it('fails at startup: importing config with that env rejects', async () => {
      process.env['NODE_ROLE'] = 'miner';
      delete process.env['MINING_SECRET'];

      await expect(import('../src/config.js')).rejects.toThrow(/MINING_SECRET/);
    });

    it('control: same env with a secret loads', async () => {
      process.env['NODE_ROLE'] = 'miner';
      process.env['MINING_SECRET'] = 'sekret';

      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(cfg.miningSecret).toBe('sekret');
    });

    it('control: a server role loads without a secret', async () => {
      process.env['NODE_ROLE'] = 'server';

      const { loadConfig } = await import('../src/config.js');

      expect(() => loadConfig()).not.toThrow();
    });
  });

  // NETWORK_TYPE selects the whole consensus parameter table at once
  // (ARCHITECTURE → Network Identity). Two operators who agree on it cannot
  // differ on anything it selects; one who sets an unknown value gets a dead
  // node, not a default network.
  describe('6. network profile selection (P2-A)', () => {
    it('resolves the testnet profile by default', async () => {
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(cfg.networkType).toBe('testnet');
      expect(cfg.profile).toEqual(NETWORK_PROFILES.testnet);
      expect(cfg.profile.magic).toBe(MAGIC_TESTNET);
      // Baked literals, so this fails if testnet ever stops inheriting these
      // from mainnet. Both networks build them from the same constants, which
      // is what keeps profile-sourcing them a devnet-only consensus change.
      expect(cfg.vouchCooldownBlocks).toBe(60);
      expect(cfg.inviteProbationBlocks).toBe(43200);
      expect(cfg.creditMinerRewardDelay).toBe(1440);
      expect(cfg.creditFixedRateBlocks).toBe(1_051_200);
      expect(cfg.creditEpochBlocks).toBe(470_000);
      expect(cfg.creditEmissionTotal).toBe(422_640_000n * 10n ** 8n);
    });

    it('NETWORK_TYPE=devnet resolves the devnet profile and copies its values', async () => {
      process.env['NETWORK_TYPE'] = 'devnet';

      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(cfg.networkType).toBe('devnet');
      expect(cfg.profile).toEqual(NETWORK_PROFILES.devnet);
      expect(cfg.profile.magic).toBe(MAGIC_DEVNET);
      // The flat consensus fields are copies OF the profile, not parallel
      // reads: each must equal the devnet table entry, not testnet's.
      //
      // All nine discriminate, `orderingBlockPowTargetBits` included: devnet's
      // 3072 is below testnet's 5984 (TYPES_INTERFACE → Network profiles), so a
      // read sourced from the wrong profile fails here. The target is in units
      // of 1/256 of a bit.
      expect(cfg.orderingBlockPowTargetBits).toBe(3072);
      expect(cfg.karmaDecayIntervalBlocks).toBe(3);
      expect(cfg.karmaStaleThresholdBlocks).toBe(500);
      expect(cfg.vouchCooldownBlocks).toBe(3);
      expect(cfg.inviteProbationBlocks).toBe(540);
      expect(cfg.creditMinerRewardDelay).toBe(10);
      expect(cfg.creditFixedRateBlocks).toBe(1000);
      expect(cfg.creditEpochBlocks).toBe(400);
      expect(cfg.creditEmissionTotal).toBe(362_000n * 10n ** 8n);
    });

    // The flat fields above are only half the claim: a consumer that still
    // reads the module constant leaves them defined and unused. The block reward
    // is the one consumer reachable without a database, and the apply path of
    // nodes that never start a block creator computes it under the context of
    // the process config (`applyContextFrom(config)`), not the injected one.
    it('the emission schedule a consumer computes follows NETWORK_TYPE', async () => {
      process.env['NETWORK_TYPE'] = 'devnet';
      const { nodeRewardSchedule } = await import('./helpers.js');
      const computeBlockReward = await nodeRewardSchedule();

      // devnet's fixed-rate period ends at 1000, so 1001 is one epoch in.
      expect(computeBlockReward(1000)).toBe(CREDIT_INITIAL_REWARD);
      expect(computeBlockReward(1001)).toBe(
        CREDIT_INITIAL_REWARD - CREDIT_REWARD_REDUCTION,
      );
    });

    it('the same heights are still fixed-rate on testnet', async () => {
      process.env['NETWORK_TYPE'] = 'testnet';
      const { nodeRewardSchedule } = await import('./helpers.js');
      const computeBlockReward = await nodeRewardSchedule();

      expect(computeBlockReward(1001)).toBe(CREDIT_INITIAL_REWARD);
    });

    it('NETWORK_TYPE=mainnet resolves the mainnet profile', async () => {
      process.env['NETWORK_TYPE'] = 'mainnet';

      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(cfg.networkType).toBe('mainnet');
      expect(cfg.profile).toEqual(NETWORK_PROFILES.mainnet);
      expect(cfg.profile.magic).toBe(MAGIC_MAINNET);
    });

    it('throws for an unrecognised NETWORK_TYPE — never falls back', async () => {
      // Import under a safe env so module-level `config` builds, then flip.
      const { loadConfig } = await import('../src/config.js');

      process.env['NETWORK_TYPE'] = 'regtest';

      expect(() => loadConfig()).toThrow(/Unknown network type/);
    });

    it('fails at startup: importing config with a bad NETWORK_TYPE rejects', async () => {
      process.env['NETWORK_TYPE'] = 'regtest';

      await expect(import('../src/config.js')).rejects.toThrow(/Unknown network type/);
    });

    it('control: importing config with a known NETWORK_TYPE resolves', async () => {
      process.env['NETWORK_TYPE'] = 'devnet';

      const { config } = await import('../src/config.js');

      expect(config.networkType).toBe('devnet');
    });
  });

  // NODE_INTERFACE → Configuration removed all TEN of these from the
  // environment: five became network-profile fields, five became universal
  // constants in `@dagsocial/types`. Setting any of them must change nothing.
  // Expected values are baked literals rather than reads of the same constants,
  // so a silent constant change fails here too.
  //
  // ⚠ Nine are set below and seven are asserted. `CREDIT_INITIAL_REWARD` has no
  // matching `expect`; `CREDIT_TREASURY_PCT` has no `Config` field left to
  // assert against, since the coinbase's percentages are read straight from
  // `@dagsocial/types` and nothing plumbs them. Both are still set here, which
  // is what this section is for — the guard is that an operator's stale `.env`
  // changes nothing, and that holds whether or not a field survives to name.
  describe('7. consensus env reads are dead (P2-A)', () => {
    it('ignores every formerly-readable consensus variable', async () => {
      process.env['NETWORK_TYPE'] = 'testnet';
      process.env['ORDERING_BLOCK_POW_TARGET_BITS'] = '1';
      process.env['KARMA_DECAY_INTERVAL_BLOCKS'] = '1';
      process.env['KARMA_STALE_THRESHOLD_BLOCKS'] = '1';
      process.env['KARMA_DECAY_AMOUNT'] = '999';
      process.env['KARMA_MINIMUM'] = '999';
      process.env['CREDIT_TREASURY_PCT'] = '99';
      process.env['CREDIT_INITIAL_REWARD'] = '1';
      process.env['TREASURY_PUBKEY'] = 'ff'.repeat(32);
      process.env['AVL_KEY_LENGTH'] = '16';

      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      // 1/256-bit units, so 23.375 bits (VALIDATION_INTERFACE →
      // orderingPowTarget).
      expect(cfg.orderingBlockPowTargetBits).toBe(5984);
      expect(cfg.karmaDecayIntervalBlocks).toBe(1440);
      expect(cfg.karmaStaleThresholdBlocks).toBe(40320);
      expect(cfg.karmaDecayAmount).toBe(5n);
      expect(cfg.karmaMinimum).toBe(10n);
      expect(cfg.avlKeyLength).toBe(65);

      // `TREASURY_PUBKEY` has no `Config` field to assert against: the treasury
      // is a box no key can spend (ARCHITECTURE → Treasury), so no field on any
      // profile names it. Scanning the values is what catches a reintroduction
      // under **any** name — the guard here is that the variable reaches
      // nothing, which is a stronger claim than one named field ignoring it.
      expect(Object.values(cfg)).not.toContain('ff'.repeat(32));
    });
  });

  // TREE_KEY_LENGTH sets the shape of every stateRoot, so the authoritative
  // definition lives in @dagsocial/types (TYPES_INTERFACE → State format) and
  // config only plumbs it. Comparing the plumbed field against the import goes
  // red if config.ts regrows a local definition that diverges — section 7's
  // baked 65 cannot catch the converse drift (types moves, a stale local pin
  // keeps node at 65 and 65 === 65 still passes).
  describe('8. avlKeyLength originates in @dagsocial/types', () => {
    it('plumbs the TREE_KEY_LENGTH export, not a local definition', async () => {
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();

      expect(cfg.avlKeyLength).toBe(TREE_KEY_LENGTH);
    });
  });

  // NODE_INTERFACE → Configuration: the difficulty band is refused at load,
  // never clamped. Each comparison is negated so `NaN` refuses too.
  describe('9. ordering-block difficulty band', () => {
    function importWithBand(overrides: Record<string, unknown>) {
      vi.doMock('@dagsocial/types', async (importOriginal) => {
        const actual = await importOriginal<typeof import('@dagsocial/types')>();
        return {
          ...actual,
          profileFor: (networkType: string) => ({
            ...actual.profileFor(networkType as never),
            ...overrides,
          }),
        };
      });
      return import('../src/config.js');
    }

    it('refuses a floor below ORDERING_BLOCK_POW_TARGET_FLOOR', async () => {
      await expect(
        importWithBand({ orderingBlockPowTargetFloorBits: ORDERING_BLOCK_POW_TARGET_FLOOR - 1 }),
      ).rejects.toThrow(/below the ordering-block floor/i);
    });

    it('refuses an anchor below the floor', async () => {
      await expect(
        importWithBand({ orderingBlockPowTargetBits: ORDERING_BLOCK_POW_TARGET_FLOOR - 1 }),
      ).rejects.toThrow(/below floorBits/i);
    });

    it('refuses an anchor above the ceiling', async () => {
      await expect(
        importWithBand({
          orderingBlockPowTargetBits: 65537,
          orderingBlockPowTargetCeilingBits: 65536,
        }),
      ).rejects.toThrow(/below anchorBits/i);
    });

    it('refuses a ceiling above 65536', async () => {
      await expect(
        importWithBand({ orderingBlockPowTargetCeilingBits: 65537 }),
      ).rejects.toThrow(/exceeds 65536/i);
    });

    it('refuses a non-positive idealMs', async () => {
      await expect(
        importWithBand({ orderingBlockIdealMs: 0 }),
      ).rejects.toThrow(/not positive/i);
    });

    it('refuses NaN in each band field', async () => {
      await expect(importWithBand({ orderingBlockPowTargetFloorBits: NaN }))
        .rejects.toThrow(/below the ordering-block floor/i);
      vi.resetModules(); vi.doUnmock('@dagsocial/types');
      await expect(importWithBand({ orderingBlockPowTargetBits: NaN }))
        .rejects.toThrow(/below floorBits/i);
      vi.resetModules(); vi.doUnmock('@dagsocial/types');
      await expect(importWithBand({ orderingBlockPowTargetCeilingBits: NaN }))
        .rejects.toThrow(/below anchorBits/i);
      vi.resetModules(); vi.doUnmock('@dagsocial/types');
      await expect(importWithBand({ orderingBlockIdealMs: NaN }))
        .rejects.toThrow(/not positive/i);
    });

    it('accepts a profile sitting exactly on the floor', async () => {
      const { loadConfig } = await importWithBand({
        orderingBlockPowTargetFloorBits: ORDERING_BLOCK_POW_TARGET_FLOOR,
        orderingBlockPowTargetBits: ORDERING_BLOCK_POW_TARGET_FLOOR,
      });
      expect(loadConfig().orderingBlockPowTargetBits).toBe(
        ORDERING_BLOCK_POW_TARGET_FLOOR,
      );
    });

    it('copies the three schedule fields from the profile per network', async () => {
      // Devnet
      process.env['NETWORK_TYPE'] = 'devnet';
      const devMod = await import('../src/config.js');
      const dev = devMod.loadConfig();
      expect(dev.orderingBlockIdealMs).toBe(NETWORK_PROFILES.devnet.orderingBlockIdealMs);
      expect(dev.orderingBlockPowTargetFloorBits).toBe(NETWORK_PROFILES.devnet.orderingBlockPowTargetFloorBits);
      expect(dev.orderingBlockPowTargetCeilingBits).toBe(NETWORK_PROFILES.devnet.orderingBlockPowTargetCeilingBits);

      vi.resetModules(); vi.doUnmock('@dagsocial/types'); clearTestEnv();

      // Testnet
      process.env['NETWORK_TYPE'] = 'testnet';
      const testMod = await import('../src/config.js');
      const tn = testMod.loadConfig();
      expect(tn.orderingBlockIdealMs).toBe(NETWORK_PROFILES.testnet.orderingBlockIdealMs);
      expect(tn.orderingBlockPowTargetFloorBits).toBe(NETWORK_PROFILES.testnet.orderingBlockPowTargetFloorBits);
      expect(tn.orderingBlockPowTargetCeilingBits).toBe(NETWORK_PROFILES.testnet.orderingBlockPowTargetCeilingBits);

      // Devnet and testnet disagree on ceiling
      expect(dev.orderingBlockPowTargetCeilingBits).not.toBe(tn.orderingBlockPowTargetCeilingBits);
    });
  });

  // The genesis proof payload's domain. `Buffer.from(s, 'hex')` stops at the
  // first character pair outside the alphabet instead of failing, and `writeLp`
  // is total by sentinel rather than throwing, so a malformed payload moves the
  // genesis state root with nothing raised anywhere.
  describe('10. genesis proof payload fail-fast', () => {
    function importWithProofPayload(genesisProofPayload: string) {
      vi.doMock('@dagsocial/types', async (importOriginal) => {
        const actual = await importOriginal<typeof import('@dagsocial/types')>();
        return {
          ...actual,
          profileFor: (networkType: string) => ({
            ...actual.profileFor(networkType as never),
            genesisProofPayload,
          }),
        };
      });
      return import('../src/config.js');
    }

    it('accepts an even-length hex payload', async () => {
      const { loadConfig } = await importWithProofPayload('deadbeef');
      expect(loadConfig().profile.genesisProofPayload).toBe('deadbeef');
    });

    it('refuses an odd-length payload', async () => {
      await expect(importWithProofPayload('abc')).rejects.toThrow(/genesisProofPayload/);
    });

    it('refuses a non-hex payload', async () => {
      await expect(importWithProofPayload('zzzz')).rejects.toThrow(/genesisProofPayload/);
    });

    // ⚠ **The empty payload is the one that collapses two networks, and it is
    // the case a `*` quantifier admits.** testnet and devnet share the system
    // keypair and both box values, so their karma and credit boxes are
    // byte-identical and carry the same ids — the proof box is the entire
    // difference between their genesis states. An empty payload still encodes
    // cleanly, to the same bytes on both, so the two roots collide silently and
    // nothing downstream has anything left to tell them apart.
    it('refuses an empty payload', async () => {
      await expect(importWithProofPayload('')).rejects.toThrow(/genesisProofPayload/);
    });

    it('says why an empty payload is refused, not just that it is malformed', async () => {
      let message = '';
      try { await importWithProofPayload(''); } catch (err) { message = String(err); }
      expect(message).toMatch(/non-empty/i);
      expect(message).toMatch(/collapses/i);
    });

    // `network.test.ts` requires one or more hex pairs of the same profile
    // strings. Two guards on one rule must not disagree, and the fail-stop is
    // the one that must not be the permissive half.
    it('agrees with the profile table\'s own shape check', async () => {
      for (const profile of Object.values(NETWORK_PROFILES)) {
        expect(profile.genesisProofPayload, profile.networkType)
          .toMatch(/^([0-9a-f]{2})+$/);
      }
    });
  });

  // `checkpointProver` prunes AVL versions below `height - maxProofHistory`;
  // a switch reverts up to `maxReorgDepth` blocks and its fork point can sit at
  // height 0. A `MAX_PROOF_HISTORY` under that depth prunes inside the window a
  // switch still reverts within. Devnet's profile carries `maxReorgDepth: 40`.
  describe('11. proof history covers the reorg depth', () => {
    // devnet maxReorgDepth (vitest.config.ts pins NETWORK_TYPE=devnet)
    const devnetReorgDepth = NETWORK_PROFILES.devnet.maxReorgDepth;

    // The helper names the reorg-depth floor, so `PROOF_WINDOW_BLOCKS` is set
    // to `0` — the proof-window bound (`PROOF_WINDOW_BLOCKS <=
    // MAX_PROOF_HISTORY`) clears whatever history value this test tries,
    // leaving the reorg-depth check as the one gate the assertion names.
    function importWithProofHistory(value: string) {
      process.env['MAX_PROOF_HISTORY'] = value;
      process.env['NETWORK_TYPE'] = 'devnet';
      process.env['PROOF_WINDOW_BLOCKS'] = '0';
      return import('../src/config.js');
    }

    it('refuses a MAX_PROOF_HISTORY below the profile maxReorgDepth', async () => {
      await expect(
        importWithProofHistory(String(devnetReorgDepth - 1)),
      ).rejects.toThrow(/below maxReorgDepth/);
    });

    // The depth itself is admissible — the walk's deepest answer is exactly
    // the oldest version retained — so the comparison is `<` and not `<=`.
    it('accepts a MAX_PROOF_HISTORY sitting exactly on maxReorgDepth', async () => {
      const { loadConfig } = await importWithProofHistory(String(devnetReorgDepth));
      expect(loadConfig().maxProofHistory).toBe(devnetReorgDepth);
    });

    // The one reader catches a non-numeric value before the comparison, so
    // the throw names the setting rather than the comparison.
    it('refuses a non-numeric MAX_PROOF_HISTORY', async () => {
      await expect(importWithProofHistory('later')).rejects.toThrow(
        /MAX_PROOF_HISTORY/,
      );
    });

    it('says which two numbers are out of order', async () => {
      let message = '';
      try { await importWithProofHistory('0'); } catch (err) { message = String(err); }
      expect(message).toMatch(/MAX_PROOF_HISTORY/);
      expect(message).toMatch(/maxReorgDepth/);
    });

    // The shipped default must not be one env var away from the refusal.
    it('the default clears the depth', async () => {
      delete process.env['MAX_PROOF_HISTORY'];
      process.env['NETWORK_TYPE'] = 'devnet';
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().maxProofHistory).toBeGreaterThanOrEqual(devnetReorgDepth);
    });
  });

  describe('11b. maxReorgDepth from the profile is validated', () => {
    function importWithReorgDepth(depth: number) {
      vi.doMock('@dagsocial/types', async (importOriginal) => {
        const actual = await importOriginal<typeof import('@dagsocial/types')>();
        return {
          ...actual,
          profileFor: (networkType: string) => ({
            ...actual.profileFor(networkType as never),
            maxReorgDepth: depth,
          }),
        };
      });
      return import('../src/config.js');
    }

    it('refuses a profile whose maxReorgDepth is 0', async () => {
      await expect(importWithReorgDepth(0)).rejects.toThrow(
        /not a positive safe integer/,
      );
    });

    it('refuses a profile whose maxReorgDepth is NaN', async () => {
      await expect(importWithReorgDepth(NaN)).rejects.toThrow(
        /not a positive safe integer/,
      );
    });

    it('refuses a profile whose maxReorgDepth is 2**53', async () => {
      await expect(importWithReorgDepth(2 ** 53)).rejects.toThrow(
        /not a positive safe integer/,
      );
    });

    it('reads maxReorgDepth from the devnet profile (40)', async () => {
      process.env['NETWORK_TYPE'] = 'devnet';
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().maxReorgDepth).toBe(40);
    });
  });

  describe('12. block body budget is clamped to the consensus bound', () => {
    function importWithBudget(value: string) {
      process.env['BLOCK_BODY_BUDGET_BYTES'] = value;
      return import('../src/config.js');
    }

    // A node cannot raise its own consensus bound: above the ceiling, the ask
    // is read as "as much as the rules allow" rather than refused, because that
    // is the one legal value it names.
    it('clamps a budget above MAX_BLOCK_BODY_BYTES', async () => {
      const { loadConfig } = await importWithBudget(String(MAX_BLOCK_BODY_BYTES + 1));
      expect(loadConfig().blockBodyBudgetBytes).toBe(MAX_BLOCK_BODY_BYTES);
    });

    // The bound itself is admissible — the clamp is `min`, not `<`.
    it('honours a budget sitting exactly on MAX_BLOCK_BODY_BYTES', async () => {
      const { loadConfig } = await importWithBudget(String(MAX_BLOCK_BODY_BYTES));
      expect(loadConfig().blockBodyBudgetBytes).toBe(MAX_BLOCK_BODY_BYTES);
    });

    it('honours a smaller budget — a miner may publish smaller blocks', async () => {
      const { loadConfig } = await importWithBudget('64000');
      expect(loadConfig().blockBodyBudgetBytes).toBe(64_000);
    });

    // Refused rather than clamped or defaulted: `parseInt` answers `NaN`, every
    // comparison against it is false, and a budget nothing fits inside builds
    // empty blocks for as long as the node runs.
    it('refuses a non-numeric budget', async () => {
      await expect(importWithBudget('plenty')).rejects.toThrow(
        /BLOCK_BODY_BUDGET_BYTES/,
      );
    });

    it('refuses a zero or negative budget', async () => {
      await expect(importWithBudget('0')).rejects.toThrow(/BLOCK_BODY_BUDGET_BYTES/);
      vi.resetModules();
      await expect(importWithBudget('-1')).rejects.toThrow(/BLOCK_BODY_BUDGET_BYTES/);
    });
  });
  describe('13. the invite caps and the faucet identity reach config', () => {
    // The absence of a faucet identity IS mainnet's gate — no second boolean
    // states the same fact, so this is the whole of it.
    it('mainnet carries no faucet identity', async () => {
      process.env['NETWORK_TYPE'] = 'mainnet';
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().faucetPublicKey).toBeUndefined();
    });

    // Copies OF the profile, not parallel reads — the same claim section 6
    // makes about the nine consensus fields, extended to the three this unit
    // adds. testnet and devnet disagree on both caps, so a read sourced from
    // the wrong profile fails here.
    it('testnet copies its caps and its faucet key from the profile', async () => {
      process.env['NETWORK_TYPE'] = 'testnet';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      expect(cfg.inviteBondMin).toBe(NETWORK_PROFILES.testnet.inviteBondMin);
      expect(cfg.inviteBondMax).toBe(NETWORK_PROFILES.testnet.inviteBondMax);
      expect(cfg.faucetPublicKey).toBe(NETWORK_PROFILES.testnet.faucetPublicKey);
    });

    it('devnet copies its own, which are not testnet\'s', async () => {
      process.env['NETWORK_TYPE'] = 'devnet';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      expect(cfg.inviteBondMin).toBe(NETWORK_PROFILES.devnet.inviteBondMin);
      expect(cfg.inviteBondMax).toBe(NETWORK_PROFILES.devnet.inviteBondMax);
      expect(cfg.faucetPublicKey).toBe(NETWORK_PROFILES.devnet.faucetPublicKey);
      expect(cfg.inviteBondMin).not.toBe(NETWORK_PROFILES.testnet.inviteBondMin);
      expect(cfg.inviteBondMax).not.toBe(NETWORK_PROFILES.testnet.inviteBondMax);
    });

    // A ceiling under its floor admits no bond at all, and the failure would
    // surface as every invite being rejected rather than as the configuration
    // at fault. Section 10's fail-fast pattern: the profile is mocked, because
    // no environment variable reaches these.
    it('refuses a profile whose ceiling sits under its floor', async () => {
      const types = await vi.importActual<typeof import('@dagsocial/types')>(
        '@dagsocial/types',
      );
      vi.doMock('@dagsocial/types', () => ({
        ...types,
        profileFor: () => ({ ...types.NETWORK_PROFILES.devnet, inviteBondMin: 300n, inviteBondMax: 250n }),
      }));
      process.env['NETWORK_TYPE'] = 'devnet';
      await expect(import('../src/config.js')).rejects.toThrow(/invite bond/i);
    });

    // 64 lowercase hex characters, an Ed25519 public key. A key the seeder
    // cannot decode seeds a box owned by the wrong bytes, and the box reaches
    // `genesisStateRoot` — so the node forks rather than fails.
    it('refuses a faucet key that is not 64 lowercase hex characters', async () => {
      const types = await vi.importActual<typeof import('@dagsocial/types')>(
        '@dagsocial/types',
      );
      vi.doMock('@dagsocial/types', () => ({
        ...types,
        profileFor: () => ({ ...types.NETWORK_PROFILES.devnet, faucetPublicKey: 'NOTHEX' }),
      }));
      process.env['NETWORK_TYPE'] = 'devnet';
      await expect(import('../src/config.js')).rejects.toThrow(/faucetPublicKey/);
    });

    // The control the refusal above needs: mainnet omits the field entirely and
    // must still load, or "absent" and "malformed" would be the same verdict.
    it('control: an absent faucet key is not a malformed one', async () => {
      process.env['NETWORK_TYPE'] = 'mainnet';
      const { loadConfig } = await import('../src/config.js');
      expect(() => loadConfig()).not.toThrow();
    });
  });

  describe('14. BOOTSTRAP_PEERS defaults to the profile\'s known nodes', () => {
    // Unset — not empty — takes the profile's list (NODE_INTERFACE →
    // Configuration). testnet's is non-empty, so this pin fails against a `[]`
    // default: sourcing the default from the profile is the whole change.
    it('no variable, testnet: the profile\'s known nodes', async () => {
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      expect(cfg.bootstrapPeers).toEqual(NETWORK_PROFILES.testnet.bootstrapPeers);
      expect(cfg.bootstrapPeers.length).toBeGreaterThan(0);
    });

    // The default reads the profile even when the profile is empty: devnet's
    // list is [], so unset resolves to no seeds with no fallback of its own.
    it('no variable, devnet: the empty profile list', async () => {
      process.env['NETWORK_TYPE'] = 'devnet';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      expect(cfg.bootstrapPeers).toEqual(NETWORK_PROFILES.devnet.bootstrapPeers);
      expect(cfg.bootstrapPeers).toEqual([]);
    });

    // A set variable REPLACES the profile's list, it does not add to it, so
    // none of testnet's seeds survive when two addresses are named.
    it('set to two addresses: those two, none of the profile\'s', async () => {
      process.env['NETWORK_TYPE'] = 'testnet';
      process.env['BOOTSTRAP_PEERS'] =
        '/ip4/10.0.0.1/tcp/9733,/ip4/10.0.0.2/tcp/9733';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      expect(cfg.bootstrapPeers).toEqual([
        '/ip4/10.0.0.1/tcp/9733',
        '/ip4/10.0.0.2/tcp/9733',
      ]);
      for (const seed of NETWORK_PROFILES.testnet.bootstrapPeers) {
        expect(cfg.bootstrapPeers).not.toContain(seed);
      }
    });

    // Set is set, empty or not: an explicitly empty BOOTSTRAP_PEERS= replaces
    // the list with no seeds — distinct from unset, which would take testnet's.
    it('empty-set on testnet: no seeds, not the profile default', async () => {
      process.env['NETWORK_TYPE'] = 'testnet';
      process.env['BOOTSTRAP_PEERS'] = '';
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().bootstrapPeers).toEqual([]);
    });
  });

  // NODE_INTERFACE → Configuration: `PROOF_RETENTION_BLOCKS`, `local`, the
  // blocks whose proofs `GET /blocks/:height/proof` serves (→ The block proof).
  describe('15. PROOF_RETENTION_BLOCKS', () => {
    function importWithRetention(value: string) {
      process.env['PROOF_RETENTION_BLOCKS'] = value;
      return import('../src/config.js');
    }

    it('defaults to 10080 — a week at 60 s', async () => {
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().proofRetentionBlocks).toBe(10_080);
    });

    it('reads a set value, zero included — the tip\'s proof alone', async () => {
      const { loadConfig } = await importWithRetention('30');
      expect(loadConfig().proofRetentionBlocks).toBe(30);
      vi.resetModules();
      expect((await importWithRetention('0')).loadConfig().proofRetentionBlocks).toBe(0);
    });

    // Refused rather than defaulted: a retention nobody can read is a policy
    // nobody chose — `NaN` prunes nothing, forever, and a negative one prunes
    // the proof apply has just stored.
    it('refuses a value that is not a non-negative integer', async () => {
      await expect(importWithRetention('a week')).rejects.toThrow(/PROOF_RETENTION_BLOCKS/);
      vi.resetModules();
      await expect(importWithRetention('-1')).rejects.toThrow(/PROOF_RETENTION_BLOCKS/);
      vi.resetModules();
      await expect(importWithRetention('2.5')).rejects.toThrow(/PROOF_RETENTION_BLOCKS/);
      vi.resetModules();
      await expect(importWithRetention('+1')).rejects.toThrow(/PROOF_RETENTION_BLOCKS/);
    });
  });

  // NODE_INTERFACE → "A proof at an older height restores a kept root" —
  // `PROOF_WINDOW_BLOCKS`, `local`, the last blocks whose roots the node
  // keeps in memory.
  describe('15a. PROOF_WINDOW_BLOCKS', () => {
    function importWithWindow(value: string) {
      process.env['PROOF_WINDOW_BLOCKS'] = value;
      return import('../src/config.js');
    }

    it('defaults to 64', async () => {
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().proofWindowBlocks).toBe(64);
    });

    it('reads a set value, zero and a thousand included', async () => {
      const { loadConfig } = await importWithWindow('1000');
      expect(loadConfig().proofWindowBlocks).toBe(1_000);
      vi.resetModules();
      expect((await importWithWindow('0')).loadConfig().proofWindowBlocks).toBe(0);
    });

    // Refused rather than defaulted: a window nobody can read is a policy
    // nobody chose.
    it('refuses a value that is not a non-negative integer', async () => {
      await expect(importWithWindow('abc')).rejects.toThrow(/PROOF_WINDOW_BLOCKS/);
      vi.resetModules();
      await expect(importWithWindow('-1')).rejects.toThrow(/PROOF_WINDOW_BLOCKS/);
      vi.resetModules();
      await expect(importWithWindow('1.5')).rejects.toThrow(/PROOF_WINDOW_BLOCKS/);
      vi.resetModules();
      await expect(importWithWindow('')).rejects.toThrow(/PROOF_WINDOW_BLOCKS/);
    });

    // NODE_INTERFACE → AVL+ State Root → "A height of the proof window with
    // no kept root is served from the store" — the store prunes versions
    // below `tip − MAX_PROOF_HISTORY`, and a window reaching past that names
    // heights the node cannot answer. Refused at load, never clamped. The
    // network is pinned to devnet (`maxReorgDepth = 40`) so that
    // `MAX_PROOF_HISTORY` can clear the reorg-depth check at values near the
    // window.
    it('refuses PROOF_WINDOW_BLOCKS above MAX_PROOF_HISTORY', async () => {
      const prevHist = process.env['MAX_PROOF_HISTORY'];
      const prevNet = process.env['NETWORK_TYPE'];
      process.env['MAX_PROOF_HISTORY'] = '50';
      process.env['NETWORK_TYPE'] = 'devnet';
      try {
        vi.resetModules();
        await expect(importWithWindow('51')).rejects.toThrow(
          /PROOF_WINDOW_BLOCKS 51 is above MAX_PROOF_HISTORY 50/,
        );
      } finally {
        if (prevHist === undefined) delete process.env['MAX_PROOF_HISTORY'];
        else process.env['MAX_PROOF_HISTORY'] = prevHist;
        if (prevNet === undefined) delete process.env['NETWORK_TYPE'];
        else process.env['NETWORK_TYPE'] = prevNet;
      }
    });

    it('admits PROOF_WINDOW_BLOCKS equal to MAX_PROOF_HISTORY', async () => {
      const prevHist = process.env['MAX_PROOF_HISTORY'];
      const prevNet = process.env['NETWORK_TYPE'];
      process.env['MAX_PROOF_HISTORY'] = '50';
      process.env['NETWORK_TYPE'] = 'devnet';
      try {
        vi.resetModules();
        const { loadConfig } = await importWithWindow('50');
        expect(loadConfig().proofWindowBlocks).toBe(50);
      } finally {
        if (prevHist === undefined) delete process.env['MAX_PROOF_HISTORY'];
        else process.env['MAX_PROOF_HISTORY'] = prevHist;
        if (prevNet === undefined) delete process.env['NETWORK_TYPE'];
        else process.env['NETWORK_TYPE'] = prevNet;
      }
    });
  });

  // NODE_INTERFACE → "The count is the store's" — `PROOF_WINDOW_NODES`,
  // `local`, the most nodes the kept roots hold beyond the live tree.
  describe('15b. PROOF_WINDOW_NODES', () => {
    function importWithNodes(value: string) {
      process.env['PROOF_WINDOW_NODES'] = value;
      return import('../src/config.js');
    }

    it('defaults to 250000', async () => {
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().proofWindowNodes).toBe(250_000);
    });

    it('reads a set value, zero and a million included', async () => {
      const { loadConfig } = await importWithNodes('1000000');
      expect(loadConfig().proofWindowNodes).toBe(1_000_000);
      vi.resetModules();
      expect((await importWithNodes('0')).loadConfig().proofWindowNodes).toBe(0);
    });

    // Refused rather than defaulted, for the same reason PROOF_WINDOW_BLOCKS
    // is: a cap nobody can read is a policy nobody chose.
    it('refuses a value that is not a non-negative integer', async () => {
      await expect(importWithNodes('abc')).rejects.toThrow(/PROOF_WINDOW_NODES/);
      vi.resetModules();
      await expect(importWithNodes('-1')).rejects.toThrow(/PROOF_WINDOW_NODES/);
      vi.resetModules();
      await expect(importWithNodes('1.5')).rejects.toThrow(/PROOF_WINDOW_NODES/);
      vi.resetModules();
      await expect(importWithNodes('')).rejects.toThrow(/PROOF_WINDOW_NODES/);
    });
  });

  // NODE_INTERFACE → The block proof: `PROOF_RETENTION_BYTES`, `local`, the
  // byte cap apply prunes proofs against after the height-based prune, the
  // tighter of the two settings winning.
  describe('16. PROOF_RETENTION_BYTES', () => {
    function importWithBytes(value: string) {
      process.env['PROOF_RETENTION_BYTES'] = value;
      return import('../src/config.js');
    }

    it('defaults to 2147483648 — 2 GiB', async () => {
      const { loadConfig } = await import('../src/config.js');
      expect(loadConfig().proofRetentionBytes).toBe(2_147_483_648);
    });

    it('reads a set value, zero included', async () => {
      const { loadConfig } = await importWithBytes('1000000');
      expect(loadConfig().proofRetentionBytes).toBe(1_000_000);
      vi.resetModules();
      expect((await importWithBytes('0')).loadConfig().proofRetentionBytes).toBe(0);
    });

    // Refused rather than defaulted, for the same reason PROOF_RETENTION_BLOCKS
    // is: a cap nobody can read is a policy nobody chose.
    it('refuses a value that is not a non-negative integer', async () => {
      await expect(importWithBytes('two gigs')).rejects.toThrow(/PROOF_RETENTION_BYTES/);
      vi.resetModules();
      await expect(importWithBytes('-1')).rejects.toThrow(/PROOF_RETENTION_BYTES/);
      vi.resetModules();
      await expect(importWithBytes('2.5')).rejects.toThrow(/PROOF_RETENTION_BYTES/);
    });
  });

  // NODE_INTERFACE → Configuration → "Every whole-number setting is read by
  // one reader, and a set value it refuses stops the node at load" — the
  // seventeen whole-number settings go through the one reader: decimal digits
  // and nothing else, a safe integer, at or above the setting's floor (1 for
  // BLOCK_BODY_BUDGET_BYTES, PENALTY_DECAY_INTERVAL_MS and
  // SYNC_REQUEST_TIMEOUT_MS, 0 for every other), and a port at most 65 535.
  //
  // `vitest.config.ts` pins NETWORK_TYPE=devnet; `clearTestEnv` in the outer
  // `beforeEach` wipes it, so the profile defaults to testnet
  // (maxReorgDepth=240) unless a case re-sets NETWORK_TYPE.
  describe('17. the one whole-number reader', () => {
    interface Setting {
      readonly env: string;
      readonly floor: 0 | 1;
      readonly port?: boolean;
      readonly field: string;
      readonly dflt: number;
    }
    const SETTINGS: readonly Setting[] = [
      { env: 'PORT',                        floor: 0, port: true, field: 'port',                       dflt: 3000 },
      { env: 'ADMIN_PORT',                  floor: 0, port: true, field: 'adminPort',                  dflt: 3001 },
      { env: 'BLOCK_BODY_BUDGET_BYTES',     floor: 1,             field: 'blockBodyBudgetBytes',       dflt: MAX_BLOCK_BODY_BYTES },
      { env: 'MAX_MEMPOOL_ENTRIES',         floor: 0,             field: 'maxMempoolEntries',          dflt: 10_000 },
      { env: 'MAX_PEERS',                   floor: 1,             field: 'maxPeers',                   dflt: 50 },
      { env: 'MIN_PEERS',                   floor: 0,             field: 'minPeers',                   dflt: 3 },
      { env: 'PEER_DB_CAP',                 floor: 0,             field: 'peerDbCap',                  dflt: 1000 },
      { env: 'OUTBOUND_REDIAL_COOLDOWN_MS', floor: 0,             field: 'outboundRedialCooldownMs',   dflt: 60_000 },
      { env: 'PENALTY_SCORE_THRESHOLD',     floor: 0,             field: 'penaltyScoreThreshold',      dflt: 500 },
      { env: 'TEMPORAL_BAN_DURATION_MS',    floor: 0,             field: 'temporalBanDurationMs',      dflt: 3_600_000 },
      { env: 'PENALTY_DECAY_INTERVAL_MS',   floor: 1,             field: 'penaltyDecayIntervalMs',     dflt: 120_000 },
      { env: 'SYNC_REQUEST_TIMEOUT_MS',     floor: 1,             field: 'syncRequestTimeoutMs',       dflt: 10_000 },
      { env: 'MAX_PROOF_HISTORY',           floor: 0,             field: 'maxProofHistory',            dflt: 1440 },
      { env: 'PROOF_RETENTION_BLOCKS',      floor: 0,             field: 'proofRetentionBlocks',       dflt: 10_080 },
      { env: 'PROOF_RETENTION_BYTES',       floor: 0,             field: 'proofRetentionBytes',        dflt: 2_147_483_648 },
      { env: 'PROOF_WINDOW_BLOCKS',         floor: 0,             field: 'proofWindowBlocks',          dflt: 64 },
      { env: 'PROOF_WINDOW_NODES',          floor: 0,             field: 'proofWindowNodes',           dflt: 250_000 },
    ];
    // Six values no decimal-digit reader admits: a letter string, a dotted
    // fraction, a signed value, a scientific notation whose `parseInt` stops
    // at `e`, a leading-space value `parseInt` reads anyway, and empty.
    const BAD = ['abc', '2.5', '-1', '1e3', ' 7', ''] as const;

    // Each setting × each bad value becomes its own `it` — a table-driven
    // single `it` would be green as soon as any one row throws.

    // 17a — the digits-and-safe-integer domain
    describe('17a. refuses a value outside the decimal-digit domain', () => {
      for (const s of SETTINGS) {
        for (const bad of BAD) {
          it(`${s.env}=${JSON.stringify(bad)} is refused naming ${s.env}`, async () => {
            process.env[s.env] = bad;
            await expect(import('../src/config.js')).rejects.toThrow(new RegExp(s.env));
          });
        }
      }
    });

    // 17b — the floor
    describe('17b. each setting\'s floor', () => {
      // Floor 1: 0 names nothing a node runs on.
      for (const s of SETTINGS.filter((x) => x.floor === 1)) {
        it(`${s.env}=0 is refused naming ${s.env}`, async () => {
          process.env[s.env] = '0';
          await expect(import('../src/config.js')).rejects.toThrow(new RegExp(s.env));
        });
      }

      // Floor 0: 0 loads as the field value, except MAX_PROOF_HISTORY which
      // reaches the maxReorgDepth comparison on top.
      for (const s of SETTINGS.filter((x) => x.floor === 0)) {
        if (s.env === 'MAX_PROOF_HISTORY') {
          // The reader admits 0; the layered rule refuses it citing
          // `maxReorgDepth`, so the throw message names that comparison, not
          // the reader's own domain refusal.
          it(`${s.env}=0 reaches the maxReorgDepth comparison`, async () => {
            process.env['NETWORK_TYPE'] = 'devnet';
            process.env[s.env] = '0';
            await expect(import('../src/config.js')).rejects.toThrow(/maxReorgDepth/);
          });
          continue;
        }
        it(`${s.env}=0 loads as config.${s.field} === 0`, async () => {
          process.env[s.env] = '0';
          const { loadConfig } = await import('../src/config.js');
          const cfg = loadConfig();
          expect((cfg as unknown as Record<string, unknown>)[s.field]).toBe(0);
        });
      }
    });

    // 17c — the port ceiling
    describe('17c. a port above 65 535 is refused', () => {
      for (const s of SETTINGS.filter((x) => x.port === true)) {
        it(`${s.env}=65536 is refused naming ${s.env}`, async () => {
          process.env[s.env] = '65536';
          await expect(import('../src/config.js')).rejects.toThrow(new RegExp(s.env));
        });
      }
    });

    // 17d — unset takes the default
    describe('17d. unset takes the table\'s default', () => {
      for (const s of SETTINGS) {
        it(`${s.env} unset → config.${s.field} === ${s.dflt}`, async () => {
          const { loadConfig } = await import('../src/config.js');
          const cfg = loadConfig();
          expect((cfg as unknown as Record<string, unknown>)[s.field]).toBe(s.dflt);
        });
      }
    });

    // 17f — the safe-integer guard, probed alone
    describe('17f. refuses a digit string above Number.MAX_SAFE_INTEGER', () => {
      // `Number('9007199254740992')` equals 2**53 exactly — representable in
      // float64 but outside the safe-integer range (MAX_SAFE_INTEGER = 2**53 −
      // 1), so the reader refuses it. The port ceiling at 65 535 would catch
      // this on PORT and ADMIN_PORT, so one non-port setting probes the
      // safe-integer guard alone.
      it('MIN_PEERS=9007199254740992 is refused naming MIN_PEERS', async () => {
        process.env['MIN_PEERS'] = '9007199254740992';
        await expect(import('../src/config.js')).rejects.toThrow(/MIN_PEERS/);
      });
    });

    // 17e — the seven net settings reach Config
    describe('17e. the seven net settings reach Config', () => {
      // 5 ≥ 1 clears the floor-1 floor and 5 ≥ 0 clears the rest, so one
      // probe value answers for every setting in the group.
      const NET = SETTINGS.filter((x) => [
        'MIN_PEERS', 'PEER_DB_CAP', 'OUTBOUND_REDIAL_COOLDOWN_MS',
        'PENALTY_SCORE_THRESHOLD', 'TEMPORAL_BAN_DURATION_MS',
        'PENALTY_DECAY_INTERVAL_MS', 'SYNC_REQUEST_TIMEOUT_MS',
      ].includes(x.env));
      for (const s of NET) {
        it(`${s.env}=5 reads as config.${s.field} === 5`, async () => {
          process.env[s.env] = '5';
          const { loadConfig } = await import('../src/config.js');
          const cfg = loadConfig();
          expect((cfg as unknown as Record<string, unknown>)[s.field]).toBe(5);
        });
      }
    });

    // 17g — MAX_PEERS joins the four settings whose zero names nothing a node
    // runs on (NODE_INTERFACE → Configuration → "Every whole-number setting is
    // read by one reader, and a set value it refuses stops the node at load").
    // Standalone, so the assertion rides a case the table's loops do not
    // generate for a floor-0 row.
    describe('17g. MAX_PEERS floors at 1', () => {
      it('MAX_PEERS=0 is refused naming MAX_PEERS', async () => {
        process.env['MAX_PEERS'] = '0';
        await expect(import('../src/config.js')).rejects.toThrow(/MAX_PEERS/);
      });
    });

    // 17h — MAX_READERS: floor 0, default 64 (NODE_INTERFACE → Configuration,
    // the `MAX_READERS` row; NET_INTERFACE → Readers).
    describe('17h. MAX_READERS', () => {
      it('MAX_READERS unset → config.maxReaders === 64', async () => {
        const { loadConfig } = await import('../src/config.js');
        expect(loadConfig().maxReaders).toBe(64);
      });
      it('MAX_READERS=0 loads as config.maxReaders === 0', async () => {
        process.env['MAX_READERS'] = '0';
        const { loadConfig } = await import('../src/config.js');
        expect(loadConfig().maxReaders).toBe(0);
      });
      for (const bad of ['abc', '2.5', '-1']) {
        it(`MAX_READERS=${JSON.stringify(bad)} is refused naming MAX_READERS`, async () => {
          process.env['MAX_READERS'] = bad;
          await expect(import('../src/config.js')).rejects.toThrow(/MAX_READERS/);
        });
      }
    });
  });

  // NODE_INTERFACE → Configuration → "The key file is named for the store".
  // `nodeKeyPath` names the file `loadNodeKey` reads or writes
  // (NET_INTERFACE → The node key). An unset variable derives the path from
  // `dbPath` by replacing its extension with `.key`; a set empty value is
  // refused at load naming the setting; a set non-empty value is taken as
  // the file to use.
  describe('18. NODE_KEY_PATH', () => {
    // 18a — the unset default is the store path with its extension replaced
    // by `.key`; `node:path`'s `parse` + `join` normalize a `./` away, which
    // is why `./data/notis.db` lands at `data/notis.key`.
    describe('18a. the default is the store path with .key', () => {
      // DB_PATH unset reaches the default `dagsocial.db`, which the derivation
      // then rewrites to `dagsocial.key`.
      it('DB_PATH unset → nodeKeyPath === "dagsocial.key"', async () => {
        const { loadConfig } = await import('../src/config.js');
        const cfg = loadConfig();
        expect((cfg as unknown as Record<string, unknown>)['nodeKeyPath']).toBe('dagsocial.key');
      });
      const CASES: ReadonlyArray<readonly [string, string]> = [
        ['dagsocial.db',                       'dagsocial.key'],
        ['/var/lib/dagsocial/dagsocial.db',    '/var/lib/dagsocial/dagsocial.key'],
        ['./data/notis.db',                    'data/notis.key'],
        ['mystore',                            'mystore.key'],
      ];
      for (const [dbPath, expected] of CASES) {
        it(`DB_PATH=${JSON.stringify(dbPath)} → nodeKeyPath === ${JSON.stringify(expected)}`, async () => {
          process.env['DB_PATH'] = dbPath;
          const { loadConfig } = await import('../src/config.js');
          const cfg = loadConfig();
          expect((cfg as unknown as Record<string, unknown>)['nodeKeyPath']).toBe(expected);
        });
      }
    });

    // 18b — a set NODE_KEY_PATH names the file as it stands; it is not
    // derived from DB_PATH.
    describe('18b. a set NODE_KEY_PATH is taken as it is', () => {
      it('NODE_KEY_PATH="/srv/dagsocial/alt.key" → nodeKeyPath === "/srv/dagsocial/alt.key"', async () => {
        process.env['NODE_KEY_PATH'] = '/srv/dagsocial/alt.key';
        const { loadConfig } = await import('../src/config.js');
        const cfg = loadConfig();
        expect((cfg as unknown as Record<string, unknown>)['nodeKeyPath']).toBe('/srv/dagsocial/alt.key');
      });
    });

    // 18c — a set empty value is refused at load naming the setting, the
    // shape every refusal of a set-but-refused setting takes
    // (NODE_INTERFACE → Configuration →
    // "Every whole-number setting is read by one reader, and a set value it refuses stops the node at load").
    describe('18c. a set empty NODE_KEY_PATH is refused naming the setting', () => {
      it('NODE_KEY_PATH="" throws, the message naming NODE_KEY_PATH', async () => {
        process.env['NODE_KEY_PATH'] = '';
        await expect(import('../src/config.js')).rejects.toThrow(/NODE_KEY_PATH/);
      });
    });
  });

  // NODE_INTERFACE → Configuration — the `MESH_*` rows. The node refuses
  // at load what it can see at load; `net`'s own refusals at `start`
  // stand behind these (`net`'s strict IP-literal check on
  // `MESH_STUN`/`MESH_WSS` and the `stun:<ip>:<port>` shape on
  // `MESH_STUN_SERVERS` is `MeshConfigError` at start).
  describe('19. MESH_* settings', () => {
    it('no MESH_ROLE → mesh: null', async () => {
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      expect((cfg as unknown as Record<string, unknown>)['mesh']).toBeNull();
    });

    it('MESH_ROLE=public with a /webrtc-direct listen admits', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['role']).toBe('public');
      expect(mesh['listen']).toEqual(['/ip4/0.0.0.0/udp/0/webrtc-direct']);
    });

    it('MESH_ROLE=public with no /webrtc-direct in MESH_LISTEN is refused naming MESH_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/tcp/0';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_LISTEN/);
    });

    it('MESH_ROLE=public with no MESH_LISTEN at all is refused naming MESH_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'public';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_LISTEN/);
    });

    it('MESH_ROLE=private with MESH_STUN set is refused naming MESH_STUN', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['MESH_STUN'] = '198.51.100.10:3478';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_STUN/);
    });

    it('MESH_STUN=off → stun: null', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_STUN'] = 'off';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['stun']).toBeNull();
    });

    it('MESH_STUN=<ip>:<port> is parsed to { host, port }', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_STUN'] = '198.51.100.10:3478';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['stun']).toEqual({ host: '198.51.100.10', port: 3478 });
    });

    it('MESH_WSS without MESH_ACME_DIRECTORY is refused naming MESH_WSS', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '198.51.100.10:443';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_WSS/);
    });

    it('MESH_WSS with MESH_ACME_DIRECTORY admits; MESH_ACME_CHALLENGE_PORT defaults to 80', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '198.51.100.10:443';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['wss']).toEqual({
        ip: '198.51.100.10',
        port: 443,
        acmeDirectory: 'https://acme.example.com/directory',
        challengePort: 80,
      });
    });

    it('MESH_ACME_CHALLENGE_PORT overrides the default', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '198.51.100.10:443';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      process.env['MESH_ACME_CHALLENGE_PORT'] = '8080';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect((mesh['wss'] as Record<string, unknown>)['challengePort']).toBe(8080);
    });

    it('a DNS name in MESH_ANNOUNCE is refused naming MESH_ANNOUNCE', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_ANNOUNCE'] = '/dns4/example.com/udp/9999/webrtc-direct';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_ANNOUNCE/);
    });

    it('a DNS name in MESH_LISTEN is refused naming MESH_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/dns4/example.com/udp/9999/webrtc-direct';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_LISTEN/);
    });

    it('DB_PATH=/var/lib/dagsocial/dagsocial.db → stateDir /var/lib/dagsocial/dagsocial.mesh', async () => {
      process.env['DB_PATH'] = '/var/lib/dagsocial/dagsocial.db';
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['stateDir']).toBe('/var/lib/dagsocial/dagsocial.mesh');
    });

    it('DB_PATH with no extension takes .mesh appended', async () => {
      process.env['DB_PATH'] = 'mystore';
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['stateDir']).toBe('mystore.mesh');
    });

    // NODE_INTERFACE → Configuration → "The node's mesh endpoint
    // forwards to its own public listener": `httpBase` answers the
    // port the public listener bound, read off the bound socket in
    // `index.ts`; the loaded configuration names no address the
    // process learns after load, so `mesh` carries no `httpBase` and
    // neither `PORT` nor `ADMIN_PORT` reaches a string at config
    // load.
    it('the loaded mesh carries no httpBase — neither PORT nor ADMIN_PORT names a base at load', async () => {
      process.env['PORT'] = '8080';
      process.env['ADMIN_PORT'] = '8081';
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect('httpBase' in mesh).toBe(false);
      expect(JSON.stringify(mesh)).not.toContain('8080');
      expect(JSON.stringify(mesh)).not.toContain('8081');
    });

    // MESH_INTERFACE → NAT — "A private node ... takes a relay
    // reservation on each public node it is told of — its bootstrap
    // peers". A private node admitted with an empty bootstrap list
    // starts on its own addresses (it holds no reservations yet); the
    // refusal `MESH_INTERFACE` names is for the operator-level case,
    // caught at `net.start()` where it is `MeshConfigError`. The node
    // config admits it.
    it('MESH_ROLE=private with no BOOTSTRAP_PEERS is admitted', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['BOOTSTRAP_PEERS'] = '';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['role']).toBe('private');
      expect((cfg as unknown as Record<string, unknown>)['bootstrapPeers']).toEqual([]);
    });

    it('MESH_ROLE="server" is refused naming MESH_ROLE', async () => {
      process.env['MESH_ROLE'] = 'server';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_ROLE/);
    });

    it('MESH_STUN_SERVERS carries a comma-separated list', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['MESH_STUN_SERVERS'] = 'stun:198.51.100.10:3478, stun:198.51.100.11:3478';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['stunServers']).toEqual([
        'stun:198.51.100.10:3478',
        'stun:198.51.100.11:3478',
      ]);
    });

    it('MESH_ROLE=private with MESH_WSS is refused naming MESH_WSS', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['MESH_WSS'] = '198.51.100.10:443';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_WSS/);
    });

    it('MESH_STUN with a bracketed host missing ]: is refused naming MESH_STUN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_STUN'] = '[2001:db8::1:3478';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_STUN/);
    });

    it('MESH_STUN with a non-decimal port is refused naming MESH_STUN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_STUN'] = '198.51.100.10:abc';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_STUN/);
    });

    it('MESH_STUN with a port above 65535 is refused naming MESH_STUN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_STUN'] = '198.51.100.10:70000';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_STUN/);
    });

    it('MESH_STUN with no colon is refused naming MESH_STUN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_STUN'] = '198.51.100.10';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_STUN/);
    });

    it('MESH_WSS with no colon is refused naming MESH_WSS', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '198.51.100.10';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_WSS/);
    });

    it('MESH_WSS with a bracketed host missing ]: is refused naming MESH_WSS', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '[2001:db8::1:443';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_WSS/);
    });

    it('MESH_WSS with a port above 65535 is refused naming MESH_WSS', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '198.51.100.10:70000';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_WSS/);
    });

    it('MESH_ACME_CHALLENGE_PORT with non-decimal is refused naming MESH_ACME_CHALLENGE_PORT', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '198.51.100.10:443';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      process.env['MESH_ACME_CHALLENGE_PORT'] = 'abc';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_ACME_CHALLENGE_PORT/);
    });

    it('MESH_ACME_CHALLENGE_PORT above 65535 is refused naming MESH_ACME_CHALLENGE_PORT', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
      process.env['MESH_WSS'] = '198.51.100.10:443';
      process.env['MESH_ACME_DIRECTORY'] = 'https://acme.example.com/directory';
      process.env['MESH_ACME_CHALLENGE_PORT'] = '70000';
      await expect(import('../src/config.js')).rejects.toThrow(/MESH_ACME_CHALLENGE_PORT/);
    });
  });

  // NODE_INTERFACE → Configuration — the `FIPS_PUBLIC`, `FIPS_PUBLIC_PEERS`
  // and `FIPS_UDP_LISTEN` rows. The node reads these on top of `MESH_ROLE`:
  // MESH_INTERFACE → FIPS → "A node peers with the public FIPS mesh when
  // its operator turns it on".
  describe('20. FIPS_* settings', () => {
    // Positive control: unset FIPS_PUBLIC reads `off`
    // (NODE_INTERFACE → Configuration — the FIPS_PUBLIC row, default `off`),
    // so the mesh holds no fipsPublic.
    it('no FIPS_PUBLIC → mesh.fipsPublic undefined', async () => {
      process.env['MESH_ROLE'] = 'private';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      expect(mesh['fipsPublic']).toBeUndefined();
    });

    // MESH_INTERFACE → FIPS → "A node peers with the public FIPS mesh when
    // its operator turns it on" and "The built-in list is the public test
    // nodes": FIPS_PUBLIC=on alone opens peering, takes the built-in list
    // and binds no inbound address.
    //
    // Last assertion at the base:
    //   AssertionError: expected undefined to deeply equal { peers: [ { …(4) }, …(6) ], …(1) }
    it('FIPS_PUBLIC=on → fipsPublic takes PUBLIC_FIPS_PEERS and listen null', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC'] = 'on';
      const { PUBLIC_FIPS_PEERS } = await import('@dagsocial/net');
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      // Control: the mesh object is present with the role it was given.
      expect(mesh['role']).toBe('private');
      expect(mesh['fipsPublic']).toEqual({ peers: PUBLIC_FIPS_PEERS, listen: null });
    });

    // MESH_INTERFACE → FIPS → "A node may accept public links": FIPS_UDP_LISTEN
    // names the address the node binds.
    //
    // Last assertion at the base:
    //   AssertionError: expected undefined to deeply equal ObjectContaining{…}
    it('FIPS_UDP_LISTEN=0.0.0.0:2121 → listen { host, port }', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC'] = 'on';
      process.env['FIPS_UDP_LISTEN'] = '0.0.0.0:2121';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      // Control: the mesh object is present with the role it was given.
      expect(mesh['role']).toBe('private');
      expect(mesh['fipsPublic']).toEqual(
        expect.objectContaining({ listen: { host: '0.0.0.0', port: 2121 } }),
      );
    });

    // A bracketed IPv6 host reads as MESH_STUN reads one.
    //
    // Last assertion at the base:
    //   AssertionError: expected undefined to deeply equal ObjectContaining{…}
    it('FIPS_UDP_LISTEN=[::]:2121 → listen { "::", 2121 }', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC'] = 'on';
      process.env['FIPS_UDP_LISTEN'] = '[::]:2121';
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      // Control: the mesh object is present with the role it was given.
      expect(mesh['role']).toBe('private');
      expect(mesh['fipsPublic']).toEqual(
        expect.objectContaining({ listen: { host: '::', port: 2121 } }),
      );
    });

    // MESH_INTERFACE → FIPS → "A public peer is an npub at a `host:port`":
    // the list replaces the built-in default, the default port is 2121, and
    // a bracketed IPv6 host is read.
    //
    // Last assertion at the base:
    //   AssertionError: expected undefined to deeply equal ObjectContaining{…}
    it('FIPS_PUBLIC_PEERS replaces the list, defaults port to 2121, reads a bracketed IPv6 host', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC'] = 'on';
      const npub = 'npub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98';
      process.env['FIPS_PUBLIC_PEERS'] =
        `${npub}@example.com,${npub}@example.org:3030,${npub}@[2001:db8::1]`;
      const { loadConfig } = await import('../src/config.js');
      const cfg = loadConfig();
      const mesh = (cfg as unknown as Record<string, unknown>)['mesh'] as Record<string, unknown>;
      // Control: the mesh object is present with the role it was given.
      expect(mesh['role']).toBe('private');
      expect(mesh['fipsPublic']).toEqual(
        expect.objectContaining({
          peers: [
            { name: 'example.com', npub, host: 'example.com', port: 2121 },
            { name: 'example.org', npub, host: 'example.org', port: 3030 },
            { name: '2001:db8::1', npub, host: '2001:db8::1', port: 2121 },
          ],
        }),
      );
    });

    // NODE_INTERFACE → Configuration — the `FIPS_PUBLIC` row: anything but
    // `on` or `off` is refused naming the setting.
    //
    // Last assertion at the base:
    //   AssertionError: promise resolved "{ …(2), …(1) }" instead of rejecting
    it('FIPS_PUBLIC=yes is refused naming FIPS_PUBLIC', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC'] = 'yes';
      await expect(import('../src/config.js')).rejects.toThrow(/FIPS_PUBLIC/);
    });

    // NODE_INTERFACE → Configuration — the `FIPS_PUBLIC_PEERS` row:
    // refused unless FIPS_PUBLIC=on.
    //
    // Last assertion at the base:
    //   AssertionError: promise resolved "{ …(2), …(1) }" instead of rejecting
    it('FIPS_PUBLIC_PEERS without FIPS_PUBLIC=on is refused naming FIPS_PUBLIC_PEERS', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC_PEERS'] =
        'npub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98@example.com';
      await expect(import('../src/config.js')).rejects.toThrow(/FIPS_PUBLIC_PEERS/);
    });

    // NODE_INTERFACE → Configuration — the `FIPS_UDP_LISTEN` row:
    // refused unless FIPS_PUBLIC=on.
    //
    // Last assertion at the base:
    //   AssertionError: promise resolved "{ …(2), …(1) }" instead of rejecting
    it('FIPS_UDP_LISTEN without FIPS_PUBLIC=on is refused naming FIPS_UDP_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_UDP_LISTEN'] = '0.0.0.0:2121';
      await expect(import('../src/config.js')).rejects.toThrow(/FIPS_UDP_LISTEN/);
    });

    // NODE_INTERFACE → Configuration — the `FIPS_PUBLIC` row: refused without
    // MESH_ROLE, the refusal naming both settings.
    //
    // Last assertion at the base:
    //   AssertionError: expected null not to be null
    it('FIPS_PUBLIC=on without MESH_ROLE is refused naming FIPS_PUBLIC and MESH_ROLE', async () => {
      process.env['FIPS_PUBLIC'] = 'on';
      const err = await import('../src/config.js').then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(err).not.toBeNull();
      expect(err!.message).toMatch(/FIPS_PUBLIC/);
      expect(err!.message).toMatch(/MESH_ROLE/);
    });

    // NODE_INTERFACE → Configuration — the `FIPS_PUBLIC_PEERS` row:
    // at most FIPS_PUBLIC_PEERS_MAX (16) entries.
    //
    // Last assertion at the base:
    //   AssertionError: promise resolved "{ …(2), …(1) }" instead of rejecting
    it('17 FIPS_PUBLIC_PEERS entries is refused naming FIPS_PUBLIC_PEERS', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC'] = 'on';
      const npub = 'npub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98';
      const entries: string[] = [];
      for (let i = 0; i < 17; i++) entries.push(`${npub}@example${i}.com`);
      process.env['FIPS_PUBLIC_PEERS'] = entries.join(',');
      await expect(import('../src/config.js')).rejects.toThrow(/FIPS_PUBLIC_PEERS/);
    });

    // NODE_INTERFACE → Configuration — the `FIPS_PUBLIC_PEERS` row: an entry
    // with no `@`, a non-`npub1` key, or a port outside 1..65535 is refused.
    //
    // Last assertion at the base, each entry:
    //   AssertionError: promise resolved "{ …(2), …(1) }" instead of rejecting
    const BAD_PEERS: ReadonlyArray<readonly [string, string]> = [
      ['no @ in entry', 'npub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98.example.com'],
      ['a non-npub1 key', 'xpub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98@example.com'],
      ['port 0', 'npub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98@example.com:0'],
      ['port 65536', 'npub1qmc3cvfz0yu2hx96nq3gp55zdan2qclealn7xshgr448d3nh6lks7zel98@example.com:65536'],
    ];
    for (const [label, entry] of BAD_PEERS) {
      it(`FIPS_PUBLIC_PEERS with ${label} is refused naming FIPS_PUBLIC_PEERS`, async () => {
        process.env['MESH_ROLE'] = 'private';
        process.env['FIPS_PUBLIC'] = 'on';
        process.env['FIPS_PUBLIC_PEERS'] = entry;
        await expect(import('../src/config.js')).rejects.toThrow(/FIPS_PUBLIC_PEERS/);
      });
    }

    // A hostname in FIPS_UDP_LISTEN is refused, as MESH_STUN refuses one.
    //
    // Last assertion at the base:
    //   AssertionError: promise resolved "{ …(2), …(1) }" instead of rejecting
    it('FIPS_UDP_LISTEN=example.com:2121 is refused naming FIPS_UDP_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_PUBLIC'] = 'on';
      process.env['FIPS_UDP_LISTEN'] = 'example.com:2121';
      await expect(import('../src/config.js')).rejects.toThrow(/FIPS_UDP_LISTEN/);
    });
  });

  // NODE_INTERFACE → Configuration — the `FIPS_IPV6` row: `on` makes the mesh
  // node an IPv6 host at its mesh address (MESH_INTERFACE → FIPS → "A node is
  // an IPv6 host on the mesh when its operator turns it on").
  describe('21. FIPS_IPV6 setting', () => {
    const meshOf = (cfg: unknown): Record<string, unknown> =>
      (cfg as Record<string, unknown>)['mesh'] as Record<string, unknown>;

    // Positive control: unset reads `off`, the mesh config carries no `fipsIpv6`.
    it('FIPS_IPV6 unset leaves fipsIpv6 out of the mesh config', async () => {
      process.env['MESH_ROLE'] = 'private';
      const { loadConfig } = await import('../src/config.js');
      const mesh = meshOf(loadConfig());
      // Control: the mesh object is present with the role it was given.
      expect(mesh['role']).toBe('private');
      expect('fipsIpv6' in mesh).toBe(false);
    });

    // `on` with either mesh role sets `fipsIpv6`.
    for (const role of ['public', 'private'] as const) {
      it(`FIPS_IPV6=on with MESH_ROLE=${role} sets fipsIpv6`, async () => {
        process.env['MESH_ROLE'] = role;
        if (role === 'public') process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/0/webrtc-direct';
        process.env['FIPS_IPV6'] = 'on';
        const { loadConfig } = await import('../src/config.js');
        const mesh = meshOf(loadConfig());
        expect(mesh['role']).toBe(role);
        expect(mesh['fipsIpv6']).toBe(true);
      });
    }

    // Anything but `on` or `off` is refused.
    it('FIPS_IPV6=yes is refused with its message', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_IPV6'] = 'yes';
      await expect(import('../src/config.js')).rejects.toThrow(
        'Invalid FIPS_IPV6 "yes" — must be "on" or "off"',
      );
    });

    // `on` without MESH_ROLE is refused naming both settings.
    it('FIPS_IPV6=on without MESH_ROLE is refused with its message', async () => {
      process.env['FIPS_IPV6'] = 'on';
      await expect(import('../src/config.js')).rejects.toThrow(
        'Invalid FIPS_IPV6 "on" — MESH_ROLE must be set to "public" or "private"',
      );
    });

    // `on` on any platform but Linux is refused.
    it('FIPS_IPV6=on on win32 is refused with its message', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_IPV6'] = 'on';
      const real = Object.getOwnPropertyDescriptor(process, 'platform')!;
      Object.defineProperty(process, 'platform', { value: 'win32' });
      try {
        await expect(import('../src/config.js')).rejects.toThrow(
          'Invalid FIPS_IPV6 "on" — the IPv6 host runs on Linux alone',
        );
      } finally {
        Object.defineProperty(process, 'platform', real);
      }
    });

    // The setting stands apart from FIPS_PUBLIC.
    it('FIPS_IPV6=on is accepted with FIPS_PUBLIC off and sets both with FIPS_PUBLIC on', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['FIPS_IPV6'] = 'on';
      {
        const { loadConfig } = await import('../src/config.js');
        const mesh = meshOf(loadConfig());
        expect(mesh['fipsIpv6']).toBe(true);
        expect(mesh['fipsPublic']).toBeUndefined();
      }
      vi.resetModules();
      process.env['FIPS_PUBLIC'] = 'on';
      const { loadConfig } = await import('../src/config.js');
      const mesh = meshOf(loadConfig());
      expect(mesh['fipsIpv6']).toBe(true);
      expect(mesh['fipsPublic']).not.toBeUndefined();
    });

    // NODE_INTERFACE → Configuration — the `FIPS_IPV6` row: refused where
    // MESH_LISTEN, MESH_STUN or FIPS_UDP_LISTEN binds UDP port
    // FIPS_IPV6_WEBRTC_PORT, the message naming the setting and its value
    // (MESH_INTERFACE → FIPS → "The node listens for WebRTC-direct at its
    // mesh address and announces it nowhere").
    //
    // Last assertion at the base, for each of the five refusal cases:
    //   AssertionError: promise resolved "{ …(2), …(1) }" instead of rejecting
    it.fails('FIPS_IPV6=on with a MESH_LISTEN /ip4 UDP 9734 /webrtc-direct listen is refused naming MESH_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/1.2.3.4/udp/9734/webrtc-direct';
      process.env['FIPS_IPV6'] = 'on';
      await expect(import('../src/config.js')).rejects.toThrow(
        'Invalid FIPS_IPV6 "on" — MESH_LISTEN "/ip4/1.2.3.4/udp/9734/webrtc-direct" binds UDP 9734, the mesh address\'s WebRTC-direct port',
      );
    });

    it.fails('FIPS_IPV6=on with a MESH_LISTEN /ip4 0.0.0.0 UDP 9734 /webrtc-direct listen is refused naming MESH_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'private';
      process.env['MESH_LISTEN'] = '/ip4/0.0.0.0/udp/9734/webrtc-direct';
      process.env['FIPS_IPV6'] = 'on';
      await expect(import('../src/config.js')).rejects.toThrow(
        'Invalid FIPS_IPV6 "on" — MESH_LISTEN "/ip4/0.0.0.0/udp/9734/webrtc-direct" binds UDP 9734, the mesh address\'s WebRTC-direct port',
      );
    });

    it.fails('FIPS_IPV6=on with a MESH_LISTEN /ip6 :: UDP 9734 /webrtc-direct listen is refused naming MESH_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip6/::/udp/9734/webrtc-direct';
      process.env['FIPS_IPV6'] = 'on';
      await expect(import('../src/config.js')).rejects.toThrow(
        'Invalid FIPS_IPV6 "on" — MESH_LISTEN "/ip6/::/udp/9734/webrtc-direct" binds UDP 9734, the mesh address\'s WebRTC-direct port',
      );
    });

    it.fails('FIPS_IPV6=on with MESH_STUN on port 9734 is refused naming MESH_STUN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/1.2.3.4/udp/9733/webrtc-direct';
      process.env['MESH_STUN'] = '1.2.3.4:9734';
      process.env['FIPS_IPV6'] = 'on';
      await expect(import('../src/config.js')).rejects.toThrow(
        'Invalid FIPS_IPV6 "on" — MESH_STUN "1.2.3.4:9734" binds UDP 9734, the mesh address\'s WebRTC-direct port',
      );
    });

    it.fails('FIPS_IPV6=on with FIPS_UDP_LISTEN on port 9734 is refused naming FIPS_UDP_LISTEN', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/1.2.3.4/udp/9733/webrtc-direct';
      process.env['FIPS_PUBLIC'] = 'on';
      process.env['FIPS_UDP_LISTEN'] = '[::]:9734';
      process.env['FIPS_IPV6'] = 'on';
      await expect(import('../src/config.js')).rejects.toThrow(
        'Invalid FIPS_IPV6 "on" — FIPS_UDP_LISTEN "[::]:9734" binds UDP 9734, the mesh address\'s WebRTC-direct port',
      );
    });

    it('FIPS_IPV6=on with a TCP listen on 9734 beside a UDP /webrtc-direct listen on 9733 is accepted', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/1.2.3.4/udp/9733/webrtc-direct,/ip4/1.2.3.4/tcp/9734';
      process.env['FIPS_IPV6'] = 'on';
      const { loadConfig } = await import('../src/config.js');
      const mesh = meshOf(loadConfig());
      expect(mesh['fipsIpv6']).toBe(true);
    });

    it('FIPS_IPV6 unset leaves a UDP 9734 /webrtc-direct listen alone', async () => {
      process.env['MESH_ROLE'] = 'public';
      process.env['MESH_LISTEN'] = '/ip4/1.2.3.4/udp/9734/webrtc-direct';
      const { loadConfig } = await import('../src/config.js');
      const mesh = meshOf(loadConfig());
      expect(mesh['role']).toBe('public');
      expect('fipsIpv6' in mesh).toBe(false);
    });
  });
});
