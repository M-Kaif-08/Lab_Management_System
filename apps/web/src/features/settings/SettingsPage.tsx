import React, { useState, useEffect } from 'react';
import { Building2, Save, CheckCircle2, ShieldCheck, AlertCircle, Lock } from 'lucide-react';
import { apiRequest } from '../../lib/api.js';
import { LabProfile, LabPolicy } from '@lab/contracts';
import { useAuthStore } from '../../stores/authStore.js';

interface PolicyForm {
  allowSelfReview: boolean;
  allowPartialReports: boolean;
  requireFullPaymentForDelivery: boolean;
}

export function SettingsPage() {
  const { user } = useAuthStore();
  const canManagePolicies = user?.permissions?.includes('lab:manage') || false;

  const [profile, setProfile] = useState<LabProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState(false);

  const [policy, setPolicy] = useState<LabPolicy | null>(null);
  const [policyForm, setPolicyForm] = useState<PolicyForm>({
    allowSelfReview: false,
    allowPartialReports: true,
    requireFullPaymentForDelivery: false
  });
  const [policyReason, setPolicyReason] = useState('');
  const [reconfirm, setReconfirm] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [confirmingPolicy, setConfirmingPolicy] = useState(false);
  const [policyMessage, setPolicyMessage] = useState('');
  const [policyError, setPolicyError] = useState('');

  useEffect(() => {
    async function loadProfile() {
      try {
        const data = await apiRequest<LabProfile>('/lab/profile');
        setProfile(data);
      } catch (err) {
        console.error('Failed to load lab profile', err);
      } finally {
        setLoading(false);
      }
    }
    loadProfile();
  }, []);

  useEffect(() => {
    if (!canManagePolicies) return;
    async function loadPolicy() {
      try {
        const data = await apiRequest<LabPolicy>('/settings/policies');
        setPolicy(data);
        setPolicyForm({
          allowSelfReview: data.allowSelfReview,
          allowPartialReports: data.allowPartialReports,
          requireFullPaymentForDelivery: data.requireFullPaymentForDelivery
        });
      } catch (err) {
        console.error('Failed to load policy settings', err);
      }
    }
    loadPolicy();
  }, [canManagePolicies]);

  const savePolicy = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!policy) return;
    if (policyReason.trim().length < 3) {
      setPolicyError('Record a short reason (at least 3 characters) for the audit trail.');
      return;
    }
    try {
      setSavingPolicy(true);
      setPolicyError('');
      setPolicyMessage('');
      const updated = await apiRequest<LabPolicy>('/settings/policies', {
        method: 'PUT',
        body: JSON.stringify({
          ...policyForm,
          expectedRowVersion: policy.rowVersion,
          reason: policyReason.trim(),
          reconfirm
        })
      });
      setPolicy(updated);
      setPolicyForm({
        allowSelfReview: updated.allowSelfReview,
        allowPartialReports: updated.allowPartialReports,
        requireFullPaymentForDelivery: updated.requireFullPaymentForDelivery
      });
      setPolicyReason('');
      setReconfirm(false);
      setPolicyMessage(
        updated.policiesConfirmedAt
          ? 'Policy settings saved and reconfirmed by you.'
          : 'Policy settings saved. Confirmation is required before pilot use.'
      );
    } catch (err: any) {
      setPolicyError(err.message || 'Failed to save policy settings');
    } finally {
      setSavingPolicy(false);
    }
  };

  const confirmPolicy = async () => {
    if (!policy) return;
    try {
      setConfirmingPolicy(true);
      setPolicyError('');
      setPolicyMessage('');
      const updated = await apiRequest<LabPolicy>('/settings/policies/confirm', {
        method: 'POST',
        body: JSON.stringify({ expectedRowVersion: policy.rowVersion })
      });
      setPolicy(updated);
      setPolicyMessage('Policy settings confirmed.');
    } catch (err: any) {
      setPolicyError(err.message || 'Failed to confirm policy settings');
    } finally {
      setConfirmingPolicy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    try {
      setSaving(true);
      setSuccess(false);
      const updated = await apiRequest<LabProfile>('/lab/profile', {
        method: 'PUT',
        body: JSON.stringify(profile)
      });
      setProfile(updated);
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (err: any) {
      alert(err.message || 'Error updating settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="p-8 text-center text-slate-400">Loading settings...</div>;
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Building2 className="w-5 h-5 text-teal-600" /> Lab Configuration & Branding
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">Customize your lab identity, address, and report header/footers</p>
        </div>
      </div>

      <form onSubmit={handleSave} className="bg-white p-8 rounded-xl border border-slate-200 shadow-sm space-y-6">
        {success && (
          <div className="p-4 bg-teal-50 border border-teal-200 rounded-lg flex items-center gap-2 text-sm text-teal-800">
            <CheckCircle2 className="w-5 h-5 text-teal-600" />
            <span>Lab settings updated successfully!</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-6">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Laboratory Name *</label>
            <input
              type="text"
              required
              value={profile?.name || ''}
              onChange={(e) => setProfile(p => p ? { ...p, name: e.target.value } : null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Tagline</label>
            <input
              type="text"
              value={profile?.tagline || ''}
              onChange={(e) => setProfile(p => p ? { ...p, tagline: e.target.value } : null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-6">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Contact Phone *</label>
            <input
              type="text"
              required
              value={profile?.phone || ''}
              onChange={(e) => setProfile(p => p ? { ...p, phone: e.target.value } : null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Email</label>
            <input
              type="email"
              value={profile?.email || ''}
              onChange={(e) => setProfile(p => p ? { ...p, email: e.target.value } : null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Currency Code</label>
            <input
              type="text"
              value={profile?.currency || 'PKR'}
              onChange={(e) => setProfile(p => p ? { ...p, currency: e.target.value } : null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-6">
          <div className="col-span-2">
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Address *</label>
            <input
              type="text"
              required
              value={profile?.address || ''}
              onChange={(e) => setProfile(p => p ? { ...p, address: e.target.value } : null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">City *</label>
            <input
              type="text"
              required
              value={profile?.city || ''}
              onChange={(e) => setProfile(p => p ? { ...p, city: e.target.value } : null)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Report Header Notice</label>
          <textarea
            rows={2}
            value={profile?.reportHeader || ''}
            onChange={(e) => setProfile(p => p ? { ...p, reportHeader: e.target.value } : null)}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Report Footer Disclaimer</label>
          <textarea
            rows={2}
            value={profile?.reportFooter || ''}
            onChange={(e) => setProfile(p => p ? { ...p, reportFooter: e.target.value } : null)}
            className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>

        <div className="pt-4 border-t border-slate-100 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition shadow-sm disabled:opacity-50"
          >
            <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {canManagePolicies && policy && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-6 border-b border-slate-100 flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-teal-600" /> Clinical & delivery policies
              </h2>
              <p className="text-sm text-slate-500 mt-0.5">
                Version {policy.rowVersion}
                {policy.updatedByName ? ` · last changed by ${policy.updatedByName}` : ''}
                {policy.updatedAt ? ` on ${new Date(policy.updatedAt).toLocaleString()}` : ''}
              </p>
            </div>
            {policy.policiesConfirmedAt ? (
              <span className="flex items-center gap-1.5 px-3 py-1 bg-emerald-50 border border-emerald-200 text-emerald-700 rounded-lg text-xs font-semibold">
                <Lock className="w-3.5 h-3.5" /> Confirmed
              </span>
            ) : (
              <span className="flex items-center gap-1.5 px-3 py-1 bg-amber-50 border border-amber-200 text-amber-700 rounded-lg text-xs font-semibold">
                <AlertCircle className="w-3.5 h-3.5" /> Confirmation required
              </span>
            )}
          </div>

          <form onSubmit={savePolicy} className="p-6 space-y-5">
            {!policy.policiesConfirmedAt && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
                These engineering defaults must be reviewed and confirmed by a lab administrator before the pilot.
                Confirmation is cleared whenever a policy value changes.
              </div>
            )}
            {policyMessage && (
              <div className="p-3 bg-teal-50 border border-teal-200 rounded-lg flex items-center gap-2 text-sm text-teal-800">
                <CheckCircle2 className="w-4 h-4 text-teal-600" /> {policyMessage}
              </div>
            )}
            {policyError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-2 text-sm text-rose-700">
                <AlertCircle className="w-4 h-4" /> {policyError}
              </div>
            )}

            <div className="space-y-3">
              <PolicyToggle
                checked={policyForm.allowSelfReview}
                onChange={(checked) => setPolicyForm((prev) => ({ ...prev, allowSelfReview: checked }))}
                title="Allow self-review"
                description="A staff member who entered or submitted results may also approve them. The lab administrator can always self-review; this setting controls other staff."
              />
              <PolicyToggle
                checked={policyForm.allowPartialReports}
                onChange={(checked) => setPolicyForm((prev) => ({ ...prev, allowPartialReports: checked }))}
                title="Allow partial report release"
                description="Release approved results while other tests on the same order remain pending."
              />
              <PolicyToggle
                checked={policyForm.requireFullPaymentForDelivery}
                onChange={(checked) =>
                  setPolicyForm((prev) => ({ ...prev, requireFullPaymentForDelivery: checked }))
                }
                title="Require full payment before routine delivery"
                description="Blocks report downloads for delivery staff while a balance is outstanding. Reviewers keep access for corrections; clinical approval is never changed by payment."
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
                  Change reason *
                </label>
                <input
                  value={policyReason}
                  onChange={(e) => setPolicyReason(e.target.value)}
                  placeholder="Why is this policy changing?"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700 md:mt-6">
                <input
                  type="checkbox"
                  checked={reconfirm}
                  onChange={(e) => setReconfirm(e.target.checked)}
                  className="accent-teal-600"
                />
                Reconfirm these policies with this change
              </label>
            </div>

            {policy.policiesConfirmedAt && (
              <p className="text-xs text-slate-500">
                Confirmed by {policy.policiesConfirmedByName || 'staff'} on{' '}
                {new Date(policy.policiesConfirmedAt).toLocaleString()}
              </p>
            )}

            <div className="pt-4 border-t border-slate-100 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={confirmPolicy}
                disabled={confirmingPolicy || savingPolicy}
                className="flex items-center gap-2 bg-slate-800 hover:bg-slate-900 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition shadow-sm disabled:opacity-50"
              >
                <Lock className="w-4 h-4" /> {confirmingPolicy ? 'Confirming...' : 'Confirm current policies'}
              </button>
              <button
                type="submit"
                disabled={savingPolicy || confirmingPolicy}
                className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition shadow-sm disabled:opacity-50"
              >
                <Save className="w-4 h-4" /> {savingPolicy ? 'Saving...' : 'Save policy changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function PolicyToggle({
  checked,
  onChange,
  title,
  description
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  description: string;
}) {
  return (
    <label className={`flex items-start gap-3 p-4 border rounded-lg cursor-pointer transition ${
      checked ? 'border-teal-300 bg-teal-50' : 'border-slate-200 hover:border-slate-300'
    }`}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 accent-teal-600"
      />
      <span>
        <span className="block text-sm font-semibold text-slate-800">{title}</span>
        <span className="block text-xs text-slate-500 mt-0.5">{description}</span>
      </span>
    </label>
  );
}
