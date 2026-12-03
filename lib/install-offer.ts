export const INSTALL_OFFER_KEY = 'stockflow-install-offer';

export type InstallPlatform = 'prompt' | 'ios' | 'other';

export function detectInstallPlatform(ua: string, hasPrompt: boolean): InstallPlatform {
  if (hasPrompt) return 'prompt';
  if (/iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && ua.includes('Mobile'))) return 'ios';
  return 'other';
}

export function isStandalone(win: Window): boolean {
  return win.matchMedia?.('(display-mode: standalone)').matches === true
    || (win.navigator as { standalone?: boolean }).standalone === true;
}

export function readInstallOffer(): string | null {
  try { return localStorage.getItem(INSTALL_OFFER_KEY); } catch { return null; }
}

export function markInstallOfferPending(): void {
  try { localStorage.setItem(INSTALL_OFFER_KEY, 'pending'); } catch { /* Storage may be unavailable. */ }
}

export function dismissInstallOffer(): void {
  try { localStorage.setItem(INSTALL_OFFER_KEY, 'dismissed'); } catch { /* Storage may be unavailable. */ }
}

export function shouldShowInstallOffer({ standalone, stored, forced }: { standalone: boolean; stored: string | null; forced: boolean }): boolean {
  return !standalone && (forced || stored === 'pending');
}
