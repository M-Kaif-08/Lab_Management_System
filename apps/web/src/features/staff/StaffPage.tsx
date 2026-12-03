import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Plus,
  ShieldCheck,
  UserCheck,
  UserX,
  Users,
  X
} from 'lucide-react';
import { apiRequest } from '../../lib/api.js';
import { RoleName, StaffListItem } from '@lab/contracts';

interface RoleOption {
  name: RoleName;
  description: string | null;
}

const roleLabels: Record<RoleName, string> = {
  lab_administrator: 'Lab administrator',
  receptionist: 'Receptionist',
  technician: 'Technician',
  authorized_reviewer: 'Authorized reviewer',
  cashier: 'Cashier'
};

interface StaffForm {
  username: string;
  fullName: string;
  email: string;
  phone: string;
  password: string;
  roles: RoleName[];
  isActive: boolean;
}

const emptyForm: StaffForm = {
  username: '',
  fullName: '',
  email: '',
  phone: '',
  password: '',
  roles: [],
  isActive: true
};

export function StaffPage() {
  const [staff, setStaff] = useState<StaffListItem[]>([]);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<StaffListItem | null>(null);
  const [form, setForm] = useState<StaffForm>(emptyForm);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const [resetTarget, setResetTarget] = useState<StaffListItem | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetReason, setResetReason] = useState('');
  const [resetting, setResetting] = useState(false);

  const load = async () => {
    try {
      setLoading(true);
      setError('');
      const [staffRes, rolesRes] = await Promise.all([
        apiRequest<{ items: StaffListItem[] }>('/users?includeInactive=true'),
        apiRequest<{ items: RoleOption[] }>('/users/roles')
      ]);
      setStaff(staffRes.items);
      setRoles(rolesRes.items);
    } catch (err: any) {
      setError(err.message || 'Failed to load staff');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setReason('');
    setEditorOpen(true);
  };

  const openEdit = (member: StaffListItem) => {
    setEditing(member);
    setForm({
      username: member.username,
      fullName: member.fullName,
      email: member.email || '',
      phone: member.phone || '',
      password: '',
      roles: member.roles,
      isActive: member.isActive
    });
    setReason('');
    setEditorOpen(true);
  };

  const toggleRole = (role: RoleName) => {
    setForm((prev) => ({
      ...prev,
      roles: prev.roles.includes(role) ? prev.roles.filter((r) => r !== role) : [...prev.roles, role]
    }));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (form.roles.length === 0) {
      setError('Select at least one role');
      return;
    }
    try {
      setSaving(true);
      setError('');
      if (editing) {
        await apiRequest<StaffListItem>(`/users/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            fullName: form.fullName,
            email: form.email || null,
            phone: form.phone || null,
            roles: form.roles,
            isActive: form.isActive,
            reason: reason || undefined
          })
        });
        setMessage('Staff member updated. Existing sessions were invalidated if roles or access changed.');
      } else {
        await apiRequest<StaffListItem>('/users', {
          method: 'POST',
          body: JSON.stringify({
            username: form.username,
            password: form.password,
            fullName: form.fullName,
            email: form.email || null,
            phone: form.phone || null,
            roles: form.roles,
            isActive: form.isActive
          })
        });
        setMessage('Staff member created.');
      }
      setEditorOpen(false);
      await load();
      window.setTimeout(() => setMessage(''), 4000);
    } catch (err: any) {
      setError(err.message || 'Failed to save staff member');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (member: StaffListItem) => {
    const nextActive = !member.isActive;
    const label = nextActive ? 'activate' : 'deactivate';
    if (!window.confirm(`${label[0].toUpperCase()}${label.slice(1)} ${member.fullName}?`)) return;
    try {
      setError('');
      await apiRequest(`/users/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          isActive: nextActive,
          reason: `Quick ${label} from staff settings`
        })
      });
      setMessage(`${member.fullName} ${nextActive ? 'activated' : 'deactivated'}.`);
      await load();
      window.setTimeout(() => setMessage(''), 4000);
    } catch (err: any) {
      setError(err.message || 'Failed to update staff status');
    }
  };

  const submitReset = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!resetTarget) return;
    try {
      setResetting(true);
      setError('');
      await apiRequest(`/users/${resetTarget.id}/password`, {
        method: 'POST',
        body: JSON.stringify({
          newPassword,
          reason: resetReason || undefined
        })
      });
      setMessage(`Password reset for ${resetTarget.fullName}. Existing sessions were invalidated.`);
      setResetTarget(null);
      setNewPassword('');
      setResetReason('');
      window.setTimeout(() => setMessage(''), 4000);
    } catch (err: any) {
      setError(err.message || 'Failed to reset password');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
            <Users className="w-5 h-5 text-teal-600" /> Staff & access
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage accounts, roles and activation. Role or access changes end existing sessions immediately.
          </p>
        </div>
        <button
          onClick={openCreate}
          className="flex items-center gap-2 bg-teal-600 hover:bg-teal-700 text-white px-4 py-2.5 rounded-lg text-sm font-medium transition shadow-sm"
        >
          <Plus className="w-4 h-4" /> Add staff member
        </button>
      </div>

      {message && (
        <div className="p-4 bg-teal-50 border border-teal-200 rounded-lg flex items-center gap-2 text-sm text-teal-800">
          <CheckCircle2 className="w-5 h-5 text-teal-600" /> {message}
        </div>
      )}
      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg flex items-center gap-2 text-sm text-rose-700">
          <AlertCircle className="w-5 h-5" /> {error}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase tracking-wider">
              <th className="py-3 px-4">Staff member</th>
              <th className="py-3 px-4">Roles</th>
              <th className="py-3 px-4">Financial grants</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">Loading staff...</td>
              </tr>
            ) : staff.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">No staff members found.</td>
              </tr>
            ) : (
              staff.map((member) => (
                <tr key={member.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-800">{member.fullName}</div>
                    <div className="text-xs text-slate-500 font-mono">@{member.username}</div>
                    {member.email && <div className="text-xs text-slate-400">{member.email}</div>}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex flex-wrap gap-1">
                      {member.roles.map((role) => (
                        <span key={role} className="px-2 py-0.5 bg-teal-50 border border-teal-200 text-teal-700 rounded text-xs font-medium">
                          {roleLabels[role] || role}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    {member.financialPermissions.length === 0 ? (
                      <span className="text-xs text-slate-400">None</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {member.financialPermissions.map((grant) => (
                          <span key={grant} className="px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-700 rounded text-xs font-medium">
                            {grant.replace('_', ' ')}
                          </span>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4">
                    <span className={`px-2 py-0.5 rounded text-xs font-semibold border ${
                      member.isActive
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}>
                      {member.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => openEdit(member)}
                        title="Edit"
                        className="p-2 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-lg transition"
                      >
                        <ShieldCheck className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setResetTarget(member)}
                        title="Reset password"
                        className="p-2 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition"
                      >
                        <KeyRound className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => toggleActive(member)}
                        title={member.isActive ? 'Deactivate' : 'Activate'}
                        className={`p-2 rounded-lg transition ${
                          member.isActive
                            ? 'text-slate-500 hover:text-rose-700 hover:bg-rose-50'
                            : 'text-slate-500 hover:text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {member.isActive ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {editorOpen && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={save} className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-auto">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-800">
                {editing ? `Edit ${editing.fullName}` : 'Add staff member'}
              </h3>
              <button type="button" onClick={() => setEditorOpen(false)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Username *</label>
                  <input
                    required
                    disabled={!!editing}
                    value={form.username}
                    onChange={(e) => setForm((prev) => ({ ...prev, username: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Full name *</label>
                  <input
                    required
                    value={form.fullName}
                    onChange={(e) => setForm((prev) => ({ ...prev, fullName: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Phone</label>
                  <input
                    value={form.phone}
                    onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
              </div>

              {!editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Initial password *</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={form.password}
                    onChange={(e) => setForm((prev) => ({ ...prev, password: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <p className="text-xs text-slate-400 mt-1">At least 8 characters, including a letter and a number.</p>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-2">Roles *</label>
                <div className="grid grid-cols-2 gap-2">
                  {roles.map((role) => (
                    <label
                      key={role.name}
                      className={`flex items-start gap-2 p-3 border rounded-lg cursor-pointer transition ${
                        form.roles.includes(role.name)
                          ? 'border-teal-300 bg-teal-50'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={form.roles.includes(role.name)}
                        onChange={() => toggleRole(role.name)}
                        className="mt-0.5 accent-teal-600"
                      />
                      <span>
                        <span className="block text-sm font-medium text-slate-800">{roleLabels[role.name] || role.name}</span>
                        {role.description && <span className="block text-xs text-slate-500">{role.description}</span>}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
                  className="accent-teal-600"
                />
                Account is active
              </label>

              {editing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Reason for change</label>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                    placeholder="Optional note for the audit trail"
                  />
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium bg-teal-600 hover:bg-teal-700 text-white rounded-lg transition disabled:opacity-50"
              >
                {saving ? 'Saving...' : editing ? 'Save changes' : 'Create staff member'}
              </button>
            </div>
          </form>
        </div>
      )}

      {resetTarget && (
        <div className="fixed inset-0 bg-slate-900/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={submitReset} className="bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-800">Reset password</h3>
              <button type="button" onClick={() => setResetTarget(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-600">
                Set a new password for <span className="font-semibold">{resetTarget.fullName}</span>. Their current session will end immediately.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">New password *</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">Reason</label>
                <input
                  value={resetReason}
                  onChange={(e) => setResetReason(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                  placeholder="Optional note for the audit trail"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="px-4 py-2 text-sm font-medium bg-amber-600 hover:bg-amber-700 text-white rounded-lg transition disabled:opacity-50"
              >
                {resetting ? 'Resetting...' : 'Reset password'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
