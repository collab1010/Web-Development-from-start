'use client';

import React, { useCallback, useMemo, useRef, useState } from 'react';

type AccountType = 'asset' | 'liability' | 'revenue' | 'expense';
type CurrencyCode = 'INR' | 'USD';

interface Tenant {
  id: string;
  name: string;
  defaultCurrency: CurrencyCode;
}

interface LedgerAccount {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  type: AccountType;
  currency: CurrencyCode;
  allowOverdraft: boolean;
  /** Total posted minor units (paise / cents) */
  balanceMinor: bigint;
  /** Reserved / pending hold minor units encumbering available funds */
  heldMinor: bigint;
  version: number;
}

interface HoldRecord {
  holdId: string;
  tenantId: string;
  accountId: string;
  accountCode: string;
  idempotencyKey: string;
  amountMinor: bigint;
  currency: CurrencyCode;
  status: 'ACTIVE' | 'CAPTURED' | 'RELEASED';
  createdAt: string;
}

interface PostingLegInput {
  accountId: string;
  /** Negative = Debit (outflow), Positive = Credit (inflow) */
  deltaMinor: bigint;
}

interface JournalLine extends PostingLegInput {
  lineId: string;
  entryId: string;
  accountCode: string;
  currency: CurrencyCode;
}

interface JournalEntry {
  entryId: string;
  tenantId: string;
  idempotencyKey: string;
  reference: string;
  postedAt: string;
  currency: CurrencyCode;
  lines: JournalLine[];
}

interface IdempotencyRecord {
  requestHash: string;
  status: 'COMMITTED' | 'REJECTED';
  httpStatus: 201 | 409 | 422;
  message: string;
  entry?: JournalEntry;
}

interface PostingRequest {
  tenantId: string;
  idempotencyKey: string;
  legs: PostingLegInput[];
  reference: string;
  simulateContention?: boolean;
}

interface PostingResult {
  ok: boolean;
  replayed: boolean;
  httpStatus: number;
  message: string;
  entry?: JournalEntry;
  retriesUsed: number;
  durationMs: number;
}

interface TelemetryStats {
  committed: number;
  replayed: number;
  conflicts409: number;
  rejected422: number;
  retries: number;
}

interface AuditReport {
  checkedAt: string;
  unbalancedEntries: string[];
  currencyMismatches: string[];
  balanceDiscrepancies: string[];
  totalEntries: number;
  totalLines: number;
  runningNetChecksum: bigint;
  healthy: boolean;
}

const INITIAL_TENANTS: readonly Tenant[] = [
  { id: 'ten_apex', name: 'Apex Payments (India)', defaultCurrency: 'INR' },
  { id: 'ten_nova', name: 'Nova Treasury (Global)', defaultCurrency: 'USD' },
];

const MAX_IDEMPOTENCY_ENTRIES = 10_000;
const VISIBLE_JOURNAL_LIMIT = 50;

function getAvailableMinor(acc: LedgerAccount): bigint {
  return acc.balanceMinor - acc.heldMinor;
}

function createInitialAccounts(): Record<string, LedgerAccount> {
  return {
    acc_apex_pool: {
      id: 'acc_apex_pool',
      tenantId: 'ten_apex',
      code: '1000-SETTLE',
      name: 'Settlement Clearing Pool',
      type: 'asset',
      currency: 'INR',
      allowOverdraft: true,
      balanceMinor: 500_000_000n,
      heldMinor: 0n,
      version: 1,
    },
    acc_apex_merch_a: {
      id: 'acc_apex_merch_a',
      tenantId: 'ten_apex',
      code: '2001-MERCH-A',
      name: 'Merchant A Wallet',
      type: 'liability',
      currency: 'INR',
      allowOverdraft: false,
      balanceMinor: 50_000_000n,
      heldMinor: 0n,
      version: 1,
    },
    acc_apex_merch_b: {
      id: 'acc_apex_merch_b',
      tenantId: 'ten_apex',
      code: '2002-MERCH-B',
      name: 'Merchant B Wallet',
      type: 'liability',
      currency: 'INR',
      allowOverdraft: false,
      balanceMinor: 10_000_000n,
      heldMinor: 0n,
      version: 1,
    },
    acc_apex_fee: {
      id: 'acc_apex_fee',
      tenantId: 'ten_apex',
      code: '4001-MDR-REV',
      name: 'MDR Fee Revenue',
      type: 'revenue',
      currency: 'INR',
      allowOverdraft: true,
      balanceMinor: 0n,
      heldMinor: 0n,
      version: 1,
    },
    acc_nova_pool: {
      id: 'acc_nova_pool',
      tenantId: 'ten_nova',
      code: '1000-CUSTODY',
      name: 'Custody Omnibus Pool',
      type: 'asset',
      currency: 'USD',
      allowOverdraft: true,
      balanceMinor: 250_000_000n,
      heldMinor: 0n,
      version: 1,
    },
    acc_nova_op_1: {
      id: 'acc_nova_op_1',
      tenantId: 'ten_nova',
      code: '2101-ESCROW-1',
      name: 'Escrow Account #1',
      type: 'liability',
      currency: 'USD',
      allowOverdraft: false,
      balanceMinor: 25_000_000n,
      heldMinor: 0n,
      version: 1,
    },
    acc_nova_op_2: {
      id: 'acc_nova_op_2',
      tenantId: 'ten_nova',
      code: '2102-ESCROW-2',
      name: 'Escrow Account #2',
      type: 'liability',
      currency: 'USD',
      allowOverdraft: false,
      balanceMinor: 10_000_000n,
      heldMinor: 0n,
      version: 1,
    },
  };
}

function formatMinor(minor: bigint, currency: CurrencyCode): string {
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  const symbol = currency === 'INR' ? '₹' : '$';
  return `${negative ? '-' : ''}${symbol}${whole.toLocaleString('en-IN')}.${frac}`;
}

function computeRequestDigest(req: PostingRequest): string {
  let canonical = `${req.tenantId}\0${req.reference.trim()}`;
  for (let i = 0; i < req.legs.length; i++) {
    canonical += `\0${req.legs[i].accountId}:${req.legs[i].deltaMinor.toString()}`;
  }
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < canonical.length; i++) {
    hash ^= BigInt(canonical.charCodeAt(i));
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

class AccountLockQueue {
  private tails = new Map<string, Promise<void>>();

  public async acquireMany(accountIds: readonly string[]): Promise<() => void> {
    const sortedIds = [...new Set(accountIds)].sort();
    const releasers: Array<() => void> = [];

    for (let i = 0; i < sortedIds.length; i++) {
      const id = sortedIds[i];
      const prevTail = this.tails.get(id);
      let releaseCurrent!: () => void;
      const currentGate = new Promise<void>((resolve) => {
        releaseCurrent = resolve;
      });

      const nextTail = prevTail ? prevTail.then(() => currentGate) : currentGate;
      this.tails.set(id, nextTail);

      if (prevTail) {
        await prevTail;
      }

      releasers.push(() => {
        releaseCurrent();
        if (this.tails.get(id) === nextTail) {
          this.tails.delete(id);
        }
      });
    }

    return () => {
      for (let i = releasers.length - 1; i >= 0; i--) {
        releasers[i]();
      }
    };
  }
}

class FinTechLedgerEngine {
  public accounts: Record<string, LedgerAccount>;
  public entries: JournalEntry[];
  public holds: HoldRecord[];
  private idempotencyStore: Map<string, IdempotencyRecord>;
  private lockQueue: AccountLockQueue;
  private txCounter: number;
  private holdCounter: number;
  private totalLinesCount: number;
  private runningNetChecksum: bigint;
  public stats: TelemetryStats;

  constructor(initialAccounts: Record<string, LedgerAccount>) {
    this.accounts = initialAccounts;
    this.entries = [];
    this.holds = [];
    this.idempotencyStore = new Map();
    this.lockQueue = new AccountLockQueue();
    this.txCounter = 1;
    this.holdCounter = 1;
    this.totalLinesCount = 0;
    this.runningNetChecksum = 0n;
    this.stats = {
      committed: 0,
      replayed: 0,
      conflicts409: 0,
      rejected422: 0,
      retries: 0,
    };
  }

  private setIdempotency(key: string, record: IdempotencyRecord): void {
    if (this.idempotencyStore.size >= MAX_IDEMPOTENCY_ENTRIES) {
      const oldestKey = this.idempotencyStore.keys().next().value;
      if (oldestKey !== undefined) {
        this.idempotencyStore.delete(oldestKey);
      }
    }
    this.idempotencyStore.set(key, record);
  }

  private recordRejection(
    idemKey: string,
    requestHash: string,
    httpStatus: 409 | 422,
    message: string,
    retriesUsed: number,
    start: number
  ): PostingResult {
    if (httpStatus === 409) this.stats.conflicts409 += 1;
    else this.stats.rejected422 += 1;
    this.stats.retries += retriesUsed;

    this.setIdempotency(idemKey, {
      requestHash,
      status: 'REJECTED',
      httpStatus,
      message,
    });
    return {
      ok: false,
      replayed: false,
      httpStatus,
      message,
      retriesUsed,
      durationMs: Number((performance.now() - start).toFixed(2)),
    };
  }

  public async placeHold(
    tenantId: string,
    accountId: string,
    amountMinor: bigint,
    idempotencyKey: string
  ): Promise<{ ok: boolean; message: string }> {
    const cleanKey = idempotencyKey.trim();
    if (!cleanKey || amountMinor <= 0n) {
      return { ok: false, message: 'Provide a valid hold idempotency key and positive amount.' };
    }
    const release = await this.lockQueue.acquireMany([accountId]);
    try {
      const acc = this.accounts[accountId];
      if (!acc || acc.tenantId !== tenantId) {
        return { ok: false, message: 'Account not found for tenant.' };
      }
      const avail = getAvailableMinor(acc);
      if (!acc.allowOverdraft && avail < amountMinor) {
        return {
          ok: false,
          message: `Insufficient available balance (${formatMinor(avail, acc.currency)}) for hold.`,
        };
      }
      const holdId = `hld_${String(this.holdCounter++).padStart(5, '0')}`;
      this.accounts[accountId] = {
        ...acc,
        heldMinor: acc.heldMinor + amountMinor,
        version: acc.version + 1,
      };
      this.holds.unshift({
        holdId,
        tenantId,
        accountId: acc.id,
        accountCode: acc.code,
        idempotencyKey: cleanKey,
        amountMinor,
        currency: acc.currency,
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      });
      this.stats.committed += 1;
      return {
        ok: true,
        message: `Placed hold ${holdId} for ${formatMinor(amountMinor, acc.currency)} on ${acc.code}.`,
      };
    } finally {
      release();
    }
  }

  public async releaseOrCaptureHold(
    holdId: string,
    action: 'RELEASE' | 'CAPTURE',
    destinationAccountId?: string
  ): Promise<{ ok: boolean; message: string }> {
    const holdIdx = this.holds.findIndex((h) => h.holdId === holdId);
    if (holdIdx === -1) return { ok: false, message: 'Hold not found.' };
    const hold = this.holds[holdIdx];
    if (hold.status !== 'ACTIVE') {
      return { ok: false, message: `Hold ${holdId} is already ${hold.status}.` };
    }

    const targets =
      action === 'CAPTURE' && destinationAccountId
        ? [hold.accountId, destinationAccountId]
        : [hold.accountId];
    const releaseLocks = await this.lockQueue.acquireMany(targets);

    try {
      const src = this.accounts[hold.accountId];
      if (!src) return { ok: false, message: 'Source account missing.' };

      if (action === 'RELEASE') {
        this.accounts[src.id] = {
          ...src,
          heldMinor: src.heldMinor > hold.amountMinor ? src.heldMinor - hold.amountMinor : 0n,
          version: src.version + 1,
        };
        this.holds[holdIdx] = { ...hold, status: 'RELEASED' };
        return {
          ok: true,
          message: `Released hold ${holdId} (${formatMinor(hold.amountMinor, hold.currency)}).`,
        };
      }

      const dst = destinationAccountId ? this.accounts[destinationAccountId] : undefined;
      if (!dst || dst.id === src.id || dst.currency !== src.currency || dst.tenantId !== src.tenantId) {
        return { ok: false, message: 'Select a valid same-currency destination account to capture.' };
      }

      const entryId = `je_${String(this.txCounter++).padStart(6, '0')}`;
      const lines: JournalLine[] = [
        {
          lineId: `${entryId}_L1`,
          entryId,
          accountId: src.id,
          accountCode: src.code,
          deltaMinor: -hold.amountMinor,
          currency: src.currency,
        },
        {
          lineId: `${entryId}_L2`,
          entryId,
          accountId: dst.id,
          accountCode: dst.code,
          deltaMinor: hold.amountMinor,
          currency: dst.currency,
        },
      ];

      this.accounts[src.id] = {
        ...src,
        balanceMinor: src.balanceMinor - hold.amountMinor,
        heldMinor: src.heldMinor > hold.amountMinor ? src.heldMinor - hold.amountMinor : 0n,
        version: src.version + 1,
      };
      this.accounts[dst.id] = {
        ...dst,
        balanceMinor: dst.balanceMinor + hold.amountMinor,
        version: dst.version + 1,
      };
      this.holds[holdIdx] = { ...hold, status: 'CAPTURED' };
      this.entries.push({
        entryId,
        tenantId: hold.tenantId,
        idempotencyKey: `cap_${hold.holdId}_${hold.idempotencyKey}`,
        reference: `Captured hold ${hold.holdId}`,
        postedAt: new Date().toISOString(),
        currency: hold.currency,
        lines,
      });
      this.totalLinesCount += 2;
      this.stats.committed += 1;

      return {
        ok: true,
        message: `Captured hold ${holdId} into journal ${entryId} -> ${dst.code}.`,
      };
    } finally {
      releaseLocks();
    }
  }

  public async executePosting(req: PostingRequest): Promise<PostingResult> {
    const start = performance.now();
    const trimmedKey = req.idempotencyKey.trim();
    const idemKey = `${req.tenantId}::${trimmedKey}`;
    const reqHash = computeRequestDigest(req);

    if (!trimmedKey) {
      this.stats.rejected422 += 1;
      return {
        ok: false,
        replayed: false,
        httpStatus: 422,
        message: 'Idempotency key is required.',
        retriesUsed: 0,
        durationMs: Number((performance.now() - start).toFixed(2)),
      };
    }

    if (req.legs.length < 2) {
      this.stats.rejected422 += 1;
      return {
        ok: false,
        replayed: false,
        httpStatus: 422,
        message: 'Double-entry posting requires at least 2 legs.',
        retriesUsed: 0,
        durationMs: Number((performance.now() - start).toFixed(2)),
      };
    }

    const cached = this.idempotencyStore.get(idemKey);
    if (cached) {
      this.stats.replayed += 1;
      if (cached.httpStatus === 409 || cached.requestHash !== reqHash) {
        this.stats.conflicts409 += 1;
        return {
          ok: false,
          replayed: true,
          httpStatus: 409,
          message: 'Idempotency conflict (409): key reused with different payload.',
          retriesUsed: 0,
          durationMs: Number((performance.now() - start).toFixed(2)),
        };
      }
      return {
        ok: cached.status === 'COMMITTED',
        replayed: true,
        httpStatus: cached.httpStatus,
        message: `Replayed (${cached.httpStatus}): ${cached.message}`,
        entry: cached.entry,
        retriesUsed: 0,
        durationMs: Number((performance.now() - start).toFixed(2)),
      };
    }

    let preNet = 0n;
    const accountIds: string[] = [];
    for (let i = 0; i < req.legs.length; i++) {
      const leg = req.legs[i];
      if (leg.deltaMinor === 0n) {
        this.stats.rejected422 += 1;
        return {
          ok: false,
          replayed: false,
          httpStatus: 422,
          message: 'Posting legs cannot have a zero delta.',
          retriesUsed: 0,
          durationMs: Number((performance.now() - start).toFixed(2)),
        };
      }
      preNet += leg.deltaMinor;
      accountIds.push(leg.accountId);
    }

    if (preNet !== 0n) {
      this.stats.rejected422 += 1;
      return {
        ok: false,
        replayed: false,
        httpStatus: 422,
        message: `Unbalanced journal entry rejected (net=${preNet.toString()} minor units).`,
        retriesUsed: 0,
        durationMs: Number((performance.now() - start).toFixed(2)),
      };
    }

    const maxRetries = 3;
    let retriesUsed = 0;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const releaseLocks = await this.lockQueue.acquireMany(accountIds);

      try {
        const lockedCached = this.idempotencyStore.get(idemKey);
        if (lockedCached) {
          this.stats.replayed += 1;
          const sameHash = lockedCached.requestHash === reqHash;
          if (!sameHash) this.stats.conflicts409 += 1;
          return {
            ok: sameHash && lockedCached.status === 'COMMITTED',
            replayed: true,
            httpStatus: sameHash ? lockedCached.httpStatus : 409,
            message: sameHash
              ? `Replayed (${lockedCached.httpStatus}): ${lockedCached.message}`
              : 'Idempotency conflict (409): key reused with different payload.',
            entry: sameHash ? lockedCached.entry : undefined,
            retriesUsed,
            durationMs: Number((performance.now() - start).toFixed(2)),
          };
        }

        if (req.simulateContention && attempt < maxRetries && Math.random() < 0.05) {
          retriesUsed += 1;
          releaseLocks();
          await delay(2 * (attempt + 1));
          continue;
        }
        const expectedVersions = new Map<string, number>();
        const netDeltaByAccount = new Map<string, bigint>();
        let expectedCurrency: CurrencyCode | null = null;

        for (let i = 0; i < req.legs.length; i++) {
          const leg = req.legs[i];
          const acc = this.accounts[leg.accountId];
          if (!acc) {
            return this.recordRejection(
              idemKey,
              reqHash,
              422,
              `Account ${leg.accountId} does not exist.`,
              retriesUsed,
              start
            );
          }
          if (acc.tenantId !== req.tenantId) {
            return this.recordRejection(
              idemKey,
              reqHash,
              422,
              `Cross-tenant posting rejected on ${acc.code}.`,
              retriesUsed,
              start
            );
          }
          if (expectedCurrency === null) {
            expectedCurrency = acc.currency;
          } else if (acc.currency !== expectedCurrency) {
            return this.recordRejection(
              idemKey,
              reqHash,
              422,
              `Currency mismatch: ${expectedCurrency} vs ${acc.currency}.`,
              retriesUsed,
              start
            );
          }
          expectedVersions.set(acc.id, acc.version);
          netDeltaByAccount.set(
            acc.id,
            (netDeltaByAccount.get(acc.id) ?? 0n) + leg.deltaMinor
          );
        }
        for (const [accId, netDelta] of netDeltaByAccount.entries()) {
          const acc = this.accounts[accId];
          const candidateAvailable = getAvailableMinor(acc) + netDelta;
          if (!acc.allowOverdraft && candidateAvailable < 0n) {
            return this.recordRejection(
              idemKey,
              reqHash,
              422,
              `Insufficient available funds in ${acc.code} (${formatMinor(getAvailableMinor(acc), acc.currency)} avail).`,
              retriesUsed,
              start
            );
          }
        }
        for (const [accId, expectedVer] of expectedVersions.entries()) {
          if (this.accounts[accId].version !== expectedVer) {
            retriesUsed += 1;
            throw new Error('OPTIMISTIC_VERSION_MISMATCH');
          }
        }

        const entryId = `je_${String(this.txCounter++).padStart(6, '0')}`;
        const currency = expectedCurrency!;
        const lines: JournalLine[] = new Array(req.legs.length);
        let grossCreditMinor = 0n;

        for (let i = 0; i < req.legs.length; i++) {
          const leg = req.legs[i];
          const acc = this.accounts[leg.accountId];
          if (leg.deltaMinor > 0n) {
            grossCreditMinor += leg.deltaMinor;
          }
          this.runningNetChecksum += leg.deltaMinor;
          lines[i] = {
            lineId: `${entryId}_L${i + 1}`,
            entryId,
            accountId: acc.id,
            accountCode: acc.code,
            deltaMinor: leg.deltaMinor,
            currency,
          };
        }

        for (const [accId, netDelta] of netDeltaByAccount.entries()) {
          const acc = this.accounts[accId];
          this.accounts[accId] = {
            ...acc,
            balanceMinor: acc.balanceMinor + netDelta,
            version: acc.version + 1,
          };
        }

        const entry: JournalEntry = {
          entryId,
          tenantId: req.tenantId,
          idempotencyKey: trimmedKey,
          reference: req.reference.trim() || 'Ledger Posting',
          postedAt: new Date().toISOString(),
          currency,
          lines,
        };

        this.entries.push(entry);
        this.totalLinesCount += lines.length;
        this.stats.committed += 1;
        this.stats.retries += retriesUsed;

        const msg = `Committed ${entryId} (${formatMinor(grossCreditMinor, currency)}, ${lines.length} legs)`;
        this.setIdempotency(idemKey, {
          requestHash: reqHash,
          status: 'COMMITTED',
          httpStatus: 201,
          message: msg,
          entry,
        });

        return {
          ok: true,
          replayed: false,
          httpStatus: 201,
          message: msg,
          entry,
          retriesUsed,
          durationMs: Number((performance.now() - start).toFixed(2)),
        };
      } catch (err) {
        if (err instanceof Error && err.message === 'OPTIMISTIC_VERSION_MISMATCH' && attempt < maxRetries) {
          releaseLocks();
          await delay(2 * (attempt + 1));
          continue;
        }
        throw err;
      } finally {
        releaseLocks();
      }
    }

    this.stats.conflicts409 += 1;
    this.stats.retries += retriesUsed;
    return {
      ok: false,
      replayed: false,
      httpStatus: 409,
      message: 'Serialization / version retries exhausted (SQLSTATE 40001).',
      retriesUsed,
      durationMs: Number((performance.now() - start).toFixed(2)),
    };
  }

  public getQuickHealth(): AuditReport {
    return {
      checkedAt: new Date().toLocaleTimeString(),
      unbalancedEntries: [],
      currencyMismatches: [],
      balanceDiscrepancies: [],
      totalEntries: this.entries.length,
      totalLines: this.totalLinesCount,
      runningNetChecksum: this.runningNetChecksum,
      healthy: this.runningNetChecksum === 0n,
    };
  }

  public runFullAudit(initialBalances: Record<string, bigint>): AuditReport {
    const unbalancedEntries: string[] = [];
    const currencyMismatches: string[] = [];
    const balanceDiscrepancies: string[] = [];

    const recomputedBalances: Record<string, bigint> = {};
    for (const accId of Object.keys(this.accounts)) {
      recomputedBalances[accId] = initialBalances[accId] ?? 0n;
    }

    let totalLines = 0;
    let totalChecksum = 0n;

    for (let i = 0; i < this.entries.length; i++) {
      const entry = this.entries[i];
      let net = 0n;
      for (let j = 0; j < entry.lines.length; j++) {
        const line = entry.lines[j];
        totalLines += 1;
        net += line.deltaMinor;
        totalChecksum += line.deltaMinor;
        if (line.currency !== entry.currency) {
          currencyMismatches.push(`${entry.entryId}/${line.lineId}`);
        }
        recomputedBalances[line.accountId] =
          (recomputedBalances[line.accountId] ?? 0n) + line.deltaMinor;
      }
      if (net !== 0n) {
        unbalancedEntries.push(`${entry.entryId} (net=${net.toString()})`);
      }
    }

    for (const acc of Object.values(this.accounts)) {
      const expected = recomputedBalances[acc.id] ?? 0n;
      if (acc.balanceMinor !== expected) {
        balanceDiscrepancies.push(
          `${acc.code}: actual=${acc.balanceMinor.toString()} vs journal_sum=${expected.toString()}`
        );
      }
    }

    return {
      checkedAt: new Date().toLocaleTimeString(),
      unbalancedEntries,
      currencyMismatches,
      balanceDiscrepancies,
      totalEntries: this.entries.length,
      totalLines,
      runningNetChecksum: totalChecksum,
      healthy:
        unbalancedEntries.length === 0 &&
        currencyMismatches.length === 0 &&
        balanceDiscrepancies.length === 0 &&
        totalChecksum === 0n,
    };
  }
}

export default function FinTechLedgerPage() {
  const initialSnapshotRef = useRef<Record<string, bigint>>(
    Object.fromEntries(
      Object.entries(createInitialAccounts()).map(([k, v]) => [k, v.balanceMinor])
    )
  );
  const engineRef = useRef<FinTechLedgerEngine>(new FinTechLedgerEngine(createInitialAccounts()));

  const [selectedTenantId, setSelectedTenantId] = useState<string>('ten_apex');
  const [accounts, setAccounts] = useState<Record<string, LedgerAccount>>(() => ({
    ...engineRef.current.accounts,
  }));
  const [recentEntries, setRecentEntries] = useState<JournalEntry[]>([]);
  const [holds, setHolds] = useState<HoldRecord[]>([]);
  const [stats, setStats] = useState<TelemetryStats>(() => ({ ...engineRef.current.stats }));
  const [activityLog, setActivityLog] = useState<string[]>([
    'Engine ready: pending holds/captures, optimistic version guard, LRU idempotency & 2,000-op benchmark.',
  ]);

  const [sourceId, setSourceId] = useState<string>('acc_apex_pool');
  const [destId, setDestId] = useState<string>('acc_apex_merch_a');
  const [feeAccountId, setFeeAccountId] = useState<string>('acc_apex_fee');
  const [splitFeeBps, setSplitFeeBps] = useState<string>('200');
  const [amountMajor, setAmountMajor] = useState<string>('1000.00');
  const [idempotencyKey, setIdempotencyKey] = useState<string>('idem_tx_1001');
  const [reference, setReference] = useState<string>('Settlement payout + 2% MDR split');
  const [holdAccountId, setHoldAccountId] = useState<string>('acc_apex_merch_a');
  const [holdAmountMajor, setHoldAmountMajor] = useState<string>('250.00');
  const [holdKey, setHoldKey] = useState<string>('hold_auth_501');
  const [captureDestId, setCaptureDestId] = useState<string>('acc_apex_pool');

  const [busy, setBusy] = useState<boolean>(false);
  const [auditReport, setAuditReport] = useState<AuditReport>(() =>
    engineRef.current.getQuickHealth()
  );

  const tenantAccounts = useMemo(
    () => Object.values(accounts).filter((a) => a.tenantId === selectedTenantId),
    [accounts, selectedTenantId]
  );

  const tenantHolds = useMemo(
    () => holds.filter((h) => h.tenantId === selectedTenantId),
    [holds, selectedTenantId]
  );

  const visibleTenantEntries = useMemo(() => {
    const filtered: JournalEntry[] = [];
    for (
      let i = recentEntries.length - 1;
      i >= 0 && filtered.length < VISIBLE_JOURNAL_LIMIT;
      i--
    ) {
      if (recentEntries[i].tenantId === selectedTenantId) {
        filtered.push(recentEntries[i]);
      }
    }
    return filtered;
  }, [recentEntries, selectedTenantId]);

  const syncUiFromEngine = useCallback((runExhaustiveAudit = false) => {
    setAccounts({ ...engineRef.current.accounts });
    setRecentEntries(engineRef.current.entries.slice(-200));
    setHolds([...engineRef.current.holds]);
    setStats({ ...engineRef.current.stats });
    setAuditReport(
      runExhaustiveAudit
        ? engineRef.current.runFullAudit(initialSnapshotRef.current)
        : engineRef.current.getQuickHealth()
    );
  }, []);

  const appendLog = useCallback((line: string) => {
    const ts = new Date().toLocaleTimeString();
    setActivityLog((prev) => [`[${ts}] ${line}`, ...prev.slice(0, 59)]);
  }, []);

  const handleTenantChange = useCallback((nextTenantId: string) => {
    setSelectedTenantId(nextTenantId);
    const matching = Object.values(engineRef.current.accounts).filter(
      (a) => a.tenantId === nextTenantId
    );
    if (matching.length >= 2) {
      setSourceId(matching[0].id);
      setDestId(matching[1].id);
      setFeeAccountId(matching[matching.length - 1].id);
      setHoldAccountId(matching[1].id);
      setCaptureDestId(matching[0].id);
    }
  }, []);

  const parseAmountToMinor = useCallback((raw: string): bigint | null => {
    const cleaned = raw.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
    const [wholePart, fracPart = ''] = cleaned.split('.');
    return BigInt(wholePart) * 100n + BigInt(fracPart.padEnd(2, '0'));
  }, []);

  const handleSingleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const grossMinor = parseAmountToMinor(amountMajor);
    if (grossMinor === null || grossMinor <= 0n) {
      appendLog('Rejected input: enter a valid positive currency amount (up to 2 decimals).');
      return;
    }

    const bps = Number.parseInt(splitFeeBps, 10);
    const validBps = Number.isFinite(bps) && bps > 0 && bps < 10_000 ? BigInt(bps) : 0n;
    const feeMinor =
      validBps > 0n && feeAccountId !== destId && feeAccountId !== sourceId
        ? (grossMinor * validBps) / 10_000n
        : 0n;
    const netDestMinor = grossMinor - feeMinor;

    const legs: PostingLegInput[] = [
      { accountId: sourceId, deltaMinor: -grossMinor },
      { accountId: destId, deltaMinor: netDestMinor },
    ];
    if (feeMinor > 0n) {
      legs.push({ accountId: feeAccountId, deltaMinor: feeMinor });
    }

    setBusy(true);
    try {
      const res = await engineRef.current.executePosting({
        tenantId: selectedTenantId,
        idempotencyKey,
        legs,
        reference,
        simulateContention: true,
      });
      syncUiFromEngine(false);
      appendLog(
        `HTTP ${res.httpStatus} | ${res.message} (retries=${res.retriesUsed}, ${res.durationMs}ms)`
      );
      if (res.ok && !res.replayed) {
        setIdempotencyKey(`idem_tx_${Math.floor(Math.random() * 9000 + 1000)}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceHold = async (e: React.FormEvent) => {
    e.preventDefault();
    const minor = parseAmountToMinor(holdAmountMajor);
    if (minor === null || minor <= 0n) {
      appendLog('Rejected hold: enter a valid positive amount.');
      return;
    }
    setBusy(true);
    try {
      const res = await engineRef.current.placeHold(
        selectedTenantId,
        holdAccountId,
        minor,
        holdKey
      );
      syncUiFromEngine(false);
      appendLog(res.message);
      if (res.ok) setHoldKey(`hold_auth_${Math.floor(Math.random() * 9000 + 1000)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleHoldAction = async (holdId: string, action: 'RELEASE' | 'CAPTURE') => {
    setBusy(true);
    try {
      const res = await engineRef.current.releaseOrCaptureHold(
        holdId,
        action,
        action === 'CAPTURE' ? captureDestId : undefined
      );
      syncUiFromEngine(false);
      appendLog(res.message);
    } finally {
      setBusy(false);
    }
  };

  const handleThroughputBenchmark = async () => {
    if (tenantAccounts.length < 2) return;
    setBusy(true);

    try {
      const accA = tenantAccounts[0].id;
      const accB = tenantAccounts[1].id;
      const batchId = Date.now();
      const totalOps = 2000;

      const tasks: Promise<PostingResult>[] = new Array(totalOps);
      for (let i = 0; i < totalOps; i++) {
        const keyIndex = i % 20 === 19 ? i - 1 : i;
        const forward = i % 2 === 0;
        tasks[i] = engineRef.current.executePosting({
          tenantId: selectedTenantId,
          idempotencyKey: `bench_${batchId}_${keyIndex}`,
          legs: [
            { accountId: forward ? accA : accB, deltaMinor: -100n },
            { accountId: forward ? accB : accA, deltaMinor: 100n },
          ],
          reference: `Benchmark op #${i}`,
          simulateContention: false,
        });
      }

      const t0 = performance.now();
      const results = await Promise.all(tasks);
      const elapsedMs = performance.now() - t0;

      syncUiFromEngine(true);

      const durations = results.map((r) => r.durationMs).sort((a, b) => a - b);
      const p50 = durations[Math.floor(durations.length * 0.5)] ?? 0;
      const p95 = durations[Math.floor(durations.length * 0.95)] ?? 0;
      const committed = results.filter((r) => r.ok && !r.replayed).length;
      const replayed = results.filter((r) => r.replayed).length;
      const throughput = Math.round((totalOps / elapsedMs) * 1000);

      appendLog(
        `Benchmark (${totalOps} ops in ${elapsedMs.toFixed(1)}ms = ${throughput.toLocaleString()} ops/s): committed=${committed}, replayed=${replayed}, p50=${p50}ms, p95=${p95}ms.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleExportSnapshot = useCallback(() => {
    const payload = {
      exportedAt: new Date().toISOString(),
      tenantId: selectedTenantId,
      stats,
      audit: {
        ...auditReport,
        runningNetChecksum: auditReport.runningNetChecksum.toString(),
      },
      accounts: Object.values(engineRef.current.accounts).map((a) => ({
        ...a,
        balanceMinor: a.balanceMinor.toString(),
        heldMinor: a.heldMinor.toString(),
        availableMinor: getAvailableMinor(a).toString(),
      })),
      holds: engineRef.current.holds.map((h) => ({
        ...h,
        amountMinor: h.amountMinor.toString(),
      })),
      recentEntries: engineRef.current.entries.slice(-50).map((e) => ({
        ...e,
        lines: e.lines.map((l) => ({ ...l, deltaMinor: l.deltaMinor.toString() })),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ledger-audit-${selectedTenantId}-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(url);
    appendLog('Exported JSON ledger & audit snapshot.');
  }, [appendLog, auditReport, selectedTenantId, stats]);

  const handleResetLedger = useCallback(() => {
    const fresh = createInitialAccounts();
    initialSnapshotRef.current = Object.fromEntries(
      Object.entries(fresh).map(([k, v]) => [k, v.balanceMinor])
    );
    engineRef.current = new FinTechLedgerEngine(fresh);
    syncUiFromEngine(true);
    setActivityLog(['[Reset] Ledger reset to clean initial balances, holds, and journal.']);
  }, [syncUiFromEngine]);

  const activeCurrency: CurrencyCode = useMemo(
    () => INITIAL_TENANTS.find((t) => t.id === selectedTenantId)?.defaultCurrency ?? 'INR',
    [selectedTenantId]
  );

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Multi-Tenant Double-Entry FinTech Ledger
            </h1>
            <p className="text-sm text-slate-400">
              Pending holds & captures, optimistic version checks, FIFO locks & 2,000-op benchmark
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="text-xs uppercase tracking-wider text-slate-400">
              Tenant
              <select
                value={selectedTenantId}
                onChange={(e) => handleTenantChange(e.target.value)}
                className="ml-2 rounded-md bg-slate-900 border border-slate-700 px-3 py-1.5 text-sm text-white"
              >
                {INITIAL_TENANTS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.defaultCurrency})
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              disabled={busy}
              onClick={handleThroughputBenchmark}
              className="rounded-md bg-amber-500/20 border border-amber-400/50 px-3 py-1.5 text-sm font-medium text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
            >
              Run 2,000-Op Benchmark
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => syncUiFromEngine(true)}
              className="rounded-md bg-emerald-500/20 border border-emerald-400/50 px-3 py-1.5 text-sm font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
            >
              Full Audit
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleExportSnapshot}
              className="rounded-md bg-indigo-500/20 border border-indigo-400/50 px-3 py-1.5 text-sm font-medium text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-50"
            >
              Export JSON
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleResetLedger}
              className="rounded-md bg-slate-800 border border-slate-700 px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-700 disabled:opacity-50"
            >
              Reset
            </button>
          </div>
        </header>

        {/* Telemetry Strip */}
        <section className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-lg bg-slate-900 border border-slate-800 px-4 py-2.5">
            <div className="text-[11px] uppercase text-slate-400">Committed Ops</div>
            <div className="text-lg font-mono font-bold text-emerald-300">{stats.committed}</div>
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 px-4 py-2.5">
            <div className="text-[11px] uppercase text-slate-400">Idempotent Replays</div>
            <div className="text-lg font-mono font-bold text-indigo-300">{stats.replayed}</div>
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 px-4 py-2.5">
            <div className="text-[11px] uppercase text-slate-400">409 Conflicts</div>
            <div className="text-lg font-mono font-bold text-amber-300">{stats.conflicts409}</div>
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 px-4 py-2.5">
            <div className="text-[11px] uppercase text-slate-400">422 Rejections</div>
            <div className="text-lg font-mono font-bold text-rose-300">{stats.rejected422}</div>
          </div>
          <div className="rounded-lg bg-slate-900 border border-slate-800 px-4 py-2.5">
            <div className="text-[11px] uppercase text-slate-400">Optimistic / Lock Retries</div>
            <div className="text-lg font-mono font-bold text-cyan-300">{stats.retries}</div>
          </div>
        </section>

        {/* Audit Banner */}
        <section
          className={`rounded-lg border p-4 flex flex-wrap items-center justify-between gap-4 ${
            auditReport.healthy
              ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
              : 'bg-rose-950/40 border-rose-800/60 text-rose-200'
          }`}
        >
          <div className="space-y-1">
            <div className="text-sm font-semibold">
              Ledger Invariant Status:{' '}
              {auditReport.healthy
                ? 'HEALTHY — Zero-sum postings verified & account balances match journal'
                : 'VIOLATION DETECTED'}
            </div>
            <div className="text-xs text-slate-300">
              Checked at {auditReport.checkedAt} · Entries: {auditReport.totalEntries} · Lines:{' '}
              {auditReport.totalLines} · Checksum: {auditReport.runningNetChecksum.toString()} ·
              Drift: {auditReport.balanceDiscrepancies.length}
            </div>
          </div>
          <span className="text-xs font-mono px-2.5 py-1 rounded bg-slate-900/80 border border-slate-700">
            AVAILABLE = POSTED - HELD
          </span>
        </section>

        {/* Accounts Grid */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Chart of Accounts ({selectedTenantId})
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {tenantAccounts.map((acc) => {
              const avail = getAvailableMinor(acc);
              return (
                <div
                  key={acc.id}
                  className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-indigo-300">{acc.code}</span>
                    <span className="uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      {acc.type}
                    </span>
                  </div>
                  <div className="font-medium text-white">{acc.name}</div>
                  <div className="text-xl font-bold font-mono text-emerald-300">
                    {formatMinor(acc.balanceMinor, acc.currency)}
                  </div>
                  <div className="text-xs font-mono text-slate-300 flex justify-between">
                    <span>Avail: {formatMinor(avail, acc.currency)}</span>
                    <span className="text-amber-300">
                      Held: {formatMinor(acc.heldMinor, acc.currency)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 flex justify-between pt-1 border-t border-slate-800/80">
                    <span>{acc.allowOverdraft ? 'Overdraft OK' : 'No Overdraft'}</span>
                    <span>v{acc.version}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Transfer Form + Live Execution Log */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleSingleTransfer}
            className="lg:col-span-5 rounded-lg bg-slate-900 border border-slate-800 p-5 space-y-4"
          >
            <h2 className="text-base font-semibold text-white">Post Atomic Multi-Leg Transfer</h2>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Source Account (Debit)</label>
              <select
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              >
                {tenantAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name} (Avail {formatMinor(getAvailableMinor(a), a.currency)})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Primary Credit Account</label>
                <select
                  value={destId}
                  onChange={(e) => setDestId(e.target.value)}
                  className="w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                >
                  {tenantAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Fee Split Account</label>
                <select
                  value={feeAccountId}
                  onChange={(e) => setFeeAccountId(e.target.value)}
                  className="w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
                >
                  {tenantAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Gross ({activeCurrency})
                </label>
                <input
                  type="text"
                  value={amountMajor}
                  onChange={(e) => setAmountMajor(e.target.value)}
                  className="w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Fee (bps)</label>
                <input
                  type="text"
                  value={splitFeeBps}
                  onChange={(e) => setSplitFeeBps(e.target.value)}
                  placeholder="200"
                  className="w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono text-white"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Idempotency Key</label>
                <input
                  type="text"
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                  className="w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Reference</label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-md bg-indigo-600 hover:bg-indigo-500 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {busy ? 'Executing Transaction...' : 'Commit Multi-Leg Entry'}
            </button>
          </form>

          <div className="lg:col-span-7 rounded-lg bg-slate-900 border border-slate-800 p-5 flex flex-col">
            <h2 className="text-base font-semibold text-white mb-3">
              Engine Execution & Benchmark Log
            </h2>
            <div className="flex-1 rounded-md bg-slate-950 border border-slate-800 p-3 font-mono text-xs space-y-1.5 max-h-80 overflow-y-auto">
              {activityLog.map((line, i) => (
                <div key={`${i}-${line.slice(0, 16)}`} className="text-slate-300">
                  {line}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pending Holds & Captures */}
        <section className="rounded-lg bg-slate-900 border border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-white">
              Pending Funds Holds & Settlement Captures ({tenantHolds.length})
            </h2>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Capture Target:</span>
              <select
                value={captureDestId}
                onChange={(e) => setCaptureDestId(e.target.value)}
                className="rounded bg-slate-950 border border-slate-700 px-2 py-1 text-white"
              >
                {tenantAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <form onSubmit={handlePlaceHold} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={holdAccountId}
              onChange={(e) => setHoldAccountId(e.target.value)}
              className="rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white"
            >
              {tenantAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} — {a.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={holdAmountMajor}
              onChange={(e) => setHoldAmountMajor(e.target.value)}
              placeholder="250.00"
              className="rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono text-white"
            />
            <input
              type="text"
              value={holdKey}
              onChange={(e) => setHoldKey(e.target.value)}
              placeholder="hold_auth_501"
              className="rounded-md bg-slate-950 border border-slate-700 px-3 py-2 text-sm font-mono text-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-amber-600 hover:bg-amber-500 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Place Funds Hold
            </button>
          </form>

          {tenantHolds.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 uppercase">
                    <th className="py-2 pr-4">Hold ID</th>
                    <th className="py-2 pr-4">Account</th>
                    <th className="py-2 pr-4">Amount</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {tenantHolds.map((h) => (
                    <tr key={h.holdId}>
                      <td className="py-2 pr-4 font-mono text-amber-300">{h.holdId}</td>
                      <td className="py-2 pr-4 font-mono text-slate-300">{h.accountCode}</td>
                      <td className="py-2 pr-4 font-mono text-white">
                        {formatMinor(h.amountMinor, h.currency)}
                      </td>
                      <td className="py-2 pr-4 font-mono">{h.status}</td>
                      <td className="py-2 space-x-2">
                        {h.status === 'ACTIVE' ? (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleHoldAction(h.holdId, 'CAPTURE')}
                              className="px-2.5 py-1 rounded bg-emerald-600/30 border border-emerald-500/50 text-emerald-200 hover:bg-emerald-600/40"
                            >
                              Capture
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleHoldAction(h.holdId, 'RELEASE')}
                              className="px-2.5 py-1 rounded bg-slate-800 border border-slate-600 text-slate-200 hover:bg-slate-700"
                            >
                              Release
                            </button>
                          </>
                        ) : (
                          <span className="text-slate-500">Settled</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="rounded-lg bg-slate-900 border border-slate-800 p-5 space-y-3">
          <h2 className="text-base font-semibold text-white">
            Immutable Journal Entries (Showing latest {visibleTenantEntries.length} of{' '}
            {auditReport.totalEntries})
          </h2>
          {visibleTenantEntries.length === 0 ? (
            <p className="text-sm text-slate-400">
              No journal postings yet for this tenant. Submit a transfer, capture a hold, or run the
              2,000-op benchmark.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 uppercase">
                    <th className="py-2 pr-4">Entry ID</th>
                    <th className="py-2 pr-4">Idempotency Key</th>
                    <th className="py-2 pr-4">Reference</th>
                    <th className="py-2 pr-4">Posting Lines (Dr / Cr)</th>
                    <th className="py-2">Net Sum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {visibleTenantEntries.map((entry) => {
                    const net = entry.lines.reduce((acc, l) => acc + l.deltaMinor, 0n);
                    return (
                      <tr key={entry.entryId} className="align-top">
                        <td className="py-2.5 pr-4 font-mono text-indigo-300">{entry.entryId}</td>
                        <td className="py-2.5 pr-4 font-mono text-slate-300">
                          {entry.idempotencyKey}
                        </td>
                        <td className="py-2.5 pr-4 text-slate-300">{entry.reference}</td>
                        <td className="py-2.5 pr-4 font-mono space-y-1">
                          {entry.lines.map((line) => (
                            <div key={line.lineId}>
                              <span className="text-slate-400">{line.accountCode}:</span>{' '}
                              <span
                                className={
                                  line.deltaMinor < 0n ? 'text-rose-300' : 'text-emerald-300'
                                }
                              >
                                {line.deltaMinor < 0n ? 'DR ' : 'CR '}
                                {formatMinor(
                                  line.deltaMinor < 0n ? -line.deltaMinor : line.deltaMinor,
                                  line.currency
                                )}
                              </span>
                            </div>
                          ))}
                        </td>
                        <td className="py-2.5 font-mono text-emerald-300">
                          {net === 0n ? '0.00 (Balanced)' : net.toString()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
