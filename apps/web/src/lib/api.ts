import { useAuthStore } from '../stores/authStore.js';

const API_BASE = '/api/v1';

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const token = useAuthStore.getState().token;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {})
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers
  });

  // Only redirect if 401 occurs on protected endpoints, NOT on the login endpoint itself
  if (response.status === 401 && !endpoint.includes('/auth/login')) {
    useAuthStore.getState().logout();
    window.location.href = '/login';
    throw new Error('Session expired. Please log in again.');
  }

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || 'API Request failed');
  }

  return data as T;
}

export async function apiDownload(endpoint: string): Promise<Blob> {
  const token = useAuthStore.getState().token;
  const response = await fetch(`${API_BASE}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });

  if (response.status === 401) {
    useAuthStore.getState().logout();
    window.location.href = '/login';
    throw new Error('Session expired. Please log in again.');
  }

  if (!response.ok) {
    let message = 'Download failed';
    try {
      const data = await response.json();
      message = data.error || message;
    } catch {
      // Non-JSON error body
    }
    throw new Error(message);
  }

  return response.blob();
}
