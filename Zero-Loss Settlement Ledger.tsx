"use client";

import React, { useOptimistic, useState, useTransition } from "react";

type CurrencyCode = "INR" | "USD";
type MinorUnits = bigint & { readonly __brand: "MinorUnits" };
type IdempotencyKey = string & { readonly __brand: "IdempotencyKey" };
type ReconciliationStatus = "MATCHED" | "DISCREPANCY" | "PENDING_SETTLEMENT" | "REVERSED";

function toMinorUnits(raw: string): MinorUnits | null {
  const cleaned = raw.trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const val = BigInt(cleaned);
  if (val <= 0n) return null;
  return val as MinorUnits;
}

function formatMoney(amount: MinorUnits, currency: CurrencyCode): string {
  const whole = amount / 100n;
  const frac = (amount % 100n).toString().padStart(2, "0");
  const symbol = currency === "INR" ? "₹" : "$";
  return `${symbol}${whole.toLocaleString("en-IN")}.${frac}`;
}

export interface SettlementRecord {
  id: string;
  referenceId: string;
  currency: CurrencyCode;
  capturedMinor: MinorUnits;
  refundedMinor: MinorUnits;
  settledMinor: MinorUnits;
  status: ReconciliationStatus;
  optimisticTag?: "PENDING_REFUND";
}

type RefundActionResult =
  | { ok: true; updated: SettlementRecord }
  | { ok: false; code: "INVALID_AMOUNT" | "EXCEEDS_CAPTURE" | "IDEMPOTENCY_CONFLICT" | "NETWORK_ERROR"; message: string };

interface Props {
  initialItems: SettlementRecord[];
  onSubmitRefund?: (input: {
    recordId: string;
    refundMinor: MinorUnits;
    idempotencyKey: IdempotencyKey;
  }) => Promise<RefundActionResult>;
}

async function defaultMockRefundAction(input: {
  recordId: string;
  refundMinor: MinorUnits;
  idempotencyKey: IdempotencyKey;
}): Promise<RefundActionResult> {
  await new Promise((r) => setTimeout(r, 450));
  if (input.idempotencyKey.endsWith("FAIL")) {
    return {
      ok: false,
      code: "NETWORK_ERROR",
      message: `Simulated failure for key ${input.idempotencyKey}. Optimistic state rolled back.`,
    };
  }
  return {
    ok: true,
    updated: {
      id: input.recordId,
      referenceId: `SET-${input.recordId.toUpperCase()}`,
      currency: "INR",
      capturedMinor: 250000n as MinorUnits,
      refundedMinor: input.refundMinor,
      settledMinor: (250000n - input.refundMinor) as MinorUnits,
      status: "DISCREPANCY",
    },
  };
}

export default function LedgerReconciliationWorkspace({
  initialItems,
  onSubmitRefund = defaultMockRefundAction,
}: Props) {
  const [items, setItems] = useState<SettlementRecord[]>(initialItems);
  const [selectedId, setSelectedId] = useState<string>(initialItems[0]?.id ?? "");
  const [refundInput, setRefundInput] = useState<string>("50000");
  const [idempotencyInput, setIdempotencyInput] = useState<string>("idem_ref_001");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const [optimisticItems, applyOptimisticRefund] = useOptimistic<
    SettlementRecord[],
    { recordId: string; refundMinor: MinorUnits }
  >(items, (state, action) =>
    state.map((row) => {
      if (row.id !== action.recordId) return row;
      const nextRefunded = (row.refundedMinor + action.refundMinor) as MinorUnits;
      const nextSettled =
        row.settledMinor > action.refundMinor
          ? ((row.settledMinor - action.refundMinor) as MinorUnits)
          : (0n as MinorUnits);
      return {
        ...row,
        refundedMinor: nextRefunded,
        settledMinor: nextSettled,
        status: "DISCREPANCY",
        optimisticTag: "PENDING_REFUND",
      };
    })
  );

  const activeRecord = optimisticItems.find((r) => r.id === selectedId) ?? optimisticItems[0];

  function handleRefundSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorBanner(null);

    if (!activeRecord) return;
    const parsedMinor = toMinorUnits(refundInput);
    if (!parsedMinor) {
      setErrorBanner("Enter a positive integer in minor units (paise/cents).");
      return;
    }

    const remainingCapturable = (activeRecord.capturedMinor - activeRecord.refundedMinor) as MinorUnits;
    if (parsedMinor > remainingCapturable) {
      setErrorBanner(
        `Refund exceeds remaining capturable amount (${formatMoney(remainingCapturable, activeRecord.currency)}).`
      );
      return;
    }

    const cleanKey = idempotencyInput.trim();
    if (!cleanKey) {
      setErrorBanner("Idempotency key is required.");
      return;
    }

    const recordId = activeRecord.id;
    const idempotencyKey = cleanKey as IdempotencyKey;

    startTransition(async () => {
      applyOptimisticRefund({ recordId, refundMinor: parsedMinor });
      const res = await onSubmitRefund({ recordId, refundMinor: parsedMinor, idempotencyKey });

      if (!res.ok) {
        setErrorBanner(`[${res.code}] ${res.message}`);
        return;
      }

      setItems((prev) =>
        prev.map((row) => (row.id === res.updated.id ? { ...res.updated, optimisticTag: undefined } : row))
      );
      setIdempotencyInput(`idem_ref_${Math.floor(Math.random() * 900 + 100)}`);
    });
  }

  return (
    <section className="mx-auto max-w-4xl space-y-6 p-6 font-sans">
      <header className="border-b pb-4">
        <h1 className="text-xl font-semibold">Settlement Reconciliation & Partial Refund</h1>
        <p className="text-sm text-neutral-600">
          Minor-unit integer math, idempotency keys, and optimistic rollback on rejected actions.
        </p>
      </header>

      {errorBanner && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          {errorBanner}
        </div>
      )}

      <div className="overflow-x-auto rounded border">
        <table className="w-full text-left text-sm">
          <thead className="bg-neutral-50 border-b">
            <tr>
              <th className="p-3">Reference</th>
              <th className="p-3">Captured</th>
              <th className="p-3">Refunded</th>
              <th className="p-3">Settled</th>
              <th className="p-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {optimisticItems.map((row) => (
              <tr
                key={row.id}
                onClick={() => setSelectedId(row.id)}
                className={`cursor-pointer border-b ${row.id === activeRecord?.id ? "bg-neutral-100" : ""}`}
              >
                <td className="p-3 font-mono">{row.referenceId}</td>
                <td className="p-3">{formatMoney(row.capturedMinor, row.currency)}</td>
                <td className="p-3">{formatMoney(row.refundedMinor, row.currency)}</td>
                <td className="p-3">{formatMoney(row.settledMinor, row.currency)}</td>
                <td className="p-3">
                  <span>{row.status}</span>
                  {row.optimisticTag && (
                    <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                      {row.optimisticTag}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {activeRecord && (
        <form onSubmit={handleRefundSubmit} className="grid gap-4 rounded border p-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-neutral-700">
              Refund (Minor Units, {activeRecord.currency})
            </label>
            <input
              type="text"
              value={refundInput}
              onChange={(e) => setRefundInput(e.target.value)}
              className="mt-1 w-full rounded border px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-neutral-700">
              Idempotency Key (end with FAIL to test rollback)
            </label>
            <input
              type="text"
              value={idempotencyInput}
              onChange={(e) => setIdempotencyInput(e.target.value)}
              className="mt-1 w-full rounded border px-3 py-2 text-sm font-mono"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={isPending}
              className="w-full rounded bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {isPending ? "Posting Refund..." : `Refund ${activeRecord.referenceId}`}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
