import { useEffect, useState } from 'react';
import { Filter, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { apiRequest } from '../../lib/api.js';
import { useAuthStore } from '../../stores/authStore.js';

interface AuditLogItem {
  id: string;
  staffId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: unknown;
  outcome: string;
  createdAt: string;
  ipAddress: string | null;
}

interface FilterState {
  action: string;
  entityType: string;
  entityId: string;
  actorId: string;
  outcome: string;
  from: string;
  to: string;
}

const emptyFilters: FilterState = {
  action: '',
  entityType: '',
  entityId: '',
  actorId: '',
  outcome: '',
  from: '',
  to: ''
};

export function AuditPage() {
  const { user } = useAuthStore();
  const canSeeStaff = user?.permissions?.includes('staff:manage') || false;

  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [filters, setFilters] = useState<FilterState>(emptyFilters);
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(emptyFilters);
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; fullName: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!canSeeStaff) return;
    apiRequest<{ items: Array<{ id: string; fullName: string }> }>('/users?includeInactive=true')
      .then((res) => setStaffOptions(res.items))
      .catch(() => setStaffOptions([]));
  }, [canSeeStaff]);

  const load = async (targetPage: number, active: FilterState) => {
    try {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({
        page: String(targetPage),
        limit: String(limit)
      });
      if (active.action.trim()) params.set('action', active.action.trim());
      if (active.entityType.trim()) params.set('entityType', active.entityType.trim());
      if (active.entityId.trim()) params.set('entityId', active.entityId.trim());
      if (active.actorId) params.set('actorId', active.actorId);
      if (active.outcome) params.set('outcome', active.outcome);
      if (active.from) params.set('from', new Date(`${active.from}T00:00:00`).toISOString());
      if (active.to) params.set('to', new Date(`${active.to}T23:59:59.999`).toISOString());

      const response = await apiRequest<{ items: AuditLogItem[]; total: number; page: number }>(
        `/audit-events?${params.toString()}`
      );
      setLogs(response.items);
      setTotal(response.total);
      setPage(response.page);
    } catch (err: any) {
      setError(err.message || 'Failed to load audit logs');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(1, emptyFilters);
  }, []);

  const apply = (event: React.FormEvent) => {
    event.preventDefault();
    setAppliedFilters(filters);
    load(1, filters);
  };

  const clear = () => {
    setFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    load(1, emptyFilters);
  };

  const pageCount = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-600" /> Security & audit trail
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Read-only record of security events and medical, financial and configuration changes
          </p>
        </div>
        <button
          onClick={() => load(page, appliedFilters)}
          className="p-2 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-lg transition"
          title="Refresh"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <form onSubmit={apply} className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Filter className="w-4 h-4 text-slate-400" /> Search audit events
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {canSeeStaff && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Actor</label>
              <select
                value={filters.actorId}
                onChange={(e) => setFilters((prev) => ({ ...prev, actorId: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                <option value="">Any staff member</option>
                {staffOptions.map((staff) => (
                  <option key={staff.id} value={staff.id}>{staff.fullName}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Action</label>
            <input
              value={filters.action}
              onChange={(e) => setFilters((prev) => ({ ...prev, action: e.target.value }))}
              placeholder="e.g. staff.update"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Entity type</label>
            <input
              value={filters.entityType}
              onChange={(e) => setFilters((prev) => ({ ...prev, entityType: e.target.value }))}
              placeholder="e.g. invoice"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Entity ID</label>
            <input
              value={filters.entityId}
              onChange={(e) => setFilters((prev) => ({ ...prev, entityId: e.target.value }))}
              placeholder="Exact identifier"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">Outcome</label>
            <select
              value={filters.outcome}
              onChange={(e) => setFilters((prev) => ({ ...prev, outcome: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="">Any outcome</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">From date</label>
            <input
              type="date"
              value={filters.from}
              onChange={(e) => setFilters((prev) => ({ ...prev, from: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 uppercase mb-1">To date</label>
            <input
              type="date"
              value={filters.to}
              onChange={(e) => setFilters((prev) => ({ ...prev, to: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={clear}
            className="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition"
          >
            <X className="w-4 h-4" /> Clear
          </button>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 text-sm font-medium bg-teal-600 hover:bg-teal-700 text-white rounded-lg transition disabled:opacity-50"
          >
            Apply filters
          </button>
        </div>
      </form>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg text-sm text-rose-700">{error}</div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
              <th className="py-3 px-4">Timestamp</th>
              <th className="py-3 px-4">Actor</th>
              <th className="py-3 px-4">Action</th>
              <th className="py-3 px-4">Entity</th>
              <th className="py-3 px-4">Outcome</th>
              <th className="py-3 px-4">IP address</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400">Loading audit trail...</td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400">No audit events match these filters.</td>
              </tr>
            ) : (
              logs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 text-xs font-mono text-slate-500">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-slate-700">
                    {log.actorName || <span className="text-slate-400">System</span>}
                  </td>
                  <td className="py-3 px-4 font-semibold text-teal-700">
                    <span className="px-2 py-0.5 bg-teal-50 border border-teal-200 rounded text-xs font-mono">
                      {log.action}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <div className="capitalize text-slate-700">{log.entityType}</div>
                    <div className="font-mono text-xs text-slate-400">{log.entityId || '—'}</div>
                  </td>
                  <td className="py-3 px-4">
                    <span className={`px-2 py-0.5 rounded text-xs font-semibold border ${
                      log.outcome === 'failure'
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    }`}>
                      {log.outcome}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-400">{log.ipAddress || 'local'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-sm">
          <span className="text-slate-500">
            {total === 0 ? 'No events' : `${(page - 1) * limit + 1}–${Math.min(page * limit, total)} of ${total}`}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => load(page - 1, appliedFilters)}
              disabled={page <= 1 || loading}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="text-xs text-slate-500">Page {page} of {pageCount}</span>
            <button
              onClick={() => load(page + 1, appliedFilters)}
              disabled={page >= pageCount || loading}
              className="px-3 py-1.5 border border-slate-300 rounded-lg text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
