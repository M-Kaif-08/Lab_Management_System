import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CreditCard,
  Receipt,
  Plus,
  Search,
  X,
  Download,
  RotateCcw,
  Ban,
  AlertTriangle,
  CheckCircle2,
  Wallet,
  Users,
  History
} from 'lucide-react';
import { apiDownload, apiRequest } from '../../lib/api.js';
import { useAuthStore } from '../../stores/authStore.js';

interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  orderNumber?: string;
  status: string;
  paymentState: string;
  currencyCode: string;
  subtotal: string;
  discountTotal: string;
  total: string;
  adjustedTotal: string;
  netPaid: string;
  outstanding: string;
  refundDue: string;
  issuedAt: string;
  issuedByName?: string;
  patientSnapshot?: any;
  items?: InvoiceItemRow[];
  adjustments?: AdjustmentRow[];
  payments?: PaymentRow[];
  returns?: ReturnRow[];
  voidReason?: string | null;
  voidedAt?: string | null;
}

interface InvoiceItemRow {
  id: string;
  orderItemId: string;
  description: string;
  unitPrice: string;
  discountAmount: string;
  discountReason?: string | null;
  lineTotal: string;
}

interface AdjustmentRow {
  id: string;
  kind: 'debit' | 'credit';
  amount: string;
  reason: string;
  createdAt: string;
  reversesAdjustmentId?: string | null;
}

interface PaymentRow {
  id: string;
  amount: string;
  returnedAmount: string;
  method: string;
  externalReference?: string | null;
  receiptNumber?: string | null;
  receivedAt: string;
  recordedBy: string;
}

interface ReturnRow {
  id: string;
  paymentId: string;
  kind: 'refund' | 'reversal';
  amount: string;
  reason: string;
  method: string;
  occurredAt: string;
  recordedBy: string;
}

interface ReceiptSummary {
  id: string;
  receiptNumber: string;
  paymentId?: string | null;
  returnId?: string | null;
  createdAt: string;
  issuedByName?: string;
  contentSnapshot: any;
}

interface FinancialGrant {
  id: string;
  staffId: string;
  permission: string;
  staffName?: string;
  createdAt: string;
}

interface EligibleStaff {
  id: string;
  username: string;
  fullName: string;
  isActive: boolean;
  financialPermissions: string[];
}

type Tab = 'invoices' | 'outstanding' | 'receipts' | 'grants';

const FINANCIAL_PERMISSIONS = ['discount', 'invoice_adjust', 'refund', 'payment_reverse'] as const;

const money = (value: string | number | null | undefined) =>
  Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const newKey = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

const STATE_STYLES: Record<string, string> = {
  unpaid: 'bg-slate-100 text-slate-700',
  partially_paid: 'bg-amber-100 text-amber-700',
  paid: 'bg-emerald-100 text-emerald-700',
  overpaid: 'bg-sky-100 text-sky-700',
  void: 'bg-red-100 text-red-700'
};

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:items-center">
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h3 className="text-sm font-bold text-slate-800">{title}</h3>
          <button onClick={onClose} className=" rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[75vh] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</span>
      {children}
    </label>
  );
}

const inputClass =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100';

export function BillingPage() {
  const user = useAuthStore((s) => s.user);
  const canManage = user?.permissions?.includes('billing:manage') || false;
  const canGrant = user?.permissions?.includes('staff:manage') || false;

  const [tab, setTab] = useState<Tab>('invoices');
  const [invoices, setInvoices] = useState<InvoiceSummary[]>([]);
  const [query, setQuery] = useState('');
  const [outstandingOnly, setOutstandingOnly] = useState(false);
  const [selected, setSelected] = useState<InvoiceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [grants, setGrants] = useState<string[]>([]);
  const [outstandingData, setOutstandingData] = useState<{ items: InvoiceSummary[]; totalOutstanding: string; count: number } | null>(null);
  const [receipts, setReceipts] = useState<ReceiptSummary[]>([]);

  // Issuance
  const [issueOpen, setIssueOpen] = useState(false);
  const [orderQuery, setOrderQuery] = useState('');
  const [orderResults, setOrderResults] = useState<any[]>([]);
  const [issueOrder, setIssueOrder] = useState<any | null>(null);
  const [discounts, setDiscounts] = useState<Record<string, { amount: string; reason: string }>>({});

  // Payment
  const [paymentTarget, setPaymentTarget] = useState<InvoiceSummary | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentTime, setPaymentTime] = useState('');

  // Adjustment
  const [adjustTarget, setAdjustTarget] = useState<InvoiceSummary | null>(null);
  const [adjustKind, setAdjustKind] = useState<'debit' | 'credit'>('credit');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  // Void
  const [voidTarget, setVoidTarget] = useState<InvoiceSummary | null>(null);
  const [voidReason, setVoidReason] = useState('');

  // Reversal of an adjustment
  const [reverseTarget, setReverseTarget] = useState<{ invoice: InvoiceSummary; adjustment: AdjustmentRow } | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  // Refund / payment reversal
  const [returnTarget, setReturnTarget] = useState<{ invoice: InvoiceSummary; payment: PaymentRow } | null>(null);
  const [returnKind, setReturnKind] = useState<'refund' | 'reversal'>('refund');
  const [returnAmount, setReturnAmount] = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [returnMethod, setReturnMethod] = useState('cash');

  // Receipt detail
  const [receiptDetail, setReceiptDetail] = useState<ReceiptSummary | null>(null);

  // Grants
  const [eligibleStaff, setEligibleStaff] = useState<EligibleStaff[]>([]);
  const [allGrants, setAllGrants] = useState<FinancialGrant[]>([]);

  const canDiscount = grants.includes('discount');

  const clearMessages = () => {
    setError(null);
    setNotice(null);
  };

  const loadGrants = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: FinancialGrant[] }>('/financial-permissions/me');
      setGrants(res.items.map((grant) => grant.permission));
    } catch {
      setGrants(user?.financialPermissions || []);
    }
  }, [user?.financialPermissions]);

  const loadInvoices = useCallback(async () => {
    if (!canManage) return;
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (query) params.set('query', query);
      if (outstandingOnly) params.set('outstandingOnly', 'true');
      params.set('limit', '100');
      const res = await apiRequest<{ items: InvoiceSummary[] }>(`/invoices?${params.toString()}`);
      setInvoices(res.items);
    } catch (err: any) {
      setError(err.message || 'Failed to load invoices');
    } finally {
      setLoading(false);
    }
  }, [canManage, query, outstandingOnly]);

  const loadOutstanding = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: InvoiceSummary[]; totalOutstanding: string; count: number }>('/invoices/outstanding');
      setOutstandingData(res);
    } catch (err: any) {
      setError(err.message || 'Failed to load outstanding balances');
    }
  }, []);

  const loadReceipts = useCallback(async () => {
    try {
      const res = await apiRequest<{ items: ReceiptSummary[] }>('/receipts?limit=100');
      setReceipts(res.items);
    } catch (err: any) {
      setError(err.message || 'Failed to load receipts');
    }
  }, []);

  const loadGrantAdmin = useCallback(async () => {
    if (!canGrant) return;
    try {
      const [staffRes, grantsRes] = await Promise.all([
        apiRequest<{ items: EligibleStaff[] }>('/financial-permissions/staff'),
        apiRequest<{ items: FinancialGrant[] }>('/financial-permissions')
      ]);
      setEligibleStaff(staffRes.items);
      setAllGrants(grantsRes.items);
    } catch (err: any) {
      setError(err.message || 'Failed to load financial grants');
    }
  }, [canGrant]);

  useEffect(() => {
    loadGrants();
  }, [loadGrants]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (tab === 'invoices') loadInvoices();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [tab, loadInvoices]);

  useEffect(() => {
    if (tab === 'outstanding') loadOutstanding();
    if (tab === 'receipts') loadReceipts();
    if (tab === 'grants') loadGrantAdmin();
  }, [tab, loadOutstanding, loadReceipts, loadGrantAdmin]);

  const openInvoice = async (invoiceId: string) => {
    try {
      clearMessages();
      setDetailLoading(true);
      const res = await apiRequest<InvoiceSummary>(`/invoices/${invoiceId}`);
      setSelected(res);
    } catch (err: any) {
      setError(err.message || 'Failed to load invoice');
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshInvoice = async (invoiceId: string) => {
    const res = await apiRequest<InvoiceSummary>(`/invoices/${invoiceId}`);
    setSelected(res);
    if (tab === 'outstanding') loadOutstanding();
    loadInvoices();
  };

  // ------------------------------------------------------------------ issue

  const openIssue = async () => {
    clearMessages();
    setIssueOpen(true);
    setIssueOrder(null);
    setDiscounts({});
    setOrderQuery('');
    await searchOrders('');
  };

  const searchOrders = async (value: string) => {
    try {
      const res = await apiRequest<{ items: any[] }>(`/orders?limit=50&query=${encodeURIComponent(value)}`);
      setOrderResults(res.items.filter((order) => order.status !== 'cancelled'));
    } catch (err: any) {
      setError(err.message || 'Failed to search orders');
    }
  };

  const pickOrder = async (orderId: string) => {
    try {
      clearMessages();
      const res = await apiRequest<any>(`/orders/${orderId}`);
      setIssueOrder(res);
      setDiscounts({});
    } catch (err: any) {
      setError(err.message || 'Failed to load order');
    }
  };

  const submitIssue = async () => {
    if (!issueOrder) return;
    try {
      setBusy(true);
      clearMessages();
      const lineDiscounts = Object.entries(discounts)
        .filter(([, value]) => value.amount && Number(value.amount) > 0)
        .map(([orderItemId, value]) => ({
          orderItemId,
          discountAmount: value.amount,
          discountReason: value.reason
        }));
      const res = await apiRequest<InvoiceSummary>('/invoices/issue', {
        method: 'POST',
        body: JSON.stringify({
          orderId: issueOrder.id,
          idempotencyKey: newKey(),
          lineDiscounts
        })
      });
      setIssueOpen(false);
      setTab('invoices');
      setNotice(`Invoice ${res.invoiceNumber} issued`);
      setSelected(res);
      loadInvoices();
    } catch (err: any) {
      setError(err.message || 'Failed to issue invoice');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------- payment

  const openPayment = (invoice: InvoiceSummary) => {
    clearMessages();
    setPaymentTarget(invoice);
    setPaymentAmount(invoice.outstanding);
    setPaymentMethod('cash');
    setPaymentReference('');
    setPaymentTime('');
  };

  const submitPayment = async () => {
    if (!paymentTarget) return;
    try {
      setBusy(true);
      clearMessages();
      const body: any = {
        invoiceId: paymentTarget.id,
        amount: paymentAmount,
        method: paymentMethod,
        externalReference: paymentReference || null,
        idempotencyKey: newKey()
      };
      if (paymentTime) body.receivedAt = new Date(paymentTime).toISOString();
      const res = await apiRequest<ReceiptSummary>('/payments', {
        method: 'POST',
        body: JSON.stringify(body)
      });
      setPaymentTarget(null);
      setNotice(`Payment recorded. Receipt ${res.receiptNumber}.`);
      await refreshInvoice(paymentTarget.id);
    } catch (err: any) {
      setError(err.message || 'Failed to record payment');
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------- adjustment

  const openAdjust = (invoice: InvoiceSummary) => {
    clearMessages();
    setAdjustTarget(invoice);
    setAdjustKind('credit');
    setAdjustAmount('');
    setAdjustReason('');
  };

  const submitAdjust = async () => {
    if (!adjustTarget) return;
    try {
      setBusy(true);
      clearMessages();
      const res = await apiRequest<InvoiceSummary>(`/invoices/${adjustTarget.id}/adjustments`, {
        method: 'POST',
        body: JSON.stringify({
          kind: adjustKind,
          amount: adjustAmount,
          reason: adjustReason,
          idempotencyKey: newKey()
        })
      });
      setAdjustTarget(null);
      setSelected(res);
      setNotice('Adjustment recorded');
      loadInvoices();
    } catch (err: any) {
      setError(err.message || 'Failed to record adjustment');
    } finally {
      setBusy(false);
    }
  };

  const submitReverseAdjustment = async () => {
    if (!reverseTarget) return;
    try {
      setBusy(true);
      clearMessages();
      const res = await apiRequest<InvoiceSummary>(
        `/invoices/${reverseTarget.invoice.id}/adjustments/${reverseTarget.adjustment.id}/reverse`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: reverseReason, idempotencyKey: newKey() })
        }
      );
      setReverseTarget(null);
      setSelected(res);
      setNotice('Adjustment reversed');
      loadInvoices();
    } catch (err: any) {
      setError(err.message || 'Failed to reverse adjustment');
    } finally {
      setBusy(false);
    }
  };

  // ------------------------------------------------------------------ void

  const submitVoid = async () => {
    if (!voidTarget) return;
    try {
      setBusy(true);
      clearMessages();
      const res = await apiRequest<InvoiceSummary>(`/invoices/${voidTarget.id}/void`, {
        method: 'POST',
        body: JSON.stringify({ reason: voidReason, idempotencyKey: newKey() })
      });
      setVoidTarget(null);
      setSelected(res);
      setNotice('Invoice voided');
      loadInvoices();
    } catch (err: any) {
      setError(err.message || 'Failed to void invoice');
    } finally {
      setBusy(false);
    }
  };

  // ---------------------------------------------------------------- returns

  const openReturn = (invoice: InvoiceSummary, payment: PaymentRow, kind: 'refund' | 'reversal') => {
    clearMessages();
    setReturnTarget({ invoice, payment });
    setReturnKind(kind);
    const unreturned = Number(payment.amount) - Number(payment.returnedAmount || 0);
    const suggested = kind === 'refund' ? Math.min(unreturned, Number(invoice.refundDue)) : unreturned;
    setReturnAmount(Math.max(0, suggested).toFixed(2));
    setReturnReason('');
    setReturnMethod(payment.method || 'cash');
  };

  const submitReturn = async () => {
    if (!returnTarget) return;
    try {
      setBusy(true);
      clearMessages();
      const res = await apiRequest<ReceiptSummary>(`/payments/${returnTarget.payment.id}/returns`, {
        method: 'POST',
        body: JSON.stringify({
          kind: returnKind,
          amount: returnAmount,
          reason: returnReason,
          method: returnMethod,
          idempotencyKey: newKey()
        })
      });
      setReturnTarget(null);
      setNotice(`${returnKind === 'refund' ? 'Refund' : 'Reversal'} recorded. Receipt ${res.receiptNumber}.`);
      await refreshInvoice(returnTarget.invoice.id);
    } catch (err: any) {
      setError(err.message || 'Failed to record return');
    } finally {
      setBusy(false);
    }
  };

  // --------------------------------------------------------------- receipts

  const downloadReceipt = async (receiptId: string) => {
    try {
      clearMessages();
      const blob = await apiDownload(`/receipts/${receiptId}/pdf`);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err: any) {
      setError(err.message || 'Failed to render receipt PDF');
    }
  };

  const openReceipt = (receipt: ReceiptSummary) => setReceiptDetail(receipt);

  // ----------------------------------------------------------------- grants

  const toggleGrant = async (staff: EligibleStaff, permission: string) => {
    try {
      clearMessages();
      const existing = allGrants.find((grant) => grant.staffId === staff.id && grant.permission === permission);
      if (existing) {
        await apiRequest(`/financial-permissions/${existing.id}`, { method: 'DELETE' });
      } else {
        await apiRequest('/financial-permissions', {
          method: 'POST',
          body: JSON.stringify({ staffId: staff.id, permission })
        });
      }
      await loadGrantAdmin();
      await loadGrants();
    } catch (err: any) {
      setError(err.message || 'Failed to update financial grant');
    }
  };

  const patientName = (invoice: InvoiceSummary) =>
    invoice.patientSnapshot?.fullName || invoice.patientSnapshot?.patientNumber || 'Unknown patient';

  const reversedAdjustmentIds = useMemo(() => {
    const ids = new Set<string>();
    selected?.adjustments?.forEach((adjustment) => {
      if (adjustment.reversesAdjustmentId) ids.add(adjustment.reversesAdjustmentId);
    });
    return ids;
  }, [selected]);

  if (!canManage) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-800">
        You do not have billing access. Ask an administrator to grant the billing permission.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-800">
            <CreditCard className="h-5 w-5 text-teal-600" /> Billing &amp; Payments
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Invoices, authorized adjustments, partial payments, receipts and outstanding balances.
          </p>
        </div>
        <button
          onClick={openIssue}
          className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
        >
          <Plus className="h-4 w-4" /> Issue invoice
        </button>
      </div>

      {(error || notice) && (
        <div
          className={`flex items-start justify-between rounded-lg border px-4 py-3 text-sm ${
            error ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'
          }`}
        >
          <span className="flex items-center gap-2">
            {error ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            {error || notice}
          </span>
          <button onClick={clearMessages} className="text-current opacity-60 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(['invoices', 'outstanding', 'receipts', ...(canGrant ? ['grants'] : [])] as Tab[]).map((item) => (
          <button
            key={item}
            onClick={() => {
              setTab(item);
              clearMessages();
            }}
            className={`rounded-lg px-3 py-2 text-sm font-semibold capitalize transition ${
              tab === item ? 'bg-teal-600 text-white' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
            }`}
          >
            {item === 'grants' ? 'Financial grants' : item}
          </button>
        ))}
      </div>

      {tab === 'invoices' && (
        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-[220px] flex-1">
                <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search invoice, order, patient or MRN"
                  className={`${inputClass} pl-9`}
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <input
                  type="checkbox"
                  checked={outstandingOnly}
                  onChange={(event) => setOutstandingOnly(event.target.checked)}
                  className="h-4 w-4 accent-teal-600"
                />
                Outstanding only
              </label>
            </div>

            {loading ? (
              <p className="py-8 text-center text-sm text-slate-400">Loading invoices...</p>
            ) : invoices.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No invoices found.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {invoices.map((invoice) => (
                  <button
                    key={invoice.id}
                    onClick={() => openInvoice(invoice.id)}
                    className={`w-full px-2 py-3 text-left transition hover:bg-slate-50 ${
                      selected?.id === invoice.id ? 'rounded-lg bg-teal-50/60' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-bold text-slate-800">{invoice.invoiceNumber}</p>
                        <p className="text-xs text-slate-500">
                          {patientName(invoice)} · {invoice.orderNumber || 'Order'}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${STATE_STYLES[invoice.paymentState] || 'bg-slate-100 text-slate-700'}`}>
                          {invoice.paymentState.replace('_', ' ')}
                        </span>
                        <p className="mt-1 text-xs font-semibold text-slate-700">
                          Due {invoice.currencyCode} {money(invoice.outstanding)}
                        </p>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            {detailLoading ? (
              <p className="py-10 text-center text-sm text-slate-400">Loading invoice...</p>
            ) : !selected ? (
              <div className="py-16 text-center text-sm text-slate-400">Select an invoice to view lines and actions.</div>
            ) : (
              <InvoiceDetail
                invoice={selected}
                grants={grants}
                reversedAdjustmentIds={reversedAdjustmentIds}
                onRefresh={() => refreshInvoice(selected.id)}
                onPayment={() => openPayment(selected)}
                onAdjust={() => openAdjust(selected)}
                onVoid={() => {
                  clearMessages();
                  setVoidTarget(selected);
                  setVoidReason('');
                }}
                onReverseAdjustment={(adjustment) => {
                  clearMessages();
                  setReverseTarget({ invoice: selected, adjustment });
                  setReverseReason(`Reversing adjustment: ${adjustment.reason}`);
                }}
                onReturn={(payment, kind) => openReturn(selected, payment, kind)}
              />
            )}
          </div>
        </div>
      )}

      {tab === 'outstanding' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total outstanding</p>
              <p className="mt-1 text-2xl font-bold text-slate-800">
                {outstandingData ? money(outstandingData.totalOutstanding) : '0.00'}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Invoices with balance</p>
              <p className="mt-1 text-2xl font-bold text-slate-800">{outstandingData?.count ?? 0}</p>
            </div>
          </div>
          <InvoiceTable invoices={outstandingData?.items || []} onOpen={openInvoice} empty="No outstanding invoices." />
        </div>
      )}

      {tab === 'receipts' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Receipt className="h-4 w-4 text-teal-600" /> Receipts
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">Receipts are generated from immutable committed transaction snapshots.</p>
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-600">
                  <th className="px-4 py-3">Receipt #</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Issued by</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {receipts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">No receipts yet.</td>
                  </tr>
                ) : (
                  receipts.map((receipt) => {
                    const snapshot = receipt.contentSnapshot || {};
                    return (
                      <tr key={receipt.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-700">{receipt.receiptNumber}</td>
                        <td className="px-4 py-3 capitalize text-slate-700">{snapshot.kind || '-'}</td>
                        <td className="px-4 py-3 text-slate-600">{snapshot.invoiceNumber || '-'}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800">
                          {snapshot.currencyCode} {money(snapshot.amount)}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{receipt.issuedByName || snapshot.recordedBy?.fullName || '-'}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{new Date(receipt.createdAt).toLocaleString()}</td>
                        <td className="px-4 py-3 text-right">
                          <button onClick={() => openReceipt(receipt)} className="mr-2 text-xs font-semibold text-teal-700 hover:underline">
                            View
                          </button>
                          <button onClick={() => downloadReceipt(receipt.id)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-teal-700">
                            <Download className="h-3.5 w-3.5" /> PDF
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'grants' && canGrant && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Users className="h-4 w-4 text-teal-600" /> Explicit financial grants
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Only administrators can grant these. They are additive to role permissions and never grant clinical approval.
            </p>
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-600">
                  <th className="px-4 py-3">Staff</th>
                  <th className="px-4 py-3">Role account</th>
                  {FINANCIAL_PERMISSIONS.map((permission) => (
                    <th key={permission} className="px-4 py-3 capitalize">{permission.replace('_', ' ')}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {eligibleStaff.map((staff) => (
                  <tr key={staff.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-800">{staff.fullName}</td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">{staff.username}</td>
                    {FINANCIAL_PERMISSIONS.map((permission) => (
                      <td key={permission} className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={staff.financialPermissions.includes(permission)}
                          onChange={() => toggleGrant(staff, permission)}
                          className="h-4 w-4 accent-teal-600"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- modals */}

      {issueOpen && (
        <Modal title="Issue invoice from order" onClose={() => setIssueOpen(false)}>
          <div className="space-y-4">
            <Field label="Find order">
              <div className="flex gap-2">
                <input
                  value={orderQuery}
                  onChange={(event) => setOrderQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') searchOrders(orderQuery);
                  }}
                  placeholder="Order number, patient name or MRN"
                  className={inputClass}
                />
                <button
                  onClick={() => searchOrders(orderQuery)}
                  className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  Search
                </button>
              </div>
            </Field>

            {!issueOrder && (
              <div className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200">
                {orderResults.length === 0 ? (
                  <p className="p-4 text-center text-sm text-slate-400">No orders found.</p>
                ) : (
                  orderResults.map((order) => (
                    <button
                      key={order.id}
                      onClick={() => pickOrder(order.id)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-50"
                    >
                      <span>
                        <span className="font-semibold text-slate-800">{order.orderNumber}</span>
                        <span className="ml-2 text-xs text-slate-500">
                          {order.patientSnapshot?.fullName || order.patientName} · {order.patientMrn || order.patientSnapshot?.patientNumber}
                        </span>
                      </span>
                      <span className="text-xs font-semibold text-slate-600">{money(order.totalAmount)}</span>
                    </button>
                  ))
                )}
              </div>
            )}

            {issueOrder && (
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  <div>
                    <p className="font-semibold text-slate-800">{issueOrder.orderNumber}</p>
                    <p className="text-xs text-slate-500">
                      {issueOrder.patientSnapshot?.fullName} · {issueOrder.status}
                    </p>
                  </div>
                  <button onClick={() => setIssueOrder(null)} className="text-xs font-semibold text-teal-700 hover:underline">
                    Change order
                  </button>
                </div>
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <th className="px-3 py-2">Line</th>
                        <th className="px-3 py-2 text-right">Price</th>
                        {canDiscount && <th className="px-3 py-2">Discount</th>}
                        {canDiscount && <th className="px-3 py-2">Reason</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(issueOrder.items || []).filter((item: any) => item.status !== 'cancelled').map((item: any) => (
                        <tr key={item.id}>
                          <td className="px-3 py-2 text-slate-700">{item.testName}</td>
                          <td className="px-3 py-2 text-right text-slate-700">{money(item.priceAtOrder)}</td>
                          {canDiscount && (
                            <td className="px-3 py-2">
                              <input
                                value={discounts[item.id]?.amount || ''}
                                onChange={(event) =>
                                  setDiscounts((prev) => ({
                                    ...prev,
                                    [item.id]: { amount: event.target.value, reason: prev[item.id]?.reason || '' }
                                  }))
                                }
                                placeholder="0.00"
                                className="w-24 rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                            </td>
                          )}
                          {canDiscount && (
                            <td className="px-3 py-2">
                              <input
                                value={discounts[item.id]?.reason || ''}
                                onChange={(event) =>
                                  setDiscounts((prev) => ({
                                    ...prev,
                                    [item.id]: { amount: prev[item.id]?.amount || '', reason: event.target.value }
                                  }))
                                }
                                placeholder="Required for discount"
                                className="w-40 rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!canDiscount && (
                  <p className="text-xs text-slate-500">
                    Line discounts are hidden because you do not have an explicit discount grant.
                  </p>
                )}
                <div className="flex justify-end gap-2">
                  <button onClick={() => setIssueOpen(false)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                    Cancel
                  </button>
                  <button
                    onClick={submitIssue}
                    disabled={busy}
                    className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                  >
                    {busy ? 'Issuing...' : 'Issue invoice'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {paymentTarget && (
        <Modal title={`Record payment · ${paymentTarget.invoiceNumber}`} onClose={() => setPaymentTarget(null)}>
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              Outstanding: <strong>{paymentTarget.currencyCode} {money(paymentTarget.outstanding)}</strong>
              {Number(paymentTarget.refundDue) > 0 && (
                <span className="ml-3 text-sky-700">Refund due: {money(paymentTarget.refundDue)}</span>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount">
                <input value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} className={inputClass} />
              </Field>
              <Field label="Method">
                <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)} className={inputClass}>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="card">Card</option>
                  <option value="other">Other</option>
                </select>
              </Field>
              <Field label="Reference (optional)">
                <input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} className={inputClass} />
              </Field>
              <Field label="Received at (optional)">
                <input type="datetime-local" value={paymentTime} onChange={(event) => setPaymentTime(event.target.value)} className={inputClass} />
              </Field>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setPaymentTarget(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={submitPayment}
                disabled={busy}
                className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {busy ? 'Recording...' : 'Record payment'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {adjustTarget && (
        <Modal title={`Adjustment · ${adjustTarget.invoiceNumber}`} onClose={() => setAdjustTarget(null)}>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Kind">
                <select value={adjustKind} onChange={(event) => setAdjustKind(event.target.value as 'debit' | 'credit')} className={inputClass}>
                  <option value="credit">Credit (reduce amount due)</option>
                  <option value="debit">Debit (increase amount due)</option>
                </select>
              </Field>
              <Field label="Amount">
                <input value={adjustAmount} onChange={(event) => setAdjustAmount(event.target.value)} className={inputClass} />
              </Field>
            </div>
            <Field label="Reason">
              <textarea value={adjustReason} onChange={(event) => setAdjustReason(event.target.value)} rows={3} className={inputClass} />
            </Field>
            <div className="flex justify-end gap-2">
              <button onClick={() => setAdjustTarget(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={submitAdjust}
                disabled={busy}
                className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Record adjustment'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {reverseTarget && (
        <Modal title="Reverse adjustment" onClose={() => setReverseTarget(null)}>
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              {reverseTarget.adjustment.kind} of {money(reverseTarget.adjustment.amount)} · {reverseTarget.adjustment.reason}
            </div>
            <Field label="Reason">
              <textarea value={reverseReason} onChange={(event) => setReverseReason(event.target.value)} rows={3} className={inputClass} />
            </Field>
            <div className="flex justify-end gap-2">
              <button onClick={() => setReverseTarget(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={submitReverseAdjustment} disabled={busy} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                {busy ? 'Reversing...' : 'Reverse'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {voidTarget && (
        <Modal title={`Void invoice ${voidTarget.invoiceNumber}`} onClose={() => setVoidTarget(null)}>
          <div className="space-y-4">
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Voiding is only possible when the invoice has no payments, returns or adjustments. It is a permanent recorded action.
            </p>
            <Field label="Reason">
              <textarea value={voidReason} onChange={(event) => setVoidReason(event.target.value)} rows={3} className={inputClass} />
            </Field>
            <div className="flex justify-end gap-2">
              <button onClick={() => setVoidTarget(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={submitVoid} disabled={busy} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                {busy ? 'Voiding...' : 'Void invoice'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {returnTarget && (
        <Modal
          title={`${returnKind === 'refund' ? 'Refund' : 'Payment reversal'} · ${returnTarget.invoice.invoiceNumber}`}
          onClose={() => setReturnTarget(null)}
        >
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              Payment: <strong>{returnTarget.invoice.currencyCode} {money(returnTarget.payment.amount)}</strong>
              <span className="ml-3">Unreturned: {money(Number(returnTarget.payment.amount) - Number(returnTarget.payment.returnedAmount || 0))}</span>
              {returnKind === 'refund' && (
                <span className="ml-3 text-sky-700">Refund due: {money(returnTarget.invoice.refundDue)}</span>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Kind">
                <select value={returnKind} onChange={(event) => setReturnKind(event.target.value as 'refund' | 'reversal')} className={inputClass}>
                  <option value="refund">Refund</option>
                  <option value="reversal">Reversal (correct a wrongly recorded payment)</option>
                </select>
              </Field>
              <Field label="Amount">
                <input value={returnAmount} onChange={(event) => setReturnAmount(event.target.value)} className={inputClass} />
              </Field>
              <Field label="Method">
                <select value={returnMethod} onChange={(event) => setReturnMethod(event.target.value)} className={inputClass}>
                  <option value="cash">Cash</option>
                  <option value="bank_transfer">Bank transfer</option>
                  <option value="card">Card</option>
                  <option value="other">Other</option>
                </select>
              </Field>
            </div>
            <Field label="Reason">
              <textarea value={returnReason} onChange={(event) => setReturnReason(event.target.value)} rows={3} className={inputClass} />
            </Field>
            <div className="flex justify-end gap-2">
              <button onClick={() => setReturnTarget(null)} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={submitReturn} disabled={busy} className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                {busy ? 'Recording...' : `Record ${returnKind}`}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {receiptDetail && (
        <Modal title={`Receipt ${receiptDetail.receiptNumber}`} onClose={() => setReceiptDetail(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 rounded-lg border border-slate-200 p-4 text-sm sm:grid-cols-2">
              <Info label="Type" value={String(receiptDetail.contentSnapshot?.kind || '-')} />
              <Info label="Invoice" value={String(receiptDetail.contentSnapshot?.invoiceNumber || '-')} />
              <Info label="Amount" value={`${receiptDetail.contentSnapshot?.currencyCode || ''} ${money(receiptDetail.contentSnapshot?.amount)}`} />
              <Info label="Method" value={String(receiptDetail.contentSnapshot?.method || '-').replace('_', ' ')} />
              <Info label="Recorded by" value={String(receiptDetail.contentSnapshot?.recordedBy?.fullName || receiptDetail.issuedByName || '-')} />
              <Info label="Event time" value={receiptDetail.contentSnapshot?.eventTime ? new Date(receiptDetail.contentSnapshot.eventTime).toLocaleString() : '-'} />
              <Info label="Outstanding after" value={money(receiptDetail.contentSnapshot?.balanceAtIssuance?.outstanding)} />
              <Info label="Refund due after" value={money(receiptDetail.contentSnapshot?.balanceAtIssuance?.refundDue)} />
            </div>
            {receiptDetail.contentSnapshot?.reason && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{receiptDetail.contentSnapshot.reason}</p>
            )}
            <div className="flex justify-end">
              <button
                onClick={() => downloadReceipt(receiptDetail.id)}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
              >
                <Download className="h-4 w-4" /> Open PDF
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-medium capitalize text-slate-800">{value}</p>
    </div>
  );
}

function InvoiceTable({ invoices, onOpen, empty }: { invoices: InvoiceSummary[]; onOpen: (id: string) => void; empty: string }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-600">
            <th className="px-4 py-3">Invoice</th>
            <th className="px-4 py-3">Patient</th>
            <th className="px-4 py-3">Adjusted total</th>
            <th className="px-4 py-3">Paid</th>
            <th className="px-4 py-3">Outstanding</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 text-sm">
          {invoices.length === 0 ? (
            <tr>
              <td colSpan={5} className="py-8 text-center text-slate-400">{empty}</td>
            </tr>
          ) : (
            invoices.map((invoice) => (
              <tr key={invoice.id} className="cursor-pointer hover:bg-slate-50" onClick={() => onOpen(invoice.id)}>
                <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-700">{invoice.invoiceNumber}</td>
                <td className="px-4 py-3 text-slate-700">{invoice.patientSnapshot?.fullName || '-'}</td>
                <td className="px-4 py-3 text-slate-700">{money(invoice.adjustedTotal)}</td>
                <td className="px-4 py-3 text-slate-700">{money(invoice.netPaid)}</td>
                <td className="px-4 py-3 font-semibold text-slate-900">{money(invoice.outstanding)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

function InvoiceDetail({
  invoice,
  grants,
  reversedAdjustmentIds,
  onRefresh,
  onPayment,
  onAdjust,
  onVoid,
  onReverseAdjustment,
  onReturn
}: {
  invoice: InvoiceSummary;
  grants: string[];
  reversedAdjustmentIds: Set<string>;
  onRefresh: () => void;
  onPayment: () => void;
  onAdjust: () => void;
  onVoid: () => void;
  onReverseAdjustment: (adjustment: AdjustmentRow) => void;
  onReturn: (payment: PaymentRow, kind: 'refund' | 'reversal') => void;
}) {
  const canAdjust = grants.includes('invoice_adjust');
  const canRefund = grants.includes('refund');
  const canReversePayment = grants.includes('payment_reverse');
  const hasEntries = (invoice.payments?.length || 0) > 0 || (invoice.adjustments?.length || 0) > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-lg font-bold text-slate-800">{invoice.invoiceNumber}</p>
          <p className="text-xs text-slate-500">
            {invoice.patientSnapshot?.fullName} · {invoice.orderNumber} · {new Date(invoice.issuedAt).toLocaleString()}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${STATE_STYLES[invoice.paymentState] || 'bg-slate-100 text-slate-700'}`}>
            {invoice.paymentState.replace('_', ' ')}
          </span>
          <button onClick={onRefresh} className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="Refresh">
            <History className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-2">
        <Info label="Subtotal" value={`${invoice.currencyCode} ${money(invoice.subtotal)}`} />
        <Info label="Discount total" value={`${invoice.currencyCode} ${money(invoice.discountTotal)}`} />
        <Info label="Invoice total" value={`${invoice.currencyCode} ${money(invoice.total)}`} />
        <Info label="Adjusted total" value={`${invoice.currencyCode} ${money(invoice.adjustedTotal)}`} />
        <Info label="Net paid" value={`${invoice.currencyCode} ${money(invoice.netPaid)}`} />
        <Info label="Outstanding" value={`${invoice.currencyCode} ${money(invoice.outstanding)}`} />
        <Info label="Refund due" value={`${invoice.currencyCode} ${money(invoice.refundDue)}`} />
        <Info label="Issued by" value={invoice.issuedByName || '-'} />
      </div>

      <div className="flex flex-wrap gap-2">
        {invoice.status === 'issued' && Number(invoice.outstanding) > 0 && (
          <button onClick={onPayment} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700">
            <Wallet className="h-3.5 w-3.5" /> Record payment
          </button>
        )}
        {invoice.status === 'issued' && canAdjust && (
          <button onClick={onAdjust} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <RotateCcw className="h-3.5 w-3.5" /> Adjustment
          </button>
        )}
        {invoice.status === 'issued' && canAdjust && !hasEntries && (
          <button onClick={onVoid} className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50">
            <Ban className="h-3.5 w-3.5" /> Void invoice
          </button>
        )}
      </div>

      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Invoice lines</h4>
        <div className="overflow-hidden rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-slate-50 font-semibold text-slate-500">
                <th className="px-3 py-2">Description</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2 text-right">Discount</th>
                <th className="px-3 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(invoice.items || []).map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2 text-slate-700">
                    {item.description}
                    {item.discountReason && <span className="block text-[10px] text-slate-400">{item.discountReason}</span>}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-600">{money(item.unitPrice)}</td>
                  <td className="px-3 py-2 text-right text-slate-600">{money(item.discountAmount)}</td>
                  <td className="px-3 py-2 text-right font-semibold text-slate-800">{money(item.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Payments</h4>
          <div className="space-y-2">
            {(invoice.payments || []).length === 0 ? (
              <p className="text-xs text-slate-400">No payments recorded.</p>
            ) : (
              invoice.payments!.map((payment) => {
                const unreturned = Number(payment.amount) - Number(payment.returnedAmount || 0);
                return (
                  <div key={payment.id} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-800">
                        {invoice.currencyCode} {money(payment.amount)} · {payment.method.replace('_', ' ')}
                      </span>
                      <span className="text-slate-400">{new Date(payment.receivedAt).toLocaleDateString()}</span>
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      {payment.receiptNumber || 'Receipt pending'} · returned {money(payment.returnedAmount)}
                    </p>
                    {unreturned > 0 && invoice.status === 'issued' && (
                      <div className="mt-1.5 flex gap-2">
                        {canRefund && Number(invoice.refundDue) > 0 && (
                          <button onClick={() => onReturn(payment, 'refund')} className="font-semibold text-sky-700 hover:underline">
                            Refund
                          </button>
                        )}
                        {canReversePayment && (
                          <button onClick={() => onReturn(payment, 'reversal')} className="font-semibold text-amber-700 hover:underline">
                            Reverse
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div>
          <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Adjustments</h4>
          <div className="space-y-2">
            {(invoice.adjustments || []).length === 0 ? (
              <p className="text-xs text-slate-400">No adjustments.</p>
            ) : (
              invoice.adjustments!.map((adjustment) => {
                const isReversal = Boolean(adjustment.reversesAdjustmentId);
                const isReversed = reversedAdjustmentIds.has(adjustment.id);
                return (
                  <div key={adjustment.id} className="rounded-lg border border-slate-200 p-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className={`font-semibold ${adjustment.kind === 'debit' ? 'text-red-700' : 'text-emerald-700'}`}>
                        {adjustment.kind === 'debit' ? '+' : '-'} {money(adjustment.amount)}
                      </span>
                      <span className="text-slate-400">{new Date(adjustment.createdAt).toLocaleDateString()}</span>
                    </div>
                    <p className="mt-0.5 text-slate-600">{adjustment.reason}</p>
                    {isReversal && <p className="text-[10px] uppercase tracking-wide text-amber-600">Reversal entry</p>}
                    {!isReversal && !isReversed && invoice.status === 'issued' && canAdjust && (
                      <button onClick={() => onReverseAdjustment(adjustment)} className="mt-1 font-semibold text-amber-700 hover:underline">
                        Reverse adjustment
                      </button>
                    )}
                    {isReversed && <p className="text-[10px] uppercase tracking-wide text-slate-400">Already reversed</p>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div>
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Return history</h4>
        {(invoice.returns || []).length === 0 ? (
          <p className="text-xs text-slate-400">No refunds or reversals.</p>
        ) : (
          <div className="space-y-1.5">
            {invoice.returns!.map((ret) => (
              <div key={ret.id} className="flex items-center justify-between rounded border border-slate-200 px-2.5 py-1.5 text-xs">
                <span className={ret.kind === 'refund' ? 'font-semibold text-sky-700' : 'font-semibold text-amber-700'}>
                  {ret.kind} · {money(ret.amount)}
                </span>
                <span className="text-slate-500">{ret.reason}</span>
                <span className="text-slate-400">{new Date(ret.occurredAt).toLocaleDateString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {invoice.status === 'void' && (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          Voided {invoice.voidedAt ? new Date(invoice.voidedAt).toLocaleString() : ''}. {invoice.voidReason || ''}
        </p>
      )}
    </div>
  );
}
