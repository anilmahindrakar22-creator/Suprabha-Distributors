'use client';

import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { detectInstallPlatform, dismissInstallOffer, isStandalone, readInstallOffer, shouldShowInstallOffer, type InstallPlatform } from '@/lib/install-offer';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function InstallAppCard() {
  const [visible, setVisible] = useState(false);
  const [platform, setPlatform] = useState<InstallPlatform>('other');
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const forced = useRef<boolean | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    forced.current ??= url.searchParams.get('install') === '1';
    if (forced.current && url.searchParams.has('install')) {
      url.searchParams.delete('install');
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
    setVisible(shouldShowInstallOffer({ standalone: isStandalone(window), stored: readInstallOffer(), forced: forced.current }));
    setPlatform(detectInstallPlatform(window.navigator.userAgent, false));
    function beforeInstallPrompt(event: Event) {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
      setPlatform('prompt');
    }
    function installed() {
      dismissInstallOffer();
      setVisible(false);
    }
    window.addEventListener('beforeinstallprompt', beforeInstallPrompt);
    window.addEventListener('appinstalled', installed);
    return () => {
      window.removeEventListener('beforeinstallprompt', beforeInstallPrompt);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  function dismiss() {
    dismissInstallOffer();
    setVisible(false);
  }

  async function install() {
    if (!promptEvent) return;
    setPromptEvent(null);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') dismiss();
    } catch { /* Keep the browser-menu instructions available if the prompt fails. */ }
    setPlatform(detectInstallPlatform(window.navigator.userAgent, false));
  }

  if (!visible) return null;

  return <section aria-label="Install StockFlow" className="shrink-0 border-b border-sf-line-soft bg-sf-info-soft px-4 py-2.5">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-2">
        <Download size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-sf-info" />
        <div>
          <p className="text-sm font-bold text-sf-ink">Add StockFlow to your home screen</p>
          <p className="text-xs text-sf-body">{platform === 'prompt'
            ? 'Opens like an app, full screen, with its own icon.'
            : platform === 'ios'
              ? 'In Safari, tap Share, then Add to Home Screen.'
              : 'Open your browser menu (⋮) and tap Install app or Add to home screen.'}</p>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        {platform === 'prompt' && <button type="button" disabled={!promptEvent} onClick={install} className="min-h-11 rounded-xl bg-sf-ink px-4 text-sm font-bold text-white">Install</button>}
        <button type="button" onClick={dismiss} className="min-h-11 px-3 text-sm font-semibold text-sf-muted">Not now</button>
      </div>
    </div>
  </section>;
}
