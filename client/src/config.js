// Same-origin by default: in development Vite proxies /api and /ws to the server.
// Set VITE_API_BASE (e.g. https://api.example.com) when the API lives elsewhere.
export const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');

export function wsUrl() {
  if (API_BASE) return `${API_BASE.replace(/^http/, 'ws')}/ws`;
  const { protocol, host } = window.location;
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws`;
}
