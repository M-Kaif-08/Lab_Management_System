import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  CalendarDays,
  CheckSquare,
  ClipboardList,
  CreditCard,
  FileText,
  FlaskConical,
  QrCode,
  RefreshCw,
  TrendingUp,
  Users
} from 'lucide-react';
import { apiRequest } from '../../lib/api.js';

interface RecentOrder {
  id: string;
  orderNumber: string;
  status: string;
  totalAmount: string;
  patientName: string;
  patientMrn: string;
  createdAt: string;
}

interface DashboardData {
  date: string;
  timeZone: string;
  workQueue: {
    pendingCollection: number;
    receivedWork: number;
    submittedForReview: number;
    approvedAwaitingRelease: number;
  };
  activity: {
    ordersCreated: number;
    patientsRegistered: number;
    samplesCollected: number;
    resultsSubmitted: number;
    reportsReleased: number;
  };
  recentOrders: RecentOrder[];
  financial?: {
    paymentsToday: string;
    returnsToday: string;
    netToday: string;
    outstanding: { count: number; total: string };
    topOutstanding: Array<{
      invoiceNumber: string;
      orderNumber: string;
      patientName: string;
      outstanding: string;
    }>;
  };
}

function StatCard({
  label,
  value,
  icon: Icon,
  tone = 'teal',
  to
}: {
  label: string;
  value: number | string;
  icon: any;
  tone?: 'teal' | 'amber' | 'blue' | 'rose' | 'slate';
  to?: string;
}) {
  const tones: Record<string, string> = {
    teal: 'bg-teal-50 text-teal-700 border-teal-100',
    amber: 'bg-amber-50 text-amber-700 border-amber-100',
    blue: 'bg-blue-50 text-blue-700 border-blue-100',
    rose: 'bg-rose-50 text-rose-700 border-rose-100',
    slate: 'bg-slate-50 text-slate-700 border-slate-200'
  };
  const body = (
    <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm hover:shadow transition">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</p>
          <p className="mt-2 text-3xl font-bold text-slate-800">{value}</p>
        </div>
        <div className={`p-2 rounded-lg border ${tones[tone]}`}>
          <Icon className="w-5 h-5" />
        </div>
      </div>
    </div>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

export function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [date, setDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async (forDate?: string) => {
    try {
      setLoading(true);
      setError('');
      const query = forDate ? `?date=${forDate}` : '';
      const result = await apiRequest<DashboardData>(`/dashboard${query}`);
      setData(result);
      setDate(result.date);
    } catch (err: any) {
      setError(err.message || 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading && !data) {
    return <div className="p-8 text-center text-slate-400">Loading dashboard...</div>;
  }

  if (error && !data) {
    return (
      <div className="p-6 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-sm">
        {error}
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Activity className="w-5 h-5 text-teal-600" /> Operational dashboard
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Live work queues and daily activity for {data.timeZone}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <CalendarDays className="w-4 h-4 text-slate-400" />
          <input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              if (e.target.value) load(e.target.value);
            }}
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <button
            onClick={() => load(date || undefined)}
            className="p-2 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-lg transition"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">{error}</div>
      )}

      <section className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Work queue</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard label="Pending collection" value={data.workQueue.pendingCollection} icon={QrCode} tone="amber" to="/samples" />
          <StatCard label="Received / processing" value={data.workQueue.receivedWork} icon={FlaskConical} tone="blue" to="/samples" />
          <StatCard label="Submitted for review" value={data.workQueue.submittedForReview} icon={CheckSquare} tone="teal" to="/reviews" />
          <StatCard label="Approved, awaiting release" value={data.workQueue.approvedAwaitingRelease} icon={FileText} tone="rose" to="/reports" />
        </div>
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Activity on {data.date}</h3>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
          <StatCard label="Orders created" value={data.activity.ordersCreated} icon={ClipboardList} />
          <StatCard label="Patients registered" value={data.activity.patientsRegistered} icon={Users} />
          <StatCard label="Samples collected" value={data.activity.samplesCollected} icon={QrCode} />
          <StatCard label="Results submitted" value={data.activity.resultsSubmitted} icon={CheckSquare} />
          <StatCard label="Reports released" value={data.activity.reportsReleased} icon={FileText} />
        </div>
      </section>

      {data.financial && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Financial snapshot</h3>
            <Link to="/financials" className="text-xs font-semibold text-teal-700 hover:text-teal-800 flex items-center gap-1">
              Open financial summaries <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatCard label="Payments today" value={data.financial.paymentsToday} icon={CreditCard} tone="teal" />
            <StatCard label="Returns today" value={data.financial.returnsToday} icon={CreditCard} tone="rose" />
            <StatCard label="Net today" value={data.financial.netToday} icon={TrendingUp} tone="blue" />
            <StatCard
              label={`Outstanding (${data.financial.outstanding.count})`}
              value={data.financial.outstanding.total}
              icon={CreditCard}
              tone="amber"
              to="/financials"
            />
          </div>
        </section>
      )}

      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-800">Orders created on {data.date}</h3>
          <Link to="/orders" className="text-xs font-semibold text-teal-700 hover:text-teal-800">
            View all orders
          </Link>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
              <th className="py-3 px-4">Order</th>
              <th className="py-3 px-4">Patient</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Total</th>
              <th className="py-3 px-4">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {data.recentOrders.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">
                  No orders were created on this date.
                </td>
              </tr>
            ) : (
              data.recentOrders.map((order) => (
                <tr key={order.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-700">{order.orderNumber}</td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-800">{order.patientName}</div>
                    <div className="text-xs text-slate-400 font-mono">{order.patientMrn}</div>
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-xs font-medium capitalize">
                      {order.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-slate-700">{order.totalAmount}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">
                    {new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
