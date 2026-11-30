import React, { useEffect, useState } from 'react';
import {
  Search,
  FileText,
  Download,
  Send,
  CheckCircle2,
  AlertTriangle,
  Clock,
  X,
  History
} from 'lucide-react';
import { apiRequest } from '../../lib/api.js';
import { useAuthStore } from '../../stores/authStore.js';

interface LatestReleased {
  id: string;
  version: number;
  isPartial: boolean;
  fileId: string | null;
  releasedAt: string | null;
}

interface ReportOrder {
  orderId: string;
  orderNumber: string;
  status: string;
  patientName: string;
  patientMrn: string;
  createdAt: string;
  totalActiveTests: number;
  approvedTestsCount: number;
  releasedVersionsCount: number;
  latestReleasedVersion: LatestReleased | null;
}

interface ReportVersion {
  id: string;
  version: number;
  state: string;
  isPartial: boolean;
  correctionReason: string | null;
  fileId: string | null;
  requestedByName: string;
  releasedByName: string | null;
  releasedAt: string | null;
  failureReason: string | null;
  createdAt: string;
}

interface Preview {
  version: number;
  isPartial: boolean;
  correctionReason?: string | null;
  patient: { patientNumber: string; fullName: string; gender: string; age?: string | null };
  results: Array<{
    testName: string;
    testCode: string;
    values: Array<{ parameterName: string; displayValue: string; unit?: string | null; referenceRange: string; rangeFlag: string }>;
  }>;
  pendingTests: Array<{ testName: string; testCode: string; status: string }>;
  cancelledTests: Array<{ testName: string; testCode: string }>;
}

interface Detail {
  order: { id: string; orderNumber: string; status: string; createdAt: string };
  policy: { allowPartialRelease: boolean };
  requiresCorrectionReason: boolean;
  correctionReasonHint: string | null;
  preview: Preview | null;
  versions: ReportVersion[];
}

const VERSION_STYLES: Record<string, string> = {
  building: 'bg-amber-100 text-amber-700',
  released: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-red-100 text-red-700'
};

export function ReportsPage() {
  const user = useAuthStore((s) => s.user);
  const canRelease = user?.permissions?.includes('report:release') || false;

  const [orders, setOrders] = useState<ReportOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [publishing, setPublishing] = useState(false);
  const [correctionOpen, setCorrectionOpen] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');

  const fetchOrders = async () => {
    try {
      setLoading(true);
      setError(null);
      const params = query ? `?query=${encodeURIComponent(query)}` : '';
      const res = await apiRequest<{ items: ReportOrder[] }>(`/reports/orders${params}`);
      setOrders(res.items);
    } catch (err: any) {
      setError(err.message || 'Failed to load reportable orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const openDetail = async (orderId: string) => {
    try {
      setDetailLoading(true);
      setError(null);
      setNotice(null);
      const res = await apiRequest<Detail>(`/reports/orders/${orderId}`);
      setDetail(res);
      setCorrectionReason(res.correctionReasonHint || '');
    } catch (err: any) {
      setError(err.message || 'Failed to load order report details');
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (!detail) return;
    const res = await apiRequest<Detail>(`/reports/orders/${detail.order.id}`);
    setDetail(res);
  };

  const publish = async (reason: string | null) => {
    if (!detail) return;
    try {
      setPublishing(true);
      setError(null);
      await apiRequest(`/reports/orders/${detail.order.id}/publish`, {
        method: 'POST',
        body: JSON.stringify({ correctionReason: reason })
      });
      setCorrectionOpen(false);
      setCorrectionReason('');
      setNotice('Report released successfully.');
      await refreshDetail();
      fetchOrders();
    } catch (err: any) {
      setError(err.message || 'Failed to release report');
    } finally {
      setPublishing(false);
    }
  };

  const handlePublishClick = () => {
    if (!detail) return;
    if (detail.requiresCorrectionReason) {
      setCorrectionOpen(true);
      return;
    }
    publish(detail.correctionReasonHint || null);
  };

  const handleCorrectionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    publish(correctionReason.trim());
  };

  const downloadFile = async (fileId: string, orderNumber: string, version: number) => {
    try {
      setError(null);
      const token = useAuthStore.getState().token;
      const res = await fetch(`/api/v1/files/${fileId}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Download failed');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Report-${orderNumber}-v${version}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setError(err.message || 'Failed to download report');
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <FileText className="w-5 h-5 text-teal-600" />
            Reports &amp; Release
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Build immutable, lab-branded PDFs from approved results and manage released versions.
          </p>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Order, patient, MRN…"
            className="pl-9 pr-3 py-2 w-64 border border-slate-300 rounded-lg text-sm"
          />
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
          <span>{orders.length} order(s)</span>
          {loading && <span>Loading…</span>}
        </div>
        <div className="divide-y divide-slate-100">
          {!loading && orders.length === 0 && (
            <div className="p-10 text-center text-slate-500 text-sm">No orders found.</div>
          )}
          {orders.map((o) => (
            <button
              key={o.orderId}
              onClick={() => openDetail(o.orderId)}
              className="w-full text-left px-5 py-4 hover:bg-slate-50 transition flex flex-wrap items-center gap-4"
            >
              <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-[220px]">
                <p className="font-semibold text-slate-800">{o.patientName} <span className="text-xs font-mono text-slate-400">{o.patientMrn}</span></p>
                <p className="text-xs text-slate-500 mt-0.5">{o.orderNumber} · {new Date(o.createdAt).toLocaleDateString()}</p>
              </div>
              <div className="text-xs text-slate-500 min-w-[150px]">
                <p>{o.approvedTestsCount}/{o.totalActiveTests} tests approved</p>
                <p className="mt-0.5">{o.releasedVersionsCount} version(s) released</p>
              </div>
              {o.latestReleasedVersion ? (
                <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">
                  v{o.latestReleasedVersion.version}{o.latestReleasedVersion.isPartial ? ' · partial' : ''}
                </span>
              ) : (
                <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">
                  Not released
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {(detail || detailLoading) && (
        <div className="fixed inset-0 bg-slate-900/40 z-40 flex justify-end">
          <div className="bg-white w-full max-w-3xl h-full overflow-y-auto shadow-2xl p-6 space-y-5">
            {detailLoading || !detail ? (
              <div className="text-slate-500 text-sm">Loading report workspace…</div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-bold text-slate-800">{detail.preview?.patient.fullName || 'Order'}</h3>
                    <p className="text-sm text-slate-500 mt-1">
                      {detail.order.orderNumber} · {detail.preview?.patient.patientNumber || '—'}
                      {detail.preview?.patient.age ? ` · ${detail.preview.patient.age}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-600">
                      {detail.order.status}
                    </span>
                    <button onClick={() => setDetail(null)} className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg">
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {detail.preview ? (
                  <>
                    <div className="grid grid-cols-3 gap-3 text-sm">
                      <div className="border border-slate-200 rounded-lg p-3">
                        <p className="text-xs text-slate-400 uppercase tracking-wide">Approved results</p>
                        <p className="mt-1 font-semibold text-slate-800">{detail.preview.results.length}</p>
                      </div>
                      <div className="border border-slate-200 rounded-lg p-3">
                        <p className="text-xs text-slate-400 uppercase tracking-wide">Pending tests</p>
                        <p className="mt-1 font-semibold text-slate-800">{detail.preview.pendingTests.length}</p>
                      </div>
                      <div className="border border-slate-200 rounded-lg p-3">
                        <p className="text-xs text-slate-400 uppercase tracking-wide">Release type</p>
                        <p className="mt-1 font-semibold text-slate-800">{detail.preview.isPartial ? 'Partial' : 'Final'}</p>
                      </div>
                    </div>

                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <div className="bg-slate-50 px-4 py-2 text-xs uppercase tracking-wide text-slate-500">Reported results</div>
                      <div className="divide-y divide-slate-100">
                        {detail.preview.results.length === 0 && (
                          <p className="px-4 py-6 text-center text-xs text-slate-500">No approved results available to report.</p>
                        )}
                        {detail.preview.results.map((r, idx) => (
                          <div key={idx} className="px-4 py-3">
                            <p className="font-semibold text-slate-800 text-sm">{r.testName} <span className="text-xs font-mono text-slate-400">{r.testCode}</span></p>
                            <table className="w-full mt-2 text-xs">
                              <tbody>
                                {r.values.map((v, vidx) => (
                                  <tr key={vidx}>
                                    <td className="py-1 text-slate-600 w-1/3">{v.parameterName}</td>
                                    <td className="py-1 font-mono text-slate-800">{v.displayValue} {v.unit || ''}</td>
                                    <td className="py-1 text-slate-400">{v.referenceRange}</td>
                                    <td className="py-1 text-right text-slate-500">{v.rangeFlag.replace(/_/g, ' ')}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </div>
                    </div>

                    {detail.preview.pendingTests.length > 0 && (
                      <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-sm text-amber-700">
                        <p className="font-semibold flex items-center gap-2"><Clock className="w-4 h-4" /> Pending tests</p>
                        <p className="text-xs mt-1">
                          {detail.preview.pendingTests.map((t) => `${t.testName} (${t.status})`).join(', ')}
                        </p>
                        {!detail.policy.allowPartialRelease && (
                          <p className="text-xs mt-1 font-medium">Partial release is disabled; all tests must be approved first.</p>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="p-4 rounded-lg bg-slate-50 text-sm text-slate-500">This order is cancelled and cannot be reported.</div>
                )}

                {canRelease && detail.order.status !== 'cancelled' && (
                  <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                    <button
                      onClick={handlePublishClick}
                      disabled={publishing || !detail.preview || detail.preview.results.length === 0}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                      {publishing ? 'Releasing…' : detail.versions.length > 0 ? 'Release New Version' : 'Release Report'}
                    </button>
                  </div>
                )}

                <div className="border-t border-slate-100 pt-4">
                  <p className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-2">
                    <History className="w-4 h-4 text-slate-400" /> Version history
                  </p>
                  <div className="space-y-2">
                    {detail.versions.length === 0 && <p className="text-xs text-slate-500">No versions yet.</p>}
                    {detail.versions.map((v) => (
                      <div key={v.id} className="flex items-center justify-between gap-3 border border-slate-100 rounded-lg px-3 py-2">
                        <div>
                          <p className="font-medium text-slate-700 text-sm">
                            Version {v.version}
                            {v.isPartial && <span className="ml-2 text-[11px] text-amber-600 font-semibold">partial</span>}
                          </p>
                          <p className="text-xs text-slate-500">
                            {v.releasedAt ? `Released ${new Date(v.releasedAt).toLocaleString()} by ${v.releasedByName || 'Staff'}` : `Created ${new Date(v.createdAt).toLocaleString()} by ${v.requestedByName}`}
                          </p>
                          {v.correctionReason && <p className="text-[11px] text-slate-400 mt-0.5">Reason: {v.correctionReason}</p>}
                          {v.failureReason && <p className="text-[11px] text-red-500 mt-0.5">{v.failureReason}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${VERSION_STYLES[v.state] || 'bg-slate-100 text-slate-600'}`}>
                            {v.state}
                          </span>
                          {v.state === 'released' && v.fileId && (
                            <button
                              onClick={() => downloadFile(v.fileId!, detail.order.orderNumber, v.version)}
                              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Download className="w-3.5 h-3.5" /> PDF
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {correctionOpen && detail && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCorrectionSubmit} className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-800">Correction Reason Required</h3>
            <p className="text-sm text-slate-500">
              This release replaces previously reported results or patient identity. Please document the reason.
            </p>
            <textarea
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              required
              minLength={3}
              rows={3}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              placeholder="Reason for the corrected report"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCorrectionOpen(false)} className="px-4 py-2 rounded-lg border border-slate-300 text-sm">
                Cancel
              </button>
              <button
                type="submit"
                disabled={publishing || correctionReason.trim().length < 3}
                className="px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 disabled:opacity-50"
              >
                {publishing ? 'Releasing…' : 'Release Corrected Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
