// Centralized HTTP entry point. Keeps the same relative API routes used by the Node.js backend.
export function apiFetch(input, init) { return window.fetch(input, init); }
export async function apiJson(input, init) {
  const response = await apiFetch(input, init);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}
