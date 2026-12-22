import type { JobInvoiceSummary, LaborLogRecord, PartLogRecord } from '../types';

export interface LocalWorkTotals {
  laborTotal: number;
  baseFeeTotal: number;
  partsClientTotal: number;
  partsCostTotal: number;
  grandTotal: number;
}

export interface JobPaymentViewModel {
  /** Authoritative total due shown in GE-Automotive (local logged fields unless finalized invoice). */
  totalDue: number;
  /** Total shop parts cost (expenses) logged in GE-Automotive. */
  partsExpenseTotal: number;
  /** Amount already recorded as paid. */
  paid: number;
  /** Remaining balance due = max(0, totalDue - paid). */
  balance: number;
  /** Whether the job should be treated as Paid in GE-Automotive. */
  fullyPaid: boolean;
  /** True when totals come from GE-Automotive's own logged fields rather than a finalized GlassExpense invoice. */
  fromLocalFields: boolean;
}

const round2 = (n: number) => Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;

export function computeLocalWorkTotals(
  laborLogs: ReadonlyArray<{ data: LaborLogRecord } | LaborLogRecord>,
  partLogs: ReadonlyArray<{ data: PartLogRecord } | PartLogRecord>,
): LocalWorkTotals {
  let laborTotal = 0;
  let baseFeeTotal = 0;
  for (const item of laborLogs) {
    const l = 'data' in item ? item.data : item;
    laborTotal += (Number(l.hours) || 0) * (Number(l.rate) || 0);
    if (l.includeBaseFee && (Number(l.baseFee) || 0) > 0) {
      baseFeeTotal += Number(l.baseFee) || 0;
    }
  }
  let partsClientTotal = 0;
  let partsCostTotal = 0;
  for (const item of partLogs) {
    const p = 'data' in item ? item.data : item;
    const qty = Number(p.quantity) || 1;
    partsClientTotal += (Number(p.unitPrice) || 0) * qty;
    partsCostTotal += (Number(p.unitCost) || 0) * qty;
  }
  laborTotal = round2(laborTotal);
  baseFeeTotal = round2(baseFeeTotal);
  partsClientTotal = round2(partsClientTotal);
  partsCostTotal = round2(partsCostTotal);
  const grandTotal = round2(laborTotal + baseFeeTotal + partsClientTotal);
  return { laborTotal, baseFeeTotal, partsClientTotal, partsCostTotal, grandTotal };
}

/**
 * Computes GE-Automotive's Payment Status view model.
 * Never pulls an unfinalized GlassExpense Estimate's total — always uses GE-Automotive's own
 * logged labor, base fee, and parts fields until an invoice is finalized in GlassExpense.
 */
export function computeJobPaymentView(
  local: LocalWorkTotals,
  invoiceSummary: JobInvoiceSummary | null | undefined,
): JobPaymentViewModel {
  const paid = round2(Number(invoiceSummary?.paid) || 0);
  const isFinalInvoice = invoiceSummary?.docType === 'invoice';

  if (isFinalInvoice && invoiceSummary) {
    const totalDue = round2(Number(invoiceSummary.grandTotal) || 0);
    const balance = Math.max(0, round2(totalDue - paid));
    const fullyPaid = invoiceSummary.fullyPaid || (totalDue > 0 && balance <= 0.005);
    return {
      totalDue,
      partsExpenseTotal: local.partsCostTotal,
      paid,
      balance,
      fullyPaid,
      fromLocalFields: false,
    };
  }

  // Estimate or no invoice yet: strictly derive Total Due / Balance from GE-Automotive's own fields.
  const totalDue = local.grandTotal;
  const balance = Math.max(0, round2(totalDue - paid));
  const fullyPaid = (totalDue > 0 && balance <= 0.005)
    || (invoiceSummary?.status === 'Paid' && paid > 0 && totalDue === 0);
  return {
    totalDue,
    partsExpenseTotal: local.partsCostTotal,
    paid,
    balance,
    fullyPaid,
    fromLocalFields: true,
  };
}
