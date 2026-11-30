import { afterEach, describe, expect, it, vi } from 'vitest';
import { prefersShareSheet } from '../../lib/share-sheet';

afterEach(() => vi.unstubAllGlobals());

describe('prefersShareSheet', () => {
  it('prefers sharing for a coarse pointer with share support', () => {
    const matchMedia = vi.fn(() => ({ matches: true }));
    vi.stubGlobal('window', { matchMedia });
    vi.stubGlobal('navigator', { share: vi.fn() });
    expect(prefersShareSheet()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith('(pointer: coarse)');
  });

  it('does not prefer sharing for a fine pointer', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('navigator', { share: vi.fn() });
    expect(prefersShareSheet()).toBe(false);
  });

  it('does not prefer sharing for a coarse pointer without share support', () => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
    vi.stubGlobal('navigator', {});
    expect(prefersShareSheet()).toBe(false);
  });
});
