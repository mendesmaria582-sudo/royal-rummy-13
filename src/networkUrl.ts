import { useEffect, useState } from 'react';
import { getServerUrl, isNativeApp } from './socket.ts';

export function useNetworkUrls() {
  const [lanIp, setLanIp] = useState<string | null>(null);
  const [port, setPort] = useState<number>(3002);
  const [publicUrl, setPublicUrl] = useState<string | null>(null);

  const native = isNativeApp();
  const isLocalHost =
    !native &&
    (window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1');
  const isLanHost = /^\d+\.\d+\.\d+\.\d+$/.test(window.location.hostname);

  useEffect(() => {
    if (!native && !isLocalHost && !isLanHost) return undefined;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const loadNetwork = async () => {
      try {
        const base = getServerUrl();
        const res = await fetch(`${base}/api/network`);
        if (res.ok) {
          const data = (await res.json()) as {
            lanIp?: string;
            port?: number;
            publicUrl?: string;
          };
          if (!active) return;
          if (data?.lanIp) setLanIp(data.lanIp);
          if (data?.port) setPort(data.port);
          if (data?.publicUrl) {
            setPublicUrl(data.publicUrl);
            return;
          }
        }
      } catch {
        // ignore transient network errors
      }
      if (active) {
        timer = setTimeout(loadNetwork, 2500);
      }
    };

    loadNetwork();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [native, isLocalHost, isLanHost]);

  let shareOrigin = window.location.origin;
  if (native) {
    shareOrigin =
      publicUrl || getServerUrl() || (lanIp ? `http://${lanIp}:${port}` : '');
  } else if ((isLocalHost || isLanHost) && publicUrl) {
    shareOrigin = publicUrl;
  } else if (isLocalHost && lanIp) {
    const winPort = window.location.port ? `:${window.location.port}` : '';
    shareOrigin = `${window.location.protocol}//${lanIp}${winPort}`;
  }

  return {
    lanIp,
    port,
    publicUrl,
    shareOrigin,
    isDesktopLocal: isLocalHost,
  };
}

export async function safeCopyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback for HTTP LAN origins
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
  return true;
}
