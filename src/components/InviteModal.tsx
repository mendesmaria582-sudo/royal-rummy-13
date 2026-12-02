import { Check, Copy, QrCode, Share2, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useState } from 'react';
import { safeCopyText, useNetworkUrls } from '../networkUrl.ts';

interface InviteModalProps {
  roomCode: string;
  onClose: () => void;
}

export function InviteModal({ roomCode, onClose }: InviteModalProps) {
  const { lanIp, port, publicUrl, shareOrigin } = useNetworkUrls();
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const inviteUrl = shareOrigin ? `${shareOrigin}/?room=${roomCode}` : '';

  const handleCopyCode = async () => {
    await safeCopyText(roomCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyLink = async () => {
    if (!inviteUrl) return;
    await safeCopyText(inviteUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleNativeShare = async () => {
    if (!inviteUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Join my Royal Rummy 13 table!',
          text: `Join Room ${roomCode} in Royal 13-Card Rummy:`,
          url: inviteUrl,
        });
        return;
      } catch {
        // user cancelled or unavailable
      }
    }
    await handleCopyLink();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-amber-400/35 bg-[#07261b] p-4 shadow-2xl">
        <div className="mb-3 flex items-center justify-between border-b border-white/10 pb-2">
          <div className="flex items-center gap-2">
            <QrCode className="h-4 w-4 text-amber-300" />
            <h2 className="text-sm font-extrabold text-white">
              Invite Friends to Table
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-white/60 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-4">
          {inviteUrl && (
            <div className="rounded-xl bg-white p-2.5 shadow-inner shrink-0">
              <QRCodeSVG value={inviteUrl} size={126} />
            </div>
          )}

          <div className="flex-1 space-y-2.5 w-full">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-emerald-200/70">
                Room Code (for Web or Android APK)
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="rounded-lg border border-amber-400/40 bg-black/40 px-3 py-1.5 font-mono text-lg font-black tracking-widest text-amber-300">
                  {roomCode}
                </span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
                >
                  {copiedCode ? (
                    <Check className="h-3.5 w-3.5 text-emerald-300" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedCode ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {inviteUrl && (
              <div className="space-y-1.5">
                <div className="text-[10px] uppercase tracking-wider text-emerald-200/70">
                  {publicUrl ? 'Public HTTPS Link' : 'Wi-Fi / LAN Link'}
                </div>
                <div className="truncate rounded-lg border border-white/10 bg-black/35 px-2.5 py-1.5 text-[11px] text-emerald-100/90 font-mono">
                  {inviteUrl}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
                  >
                    {copiedLink ? (
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedLink ? 'Copied Link' : 'Copy Link'}
                  </button>
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-gradient-to-r from-amber-400 to-yellow-500 px-2.5 py-1.5 text-xs font-extrabold text-amber-950 hover:brightness-105 cursor-pointer"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Share
                  </button>
                </div>
              </div>
            )}

            {lanIp && (
              <p className="text-[10px] text-emerald-200/65">
                Android APK Server URL:{' '}
                <span className="font-mono text-amber-200">
                  {publicUrl || `http://${lanIp}:${port}`}
                </span>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
