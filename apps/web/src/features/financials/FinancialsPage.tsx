import { useEffect, useState } from 'react';
import { CalendarDays, CreditCard, RefreshCw, TrendingDown, TrendingUp, Wallet } from 'lucide-react';
import { apiRequest } from '../../lib/api.js';

interface DayRow {
  date: string;
  payments: string;
  paymentsCaptured: string;
  refunds: string;
  reversals: string;
  returns: string;
  net: string;
}

interface Summary {
  from: string;
  to: string;
  timeZone: string;
  collections: DayRow[];
  totals: {
    payments: string;
    paymentsCaptured: string;
    refunds: string;
    reversals: string;
    returns: string;
    net: string;
  };
  byMethod: Array<{ method: string; amount: string }>;
  outstanding: { count: number; total: string };
  topOutstanding: Array<{
    invoiceNumber: string;
    orderNumber: string;
    patientName: string;
    adjustedTotal: string;
    netPaid: string;
    outstanding: string;
  }>;
}

function dateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function FinancialsPage() {
  const today = new Date();
  const weekAgo = new Date(today);
  weekAgo.setDate(today.getDate() - 6);

  const [from, setFrom] = useState(dateKey(weekAgo));
  const [to, setTo] = useState(dateKey(today));
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async (fromValue = from, toValue = to) => {
    try {
      setLoading(true);
      setError('');
      const data = await apiRequest<Summary>(
        `/financial-summaries?from=${encodeURIComponent(fromValue)}&to=${encodeURIComponent(toValue)}`
      );
      setSummary(data);
    } catch (err: any) {
      setError(err.message || 'Failed to load financial summaries');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Wallet className="w-5 h-5 text-teal-600" /> Financial summaries
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Collections, returns and outstanding balances reconciled to source records
            {summary ? ` · ${summary.timeZone}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CalendarDays className="w-4 h-4 text-slate-400" />
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <span className="text-slate-400 text-sm">to</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <button
            onClick={() => load()}
            className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white px-4 py-2 rounded-lg text-sm font-medium transition disabled:opacity-50"
            disabled={loading}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Apply
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">{error}</div>
      )}

      {summary && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <SummaryCard label="Payments" value={summary.totals.payments} icon={CreditCard} tone="teal" />
            <SummaryCard label="Returns" value={summary.totals.returns} icon={TrendingDown} tone="rose" />
            <SummaryCard label="Net movement" value={summary.totals.net} icon={TrendingUp} tone="blue" />
            <SummaryCard
              label={`Outstanding (${summary.outstanding.count} invoices)`}
              value={summary.outstanding.total}
              icon={Wallet}
              tone="amber"
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
            <div className="xl:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100">
                <h3 className="text-sm font-bold text-slate-800">Daily collections</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Event dates in lab timezone; capture totals show when payments were recorded
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4 text-right">Payments</th>
                      <th className="py-3 px-4 text-right">Captured</th>
                      <th className="py-3 px-4 text-right">Refunds</th>
                      <th className="py-3 px-4 text-right">Reversals</th>
                      <th className="py-3 px-4 text-right">Net</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {summary.collections.map((day) => (
                      <tr key={day.date} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs text-slate-600">{day.date}</td>
                        <td className="py-3 px-4 text-right font-mono text-slate-700">{day.payments}</td>
                        <td className="py-3 px-4 text-right font-mono text-slate-500">{day.paymentsCaptured}</td>
                        <td className="py-3 px-4 text-right font-mono text-rose-600">{day.refunds}</td>
                        <td className="py-3 px-4 text-right font-mono text-rose-600">{day.reversals}</td>
                        <td className="py-3 px-4 text-right font-mono font-semibold text-slate-800">{day.net}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200 text-sm font-semibold">
                      <td className="py-3 px-4">Total</td>
                      <td className="py-3 px-4 text-right font-mono">{summary.totals.payments}</td>
                      <td className="py-3 px-4 text-right font-mono">{summary.totals.paymentsCaptured}</td>
                      <td className="py-3 px-4 text-right font-mono text-rose-600">{summary.totals.refunds}</td>
                      <td className="py-3 px-4 text-right font-mono text-rose-600">{summary.totals.reversals}</td>
                      <td className="py-3 px-4 text-right font-mono">{summary.totals.net}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
              <h3 className="text-sm font-bold text-slate-800">By payment method</h3>
              <div className="mt-4 space-y-3">
                {summary.byMethod.length === 0 ? (
                  <p className="text-sm text-slate-400">No payments in this period.</p>
                ) : (
                  summary.byMethod.map((row) => (
                    <div key={row.method} className="flex items-center justify-between text-sm">
                      <span className="capitalize text-slate-600">{row.method.replace('_', ' ')}</span>
                      <span className="font-mono font-semibold text-slate-800">{row.amount}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-bold text-slate-800">Largest outstanding balances</h3>
            </div>
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
                  <th className="py-3 px-4">Invoice</th>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Patient</th>
                  <th className="py-3 px-4 text-right">Adjusted total</th>
                  <th className="py-3 px-4 text-right">Net paid</th>
                  <th className="py-3 px-4 text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {summary.topOutstanding.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-400">
                      No outstanding invoices.
                    </td>
                  </tr>
                ) : (
                  summary.topOutstanding.map((row) => (
                    <tr key={row.invoiceNumber} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700">{row.invoiceNumber}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-500">{row.orderNumber}</td>
                      <td className="py-3 px-4 text-slate-800">{row.patientName}</td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">{row.adjustedTotal}</td>
                      <td className="py-3 px-4 text-right font-mono text-slate-600">{row.netPaid}</td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-amber-700">{row.outstanding}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  icon: Icon,
  tone
}: {
  label: string;
  value: string;
  icon: any;
  tone: 'teal' | 'rose' | 'blue' | 'amber';
}) {
  const tones: Record<string, string> = {
    teal: 'bg-teal-50 text-teal-700 border-teal-100',
    rose: 'bg-rose-50 text-rose-700 border-rose-100',
    blue: 'bg-blue-50 text-blue-700 border-blue-100',
    amber: 'bg-amber-50 text-amber-700 border-amber-100'
  };
  return (
    <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-bold text-slate-800 font-mono">{value}</p>
        </div>
        <div className={`p-2 rounded-lg border ${tones[tone]}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
    </div>
  );
}
