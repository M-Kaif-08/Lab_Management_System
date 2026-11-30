import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  FlaskConical,
  ClipboardList,
  X,
  Save,
  Send,
  History,
  AlertTriangle,
  CheckCircle2,
  Clock,
  RotateCcw
} from 'lucide-react';
import { apiRequest } from '../../lib/api.js';
import { useAuthStore } from '../../stores/authStore.js';

interface SnapshotRange {
  gender?: string;
  referenceSex?: string;
  minAgeYears?: number | null;
  maxAgeYears?: number | null;
  normalLow?: string | number | null;
  normalHigh?: string | number | null;
  lowValue?: string | number | null;
  highValue?: string | number | null;
  criticalLow?: string | number | null;
  criticalHigh?: string | number | null;
  normalText?: string | null;
  displayText?: string | null;
}

interface SnapshotParameter {
  parameterId: string;
  name: string;
  unit?: string | null;
  resultType: string;
  decimalPlaces?: number | null;
  required?: boolean;
  options?: string[] | null;
  choices?: Array<{ code: string; label?: string }> | null;
  ranges?: SnapshotRange[];
}

interface SampleLink {
  sampleId: string;
  barcode: string;
  sampleType: string;
  status: string;
  isEligibleForResult: boolean;
}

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

interface Revision {
  id: string;
  revision: number;
  state: string;
  amendmentOfId: string | null;
  amendmentReason: string | null;
  enteredByName: string | null;
  submittedAt: string | null;
  technicianNotes: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
  values: ResultValue[];
  samples: Array<{ sampleId: string; barcode: string; status: string }>;
  review: { decision: string; reason: string | null; reviewerName: string | null; decidedAt: string } | null;
}

interface Workspace {
  orderItemId: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  patientSnapshot: any;
  patientName: string;
  patientMrn: string;
  testCode: string;
  testName: string;
  sampleType: string;
  parametersSnapshot: SnapshotParameter[] | null;
  samples: SampleLink[];
  revisions: Revision[];
}

interface QueueItem {
  orderItemId: string;
  orderNumber: string;
  patientName: string;
  patientMrn: string;
  testName: string;
  testCode: string;
  sampleType: string;
  currentState: string;
  orderCreatedAt: string;
  samples: SampleLink[];
  revisionsCount: number;
}

const STATE_LABELS: Record<string, string> = {
  pending_entry: 'Pending Entry',
  draft: 'Draft',
  submitted: 'Awaiting Review',
  rejected: 'Rejected',
  approved: 'Approved'
};

const STATE_STYLES: Record<string, string> = {
  pending_entry: 'bg-slate-100 text-slate-600',
  draft: 'bg-amber-100 text-amber-700',
  submitted: 'bg-sky-100 text-sky-700',
  rejected: 'bg-red-100 text-red-700',
  approved: 'bg-emerald-100 text-emerald-700'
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

function formatRange(range?: SnapshotRange | null) {
  if (!range) return '—';
  if (range.displayText) return range.displayText;
  if (range.normalText) return range.normalText;
  const low = range.lowValue ?? range.normalLow;
  const high = range.highValue ?? range.normalHigh;
  if (low !== null && low !== undefined && high !== null && high !== undefined) return `${low} – ${high}`;
  if (low !== null && low !== undefined) return `≥ ${low}`;
  if (high !== null && high !== undefined) return `≤ ${high}`;
  return '—';
}

function paramOptions(p: SnapshotParameter) {
  const opts = (p.options || []).map((o) => ({ code: o, label: o }));
  for (const c of p.choices || []) opts.push({ code: c.code, label: c.label || c.code });
  return opts;
}

function savedDisplay(v?: ResultValue) {
  if (!v) return '—';
  if (v.numericValue !== null && v.numericValue !== undefined) return v.numericValue;
  return v.choiceCode || v.textValue || '—';
}

export function ResultsPage() {
  const user = useAuthStore((s) => s.user);
  const canEnterResults = user?.permissions?.includes('result:enter') || false;
  const canApprove = user?.permissions?.includes('result:approve') || false;

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('all');

  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);

  const [inputs, setInputs] = useState<Record<string, { value: string; comment: string }>>({});
  const [selectedSamples, setSelectedSamples] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const [amendOpen, setAmendOpen] = useState(false);
  const [amendReason, setAmendReason] = useState('');
  const [amending, setAmending] = useState(false);

  const fetchQueue = async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.append('state', stateFilter);
      if (query) params.append('query', query);
      const res = await apiRequest<{ items: QueueItem[]; total: number }>(`/results/queue?${params.toString()}`);
      setQueue(res.items);
      setTotal(res.total);
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to load work queue' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stateFilter, query]);

  const activeDraft = useMemo(
    () => workspace?.revisions.find((r) => r.state === 'draft') || null,
    [workspace]
  );
  const latestApproved = useMemo(
    () => workspace?.revisions.find((r) => r.state === 'approved') || null,
    [workspace]
  );
  const currentState = useMemo(() => {
    if (!workspace) return 'pending_entry';
    if (activeDraft) return 'draft';
    if (workspace.revisions.some((r) => r.state === 'submitted')) return 'submitted';
    if (latestApproved) return 'approved';
    if (workspace.revisions.length > 0) return workspace.revisions[0].state;
    return 'pending_entry';
  }, [workspace, activeDraft, latestApproved]);

  const canEdit = canEnterResults && (currentState === 'pending_entry' || currentState === 'draft' || currentState === 'rejected');
  const canAmend = currentState === 'approved' && (canEnterResults || canApprove);

  const baselineRevision = activeDraft || workspace?.revisions[0] || null;
  const params = workspace?.parametersSnapshot || [];

  const openWorkspace = async (orderItemId: string) => {
    try {
      setWorkspaceLoading(true);
      setMessage(null);
      const res = await apiRequest<Workspace>(`/results/order-items/${orderItemId}`);
      setWorkspace(res);

      const draft = res.revisions.find((r) => r.state === 'draft');
      const baseline = draft || res.revisions[0] || null;
      const nextInputs: Record<string, { value: string; comment: string }> = {};
      for (const p of res.parametersSnapshot || []) {
        const saved = baseline?.values.find((v) => v.orderParameterId === p.parameterId);
        let value = '';
        if (saved) {
          value = saved.numericValue ?? saved.choiceCode ?? saved.textValue ?? '';
        }
        nextInputs[p.parameterId] = { value: value ?? '', comment: saved?.comment || '' };
      }
      setInputs(nextInputs);

      const draftSampleIds = draft?.samples.map((s) => s.sampleId) || [];
      const eligible = res.samples.filter((s) => s.isEligibleForResult).map((s) => s.sampleId);
      setSelectedSamples(draftSampleIds.length > 0 ? draftSampleIds : eligible);
      setNotes(draft?.technicianNotes || '');
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to open result workspace' });
    } finally {
      setWorkspaceLoading(false);
    }
  };

  const closeWorkspace = () => {
    setWorkspace(null);
    setInputs({});
    setSelectedSamples([]);
    setNotes('');
    setAmendOpen(false);
    setAmendReason('');
    setMessage(null);
  };

  const buildValues = () => {
    const values: any[] = [];
    for (const p of params) {
      const entry = inputs[p.parameterId];
      const raw = entry?.value?.trim();
      if (!raw) continue;
      const comment = entry?.comment?.trim() || null;
      if (p.resultType === 'numeric') {
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          throw new Error(`"${p.name}" requires a valid number`);
        }
        values.push({ orderParameterId: p.parameterId, numericValue: num, comment });
      } else if (p.resultType === 'options' || p.resultType === 'choice') {
        values.push({ orderParameterId: p.parameterId, choiceCode: raw, comment });
      } else {
        values.push({ orderParameterId: p.parameterId, textValue: raw, comment });
      }
    }
    return values;
  };

  const persistDraft = async () => {
    if (!workspace) throw new Error('No workspace selected');
    const values = buildValues();
    const payload = {
      orderItemId: workspace.orderItemId,
      sampleIds: selectedSamples,
      values,
      technicianNotes: notes || null,
      ...(activeDraft ? { rowVersion: activeDraft.rowVersion } : {})
    };
    return apiRequest<any>('/results/draft', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  };

  const handleSaveDraft = async () => {
    try {
      setSaving(true);
      setMessage(null);
      const saved = await persistDraft();
      setMessage({ type: 'success', text: `Draft revision ${saved.revision} saved.` });
      await openWorkspace(workspace!.orderItemId);
      fetchQueue();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to save draft' });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    try {
      setSubmitting(true);
      setMessage(null);
      // Always persist latest edits first so validation runs against the final payload.
      const saved = await persistDraft();
      await apiRequest(`/results/${saved.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ rowVersion: saved.rowVersion })
      });
      setMessage({ type: 'success', text: 'Results submitted for review.' });
      await openWorkspace(workspace!.orderItemId);
      fetchQueue();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to submit results' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAmend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspace) return;
    try {
      setAmending(true);
      setMessage(null);
      await apiRequest(`/results/order-items/${workspace.orderItemId}/amend`, {
        method: 'POST',
        body: JSON.stringify({ reason: amendReason })
      });
      setAmendOpen(false);
      setAmendReason('');
      await openWorkspace(workspace.orderItemId);
      fetchQueue();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message || 'Failed to start amendment' });
    } finally {
      setAmending(false);
    }
  };

  const setInput = (parameterId: string, field: 'value' | 'comment', value: string) => {
    setInputs((prev) => ({
      ...prev,
      [parameterId]: { value: prev[parameterId]?.value || '', comment: prev[parameterId]?.comment || '', [field]: value }
    }));
  };

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-teal-600" />
            Result Entry
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Enter validated results against received samples, then submit for independent review.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            <option value="all">All states</option>
            <option value="pending_entry">Pending entry</option>
            <option value="draft">Draft</option>
            <option value="submitted">Awaiting review</option>
            <option value="rejected">Rejected</option>
            <option value="approved">Approved</option>
          </select>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Order, patient, test, barcode…"
              className="pl-9 pr-3 py-2 w-64 border border-slate-300 rounded-lg text-sm"
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 text-sm text-slate-500">
          <span>{total} test item(s)</span>
          {loading && <span>Loading…</span>}
        </div>
        <div className="divide-y divide-slate-100">
          {!loading && queue.length === 0 && (
            <div className="p-10 text-center text-slate-500 text-sm">No test items match the current filters.</div>
          )}
          {queue.map((item) => (
            <button
              key={item.orderItemId}
              onClick={() => openWorkspace(item.orderItemId)}
              className="w-full text-left px-5 py-4 hover:bg-slate-50 transition flex flex-wrap items-center gap-4"
            >
              <div className="w-10 h-10 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center shrink-0">
                <FlaskConical className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-[200px]">
                <p className="font-semibold text-slate-800">
                  {item.testName} <span className="text-xs font-mono text-slate-400">{item.testCode}</span>
                </p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {item.patientName} · {item.patientMrn} · {item.orderNumber}
                </p>
              </div>
              <div className="text-xs text-slate-500 min-w-[120px]">
                <p>{item.sampleType}</p>
                <p className="mt-0.5">{item.samples.length} sample(s)</p>
              </div>
              <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATE_STYLES[item.currentState] || STATE_STYLES.pending_entry}`}>
                {STATE_LABELS[item.currentState] || item.currentState}
              </span>
            </button>
          ))}
        </div>
      </div>

      {(workspace || workspaceLoading) && (
        <div className="fixed inset-0 bg-slate-900/40 z-40 flex justify-end">
          <div className="bg-white w-full max-w-4xl h-full overflow-y-auto shadow-2xl">
            {workspaceLoading || !workspace ? (
              <div className="p-10 text-slate-500 text-sm">Loading workspace…</div>
            ) : (
              <div className="p-6 space-y-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h3 className="text-lg font-bold text-slate-800">
                      {workspace.testName} <span className="text-xs font-mono text-slate-400">{workspace.testCode}</span>
                    </h3>
                    <p className="text-sm text-slate-500 mt-1">
                      {workspace.patientName} · {workspace.patientMrn} · {workspace.orderNumber}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATE_STYLES[currentState] || STATE_STYLES.pending_entry}`}>
                      {STATE_LABELS[currentState] || currentState}
                    </span>
                    <button onClick={closeWorkspace} className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg">
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {message && (
                  <div className={`p-3 rounded-lg text-sm flex items-start gap-2 ${message.type === 'error' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
                    {message.type === 'error' ? <AlertTriangle className="w-4 h-4 mt-0.5" /> : <CheckCircle2 className="w-4 h-4 mt-0.5" />}
                    <span>{message.text}</span>
                  </div>
                )}

                {/* Sample selection */}
                <div className="border border-slate-200 rounded-lg p-4">
                  <p className="text-sm font-semibold text-slate-700 mb-2">Linked samples</p>
                  <div className="space-y-2">
                    {workspace.samples.length === 0 && <p className="text-xs text-slate-500">No samples linked to this test.</p>}
                    {workspace.samples.map((s) => (
                      <label key={s.sampleId} className="flex items-center gap-3 text-sm">
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={selectedSamples.includes(s.sampleId)}
                          onChange={(e) => {
                            setSelectedSamples((prev) =>
                              e.target.checked ? [...prev, s.sampleId] : prev.filter((id) => id !== s.sampleId)
                            );
                          }}
                          className="rounded border-slate-300 text-teal-600"
                        />
                        <span className="font-mono text-xs text-slate-600">{s.barcode}</span>
                        <span className="text-xs text-slate-500">{s.sampleType}</span>
                        <span className={`text-[11px] px-2 py-0.5 rounded-full ${s.isEligibleForResult ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                          {s.status}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Parameter entry */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-slate-500 text-xs uppercase tracking-wide">
                      <tr>
                        <th className="text-left px-4 py-2.5">Parameter</th>
                        <th className="text-left px-4 py-2.5">Reference</th>
                        <th className="text-left px-4 py-2.5">Result</th>
                        <th className="text-left px-4 py-2.5">Flag</th>
                        <th className="text-left px-4 py-2.5">Comment</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {params.length === 0 && (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-slate-500 text-xs">
                            This test has no configurable parameters in its order snapshot.
                          </td>
                        </tr>
                      )}
                      {params.map((p) => {
                        const saved = baselineRevision?.values.find((v) => v.orderParameterId === p.parameterId);
                        const options = paramOptions(p);
                        const range = p.ranges && p.ranges.length > 0 ? p.ranges[0] : null;
                        return (
                          <tr key={p.parameterId} className="align-top">
                            <td className="px-4 py-3">
                              <p className="font-medium text-slate-800">{p.name}</p>
                              <p className="text-xs text-slate-400 mt-0.5">
                                {p.unit || 'no unit'} · {p.resultType}
                                {p.required !== false ? ' · required' : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-xs text-slate-500">{formatRange(range)}</td>
                            <td className="px-4 py-3">
                              {options.length > 0 ? (
                                <select
                                  disabled={!canEdit}
                                  value={inputs[p.parameterId]?.value || ''}
                                  onChange={(e) => setInput(p.parameterId, 'value', e.target.value)}
                                  className="w-40 border border-slate-300 rounded-lg px-2 py-1.5 text-sm disabled:bg-slate-50"
                                >
                                  <option value="">—</option>
                                  {options.map((o) => (
                                    <option key={o.code} value={o.code}>{o.label}</option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  disabled={!canEdit}
                                  type={p.resultType === 'numeric' ? 'number' : 'text'}
                                  step={p.decimalPlaces !== null && p.decimalPlaces !== undefined ? `0.${'0'.repeat(Math.max(p.decimalPlaces - 1, 0))}1` : 'any'}
                                  value={inputs[p.parameterId]?.value || ''}
                                  onChange={(e) => setInput(p.parameterId, 'value', e.target.value)}
                                  className="w-40 border border-slate-300 rounded-lg px-2 py-1.5 text-sm disabled:bg-slate-50"
                                />
                              )}
                              {saved && (
                                <p className="text-[11px] text-slate-400 mt-1">Saved: {savedDisplay(saved)}</p>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              {saved ? (
                                <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] ${FLAG_STYLES[saved.rangeFlag] || FLAG_STYLES.not_applicable}`}>
                                  {flagLabel(saved.rangeFlag)}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <input
                                disabled={!canEdit}
                                value={inputs[p.parameterId]?.comment || ''}
                                onChange={(e) => setInput(p.parameterId, 'comment', e.target.value)}
                                placeholder="Optional"
                                className="w-44 border border-slate-300 rounded-lg px-2 py-1.5 text-sm disabled:bg-slate-50"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1">Technician notes</label>
                  <textarea
                    disabled={!canEdit}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={2}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm disabled:bg-slate-50"
                    placeholder="Optional remarks about the run, analyzer or specimen"
                  />
                </div>

                {currentState === 'submitted' && (
                  <div className="p-3 rounded-lg bg-sky-50 text-sky-700 text-sm flex items-center gap-2">
                    <Clock className="w-4 h-4" /> Submitted and awaiting independent review.
                  </div>
                )}

                {canEdit && (
                  <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                    <button
                      onClick={handleSaveDraft}
                      disabled={saving || submitting}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Save className="w-4 h-4" /> {saving ? 'Saving…' : 'Save Draft'}
                    </button>
                    <button
                      onClick={handleSubmit}
                      disabled={saving || submitting}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-teal-600 text-white text-sm font-semibold hover:bg-teal-700 disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" /> {submitting ? 'Submitting…' : 'Submit for Review'}
                    </button>
                  </div>
                )}

                {canAmend && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                    <p className="text-xs text-slate-500 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      Approved. Amendments create a new traceable revision and require review again.
                    </p>
                    <button
                      onClick={() => setAmendOpen(true)}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600"
                    >
                      <RotateCcw className="w-4 h-4" /> Start Amendment
                    </button>
                  </div>
                )}

                {/* Revision history */}
                <div className="border-t border-slate-100 pt-4">
                  <p className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-2">
                    <History className="w-4 h-4 text-slate-400" /> Revision history
                  </p>
                  <div className="space-y-2">
                    {workspace.revisions.length === 0 && <p className="text-xs text-slate-500">No revisions yet.</p>}
                    {workspace.revisions.map((r) => (
                      <div key={r.id} className="flex items-center justify-between gap-3 text-sm border border-slate-100 rounded-lg px-3 py-2">
                        <div>
                          <p className="font-medium text-slate-700">
                            Rev {r.revision}
                            {r.amendmentOfId && <span className="ml-2 text-[11px] text-amber-600 font-semibold">amendment</span>}
                          </p>
                          <p className="text-xs text-slate-500">
                            {r.enteredByName || 'Unknown'} · {new Date(r.updatedAt).toLocaleString()}
                            {r.amendmentReason ? ` · ${r.amendmentReason}` : ''}
                          </p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${STATE_STYLES[r.state] || STATE_STYLES.pending_entry}`}>
                          {r.state}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {amendOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={handleAmend} className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-800">Start Amendment</h3>
            <p className="text-sm text-slate-500">
              Provide a reason. A new revision will be created from the approved result and must be reviewed again.
            </p>
            <textarea
              value={amendReason}
              onChange={(e) => setAmendReason(e.target.value)}
              required
              minLength={3}
              rows={3}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              placeholder="Why is this result being amended?"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAmendOpen(false)} className="px-4 py-2 rounded-lg border border-slate-300 text-sm">
                Cancel
              </button>
              <button
                type="submit"
                disabled={amending || amendReason.trim().length < 3}
                className="px-4 py-2 rounded-lg bg-amber-500 text-white text-sm font-semibold hover:bg-amber-600 disabled:opacity-50"
              >
                {amending ? 'Creating…' : 'Create Amendment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
