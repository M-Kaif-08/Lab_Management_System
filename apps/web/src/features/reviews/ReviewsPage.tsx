import React, { useEffect, useState } from 'react';
import {
  Search,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  AlertTriangle,
  Clock,
  FlaskConical,
  X
} from 'lucide-react';
import { apiRequest } from '../../lib/api.js';

interface ResultValue {
  id: string;
  orderParameterId: string;
  parameterName: string;
  resultType: string;
  numericValue: string | null;
  textValue: string | null;
  choiceCode: string | null;
  comment: string | null;
  unitSnapshot: string | null;
  rangeFlag: string;
  appliedRange?: { displayText?: string } | null;
}

interface ReviewItem {
  resultSetId: string;
  orderItemId: string;
  revision: number;
  amendmentOfId: string | null;
  amendmentReason: string | null;
  state: string;
  submittedAt: string | null;
  technicianNotes: string | null;
  orderNumber: string;
  patientName: string;
  patientMrn: string;
  testCode: string;
  testName: string;
  sampleType: string;
  enteredByName: string;
  submittedByName: string | null;
  values: ResultValue[];
  samples: Array<{ sampleId: string; barcode: string; status: string }>;
  review: { decision: string; reason: string | null; reviewerName: string | null; decidedAt: string } | null;
}

const STATE_STYLES: Record<string, string> = {
  submitted: 'bg-sky-100 text-sky-700',
  approved: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-700'
};

const FLAG_STYLES: Record<string, string> = {
  normal: 'text-emerald-700 bg-emerald-50',
  low: 'text-amber-700 bg-amber-50',
  high: 'text-amber-700 bg-amber-50',
  critical_low: 'text-red-700 bg-red-50 font-bold',
  critical_high: 'text-red-700 bg-red-50 font-bold',
  abnormal: 'text-orange-700 bg-orange-50',
  not_applicable: 'text-slate-500 bg-slate-50'
};

function flagLabel(flag: string) {
  return (flag || 'not_applicable').replace(/_/g, ' ');
}

function displayValue(v: ResultValue) {
  if (v.numericValue !== null && v.numericValue !== undefined) return v.numericValue;
  return v.choiceCode || v.textValue || '—';
}

export function ReviewsPage() {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('submitted');
  const [selected, setSelected] = useState<ReviewItem | null>(null);

  const [rejectTarget, setRejectTarget] = useState<ReviewItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [approveTarget, setApproveTarget] = useState<ReviewItem | null>(null);
  const [approveNote, setApproveNote] = useState('');
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fetchQueue = async () => {
    try {
      setLoading(true);
      setError(null);
      const params = new URLSearchParams();
      params.append('state', stateFilter);
      if (query) params.append('query', query);
      const res = await apiRequest<{ items: ReviewItem[]; total: number }>(`/reviews/queue?${params.toString()}`);
      setItems(res.items);
      setTotal(res.total);
      setSelected((prev) => (prev ? res.items.find((i) => i.resultSetId === prev.resultSetId) || null : null));
    } catch (err: any) {
      setError(err.message || 'Failed to load review queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateFilter, query]);

  const decide = async (target: ReviewItem, decision: 'approve' | 'reject', reason: string | null) => {
    try {
      setDeciding(true);
      setError(null);
      await apiRequest(`/reviews/${target.resultSetId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason })
      });
      setRejectTarget(null);
      setApproveTarget(null);
      setRejectReason('');
      setApproveNote('');
      setNotice(decision === 'approve' ? 'Result approved.' : 'Result rejected and returned to the technician.');
      setSelected(null);
      await fetchQueue();
    } catch (err: any) {
      setError(err.message || 'Failed to record review decision');
    } finally {
      setDeciding(false);
    }
  };

  const handleApprove = (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget) return;
    decide(approveTarget, 'approve', approveNote.trim() || null);
  };

  const handleReject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    decide(rejectTarget, 'reject', rejectReason.trim());
  };

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-600" />
            Clinical Review
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Independently verify submitted results. Self-review is blocked by policy, except for the lab administrator.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            <option value="submitted">Awaiting review</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="all">All decisions</option>
          </select>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Order, patient, test…"
              className="pl-9 pr-3 py-2 w-56 border border-slate-300 rounded-lg text-sm"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5" /> <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg bg-emerald-50 text-emerald-700 text-sm flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 mt-0.5" /> <span>{notice}</span>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 text-sm text-slate-500">
          <span>{total} result set(s)</span>
          {loading && <span>Loading…</span>}
        </div>
        <div className="divide-y divide-slate-100">
          {!loading && items.length === 0 && (
            <div className="p-10 text-center text-slate-500 text-sm">No result sets match the current filters.</div>
          )}
          {items.map((item) => (
            <button
              key={item.resultSetId}
              onClick={() => setSelected(item)}
              className="w-full text-left px-5 py-4 hover:bg-slate-50 transition flex flex-wrap items-center gap-4"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                <FlaskConical className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-[220px]">
                <p className="font-semibold text-slate-800">
                  {item.testName} <span className="text-xs font-mono text-slate-400">{item.testCode}</span>
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {item.patientName} · {item.patientMrn} · {item.orderNumber} · Rev {item.revision}
                </p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Entered by {item.enteredByName}
                  {item.submittedByName ? ` · submitted by ${item.submittedByName}` : ''}
                  {item.submittedAt ? ` · ${new Date(item.submittedAt).toLocaleString()}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {item.review?.decision === 'rejected' && (
                  <span className="text-[11px] text-red-600 max-w-[180px] truncate" title={item.review.reason || ''}>
                    {item.review.reason}
                  </span>
                )}
                <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATE_STYLES[item.state] || 'bg-slate-100 text-slate-600'}`}>
                  {item.state}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {selected && (
        <div className="fixed inset-0 bg-slate-900/40 z-40 flex justify-end">
          <div className="bg-white w-full max-w-3xl h-full overflow-y-auto shadow-2xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-800">
                  {selected.testName} <span className="text-xs font-mono text-slate-400">{selected.testCode}</span>
                </h3>
                <p className="text-sm text-slate-500 mt-1">
                  {selected.patientName} · {selected.patientMrn} · {selected.orderNumber} · Revision {selected.revision}
                </p>
                {selected.amendmentReason && (
                  <p className="text-xs text-amber-600 mt-1">Amendment reason: {selected.amendmentReason}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATE_STYLES[selected.state] || 'bg-slate-100 text-slate-600'}`}>
                  {selected.state}
                </span>
                <button onClick={() => setSelected(null)} className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="border border-slate-200 rounded-lg p-3">
                <p className="text-xs text-slate-400 uppercase tracking-wide">Samples</p>
                <p className="mt-1 text-slate-700">
                  {selected.samples.length > 0 ? selected.samples.map((s) => s.barcode).join(', ') : 'None linked'}
                </p>
              </div>
              <div className="border border-slate-200 rounded-lg p-3">
                <p className="text-xs text-slate-400 uppercase tracking-wide">Submitted</p>
                <p className="mt-1 text-slate-700">
                  {selected.submittedAt ? new Date(selected.submittedAt).toLocaleString() : '—'}
                </p>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-slate-500 text-xs uppercase tracking-wide">
                  <tr>
                    <th className="text-left px-4 py-2.5">Parameter</th>
                    <th className="text-left px-4 py-2.5">Result</th>
                    <th className="text-left px-4 py-2.5">Reference</th>
                    <th className="text-left px-4 py-2.5">Flag</th>
                    <th className="text-left px-4 py-2.5">Comment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selected.values.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-500 text-xs">No values recorded.</td>
                    </tr>
                  )}
                  {selected.values.map((v) => (
                    <tr key={v.id}>
                      <td className="px-4 py-3 font-medium text-slate-800">{v.parameterName}</td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-slate-800">{displayValue(v)}</span>
                        {v.unitSnapshot && <span className="text-xs text-slate-400 ml-1">{v.unitSnapshot}</span>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">{v.appliedRange?.displayText || '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] ${FLAG_STYLES[v.rangeFlag] || FLAG_STYLES.not_applicable}`}>
                          {flagLabel(v.rangeFlag)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">{v.comment || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {selected.technicianNotes && (
              <div className="border border-slate-200 rounded-lg p-3 text-sm">
                <p className="text-xs text-slate-400 uppercase tracking-wide">Technician notes</p>
                <p className="mt-1 text-slate-700 whitespace-pre-wrap">{selected.technicianNotes}</p>
              </div>
            )}

            {selected.review && (
              <div className={`border rounded-lg p-3 text-sm ${selected.review.decision === 'approved' ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50'}`}>
                <p className="text-xs uppercase tracking-wide text-slate-500">Review decision</p>
                <p className="mt-1 font-medium text-slate-800">
                  {selected.review.decision} by {selected.review.reviewerName || 'Reviewer'} · {new Date(selected.review.decidedAt).toLocaleString()}
                </p>
                {selected.review.reason && <p className="text-xs text-slate-600 mt-1">{selected.review.reason}</p>}
              </div>
            )}

            {selected.state === 'submitted' && (
              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  onClick={() => setRejectTarget(selected)}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg border border-red-300 text-red-600 text-sm font-semibold hover:bg-red-50"
                >
                  <XCircle className="w-4 h-4" /> Reject
                </button>
                <button
                  onClick={() => setApproveTarget(selected)}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700"
                >
                  <CheckCircle2 className="w-4 h-4" /> Approve
                </button>
              </div>
            )}

            {selected.state === 'submitted' && (
              <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Reviewers cannot approve result sets they entered themselves.
              </p>
            )}
          </div>
        </div>
      )}

      {approveTarget && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleApprove} className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-800">Approve Results</h3>
            <p className="text-sm text-slate-500">
              {approveTarget.testName} · {approveTarget.patientName} · Rev {approveTarget.revision}
            </p>
            <textarea
              value={approveNote}
              onChange={(e) => setApproveNote(e.target.value)}
              rows={2}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              placeholder="Optional reviewer note"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setApproveTarget(null)} className="px-4 py-2 rounded-lg border border-slate-300 text-sm">
                Cancel
              </button>
              <button
                type="submit"
                disabled={deciding}
                className="px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 disabled:opacity-50"
              >
                {deciding ? 'Saving…' : 'Approve'}
              </button>
            </div>
          </form>
        </div>
      )}

      {rejectTarget && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleReject} className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-800">Reject Results</h3>
            <p className="text-sm text-slate-500">
              {rejectTarget.testName} · {rejectTarget.patientName} · Rev {rejectTarget.revision}
            </p>
            <textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              required
              minLength={3}
              rows={3}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              placeholder="Reason for rejection (required)"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRejectTarget(null)} className="px-4 py-2 rounded-lg border border-slate-300 text-sm">
                Cancel
              </button>
              <button
                type="submit"
                disabled={deciding || rejectReason.trim().length < 3}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
              >
                {deciding ? 'Saving…' : 'Reject'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
