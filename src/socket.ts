import { io, type Socket } from 'socket.io-client';

const SERVER_STORAGE_KEY = 'royal_rummy_server_url_v1';
const SESSION_KEY = 'royal_rummy_tab_session_v1';

const DEFAULT_NATIVE_URL =
  import.meta.env.VITE_SERVER_URL || 'https://story-department-finish-beef.trycloudflare.com';

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
  };
}

export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const capWin = window as CapacitorWindow;
  if (capWin.Capacitor?.isNativePlatform?.()) return true;
  const { protocol, hostname, port } = window.location;
  return (
    protocol === 'capacitor:' ||
    protocol === 'file:' ||
    (hostname === 'localhost' && !port)
  );
}

export function getServerUrl(): string {
  try {
    const saved = localStorage.getItem(SERVER_STORAGE_KEY);
    if (saved) return saved.replace(/\/+$/, '');
  } catch {
    // ignore
  }
  if (import.meta.env.VITE_SERVER_URL) {
    return String(import.meta.env.VITE_SERVER_URL).replace(/\/+$/, '');
  }
  return isNativeApp() ? DEFAULT_NATIVE_URL : '';
}

export function saveServerUrl(url: string): void {
  try {
    const cleaned = String(url || '').trim().replace(/\/+$/, '');
    if (cleaned) {
      localStorage.setItem(SERVER_STORAGE_KEY, cleaned);
    } else {
      localStorage.removeItem(SERVER_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

const initialUrl = getServerUrl();

export const socket: Socket = io(initialUrl || undefined, {
  autoConnect: true,
  transports: ['polling', 'websocket'],
});

export function reconnectSocketToNewServer(url: string): void {
  saveServerUrl(url);
  window.location.reload();
}

export interface TabSessionData {
  roomCode: string;
  playerToken: string;
  playerId: string;
}

export function saveTabSession(data: TabSessionData): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export function loadTabSession(): TabSessionData | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as TabSessionData) : null;
  } catch {
    return null;
  }
}

export function clearTabSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}
