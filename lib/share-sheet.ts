// The desktop share sheet can hang, so desktops download or copy instead.
export function prefersShareSheet(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches && typeof navigator.share === 'function';
}
