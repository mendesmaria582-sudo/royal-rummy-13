import {
  Bot,
  Globe,
  LogIn,
  PlusCircle,
  Server,
  Sparkles,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  getServerUrl,
  isNativeApp,
  reconnectSocketToNewServer,
} from '../socket.ts';

const AVATARS = ['👑', '🃏', '🦁', '🦊', '🐼', '💎', '🔥', '🎯'];

interface LobbyProps {
  connected: boolean;
  initialRoomCode: string;
  busy: boolean;
  error: string | null;
  onCreateRoom: (name: string, avatar: string) => void;
  onJoinRoom: (roomCode: string, name: string, avatar: string) => void;
  onPlaySolo: () => void;
}

export function Lobby({
  connected,
  initialRoomCode,
  busy,
  error,
  onCreateRoom,
  onJoinRoom,
  onPlaySolo,
}: LobbyProps) {
  const [name, setName] = useState(
    () => localStorage.getItem('royal_rummy_name') || '',
  );
  const [avatar, setAvatar] = useState(
    () => localStorage.getItem('royal_rummy_avatar') || AVATARS[0],
  );
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [showServerModal, setShowServerModal] = useState(false);
  const [serverInput, setServerInput] = useState(() => getServerUrl());

  const persistProfile = () => {
    try {
      if (name.trim()) localStorage.setItem('royal_rummy_name', name.trim());
      localStorage.setItem('royal_rummy_avatar', avatar);
    } catch {
      // ignore
    }
  };

  const handleCreate = () => {
    persistProfile();
    onCreateRoom(name.trim() || 'Player 1', avatar);
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomCode.trim()) return;
    persistProfile();
    onJoinRoom(roomCode.trim().toUpperCase(), name.trim() || 'Player', avatar);
  };

  const activeServer = getServerUrl();

  return (
    <div className="casino-rail flex h-[100dvh] w-full flex-col p-1.5 sm:p-3">
      <div className="casino-felt relative flex flex-1 flex-col justify-between overflow-y-auto rounded-2xl border-2 border-amber-500/35 p-3 sm:p-6 shadow-2xl">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-amber-400/40 bg-amber-400/15">
              <Sparkles className="h-4 w-4 text-amber-300" />
            </div>
            <div>
              <h1 className="text-sm sm:text-lg font-black tracking-wide text-amber-100">
                ROYAL 13-CARD INDIAN RUMMY
              </h1>
              <p className="text-[10px] sm:text-xs text-emerald-200/75">
                2–6 Player Online Multiplayer &amp; AI Practice
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] sm:text-xs font-semibold ${
                connected
                  ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-rose-400/40 bg-rose-500/15 text-rose-200'
              }`}
            >
              {connected ? (
                <Wifi className="h-3 w-3" />
              ) : (
                <WifiOff className="h-3 w-3" />
              )}
              {connected ? 'Server Online' : 'Offline / Connecting'}
            </span>

            <button
              type="button"
              onClick={() => {
                setServerInput(getServerUrl());
                setShowServerModal(true);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/30 px-2.5 py-1 text-[10px] sm:text-xs font-semibold text-amber-200 hover:bg-black/45 cursor-pointer"
            >
              <Server className="h-3 w-3" />
              Server
            </button>
          </div>
        </div>

        {/* Center Main Grid (landscape-optimized 2-column) */}
        <div className="mx-auto my-2 grid w-full max-w-4xl grid-cols-1 gap-3 md:grid-cols-2 items-stretch">
          {/* Left: Profile + Create / Solo */}
          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-white/15 bg-black/30 p-3.5 sm:p-4 backdrop-blur-sm">
            <div className="space-y-2.5">
              <div>
                <label className="block text-[10px] sm:text-xs font-bold uppercase tracking-wider text-emerald-200/80">
                  Your Nickname
                </label>
                <input
                  type="text"
                  maxLength={18}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your name…"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs sm:text-sm text-white placeholder-white/35 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[10px] sm:text-xs font-bold uppercase tracking-wider text-emerald-200/80">
                  Choose Avatar
                </label>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {AVATARS.map((av) => (
                    <button
                      key={av}
                      type="button"
                      onClick={() => setAvatar(av)}
                      className={`flex h-8 w-8 items-center justify-center rounded-lg border text-base transition cursor-pointer ${
                        avatar === av
                          ? 'border-amber-400 bg-amber-400/25 scale-105'
                          : 'border-white/10 bg-black/30 hover:bg-white/10'
                      }`}
                    >
                      {av}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={!connected || busy}
                onClick={handleCreate}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-500 px-3 py-2.5 text-xs sm:text-sm font-extrabold text-amber-950 shadow-lg hover:brightness-105 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
              >
                <PlusCircle className="h-4 w-4" />
                Create Table
              </button>

              <button
                type="button"
                onClick={onPlaySolo}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-600/25 px-3 py-2.5 text-xs sm:text-sm font-bold text-emerald-100 hover:bg-emerald-600/35 cursor-pointer"
              >
                <Bot className="h-4 w-4 text-emerald-300" />
                Solo vs AI Bot
              </button>
            </div>
          </div>

          {/* Right: Join Friend's Room */}
          <form
            onSubmit={handleJoin}
            className="flex flex-col justify-between gap-3 rounded-2xl border border-white/15 bg-black/30 p-3.5 sm:p-4 backdrop-blur-sm"
          >
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-amber-200">
                <Users className="h-4 w-4" />
                <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wide">
                  Join a Friend&apos;s Table
                </h2>
              </div>
              <p className="text-[11px] text-emerald-100/75">
                Enter the 6-character room code shared by the table host (2–6 players).
              </p>

              <input
                type="text"
                maxLength={6}
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                placeholder="ROOM CODE (E.G. K7M9P2)"
                className="mt-1 w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2.5 text-center font-mono text-base sm:text-lg font-black tracking-[0.25em] text-amber-300 placeholder:text-xs placeholder:tracking-normal placeholder:font-sans placeholder:text-white/35 focus:border-amber-400 focus:outline-none uppercase"
              />
            </div>

            {error && (
              <div className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={!connected || busy || roomCode.trim().length < 4}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/25 px-4 py-2.5 text-xs sm:text-sm font-extrabold text-sky-100 hover:bg-sky-500/35 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
            >
              <LogIn className="h-4 w-4" />
              Join Multiplayer Table
            </button>
          </form>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-xs text-emerald-200/65">
          <span>
            106-Card Double Deck • Pure Sequence + 2 Sequences • 80-pt Cap
          </span>
          {isNativeApp() && (
            <span className="inline-flex items-center gap-1 font-mono text-amber-200/80">
              <Globe className="h-3 w-3" />
              {activeServer || 'Same origin'}
            </span>
          )}
        </div>
      </div>

      {/* Server Config Modal for Android APK / custom host */}
      {showServerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-amber-400/35 bg-[#07261b] p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white">
                Multiplayer Server URL
              </h3>
              <button
                type="button"
                onClick={() => setShowServerModal(false)}
                className="rounded p-1 text-white/60 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-2 text-xs text-emerald-100/75">
              For friends on the same Wi-Fi, enter your computer&apos;s LAN URL (e.g.{' '}
              <code className="text-amber-300">http://192.168.0.117:3002</code>). For
              remote friends, paste the Cloudflare HTTPS URL (`https://...trycloudflare.com`).
            </p>
            <input
              type="url"
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
              placeholder="http://192.168.0.117:3002"
              className="mb-3 w-full rounded-xl border border-white/15 bg-black/45 px-3 py-2 text-xs text-white font-mono focus:border-amber-400 focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => reconnectSocketToNewServer('')}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/80 hover:bg-white/10 cursor-pointer"
              >
                Use Default
              </button>
              <button
                type="button"
                onClick={() => reconnectSocketToNewServer(serverInput)}
                className="rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-extrabold text-amber-950 hover:brightness-105 cursor-pointer"
              >
                Save &amp; Reconnect
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
