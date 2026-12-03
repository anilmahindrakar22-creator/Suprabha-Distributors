import { describe, expect, it } from 'vitest';
import { detectInstallPlatform, shouldShowInstallOffer } from '@/lib/install-offer';

describe('detectInstallPlatform', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', false, 'ios'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Mobile/15E148 Safari/604.1', false, 'ios'],
    ['Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36', false, 'other'],
    ['Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36', true, 'prompt'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0', false, 'other'],
    ['iPhone', true, 'prompt'],
    ['iPad', false, 'ios'],
    ['iPod', false, 'ios'],
    ['Macintosh', false, 'other'],
  ] as const)('%s, prompt=%s → %s', (ua, hasPrompt, expected) => {
    expect(detectInstallPlatform(ua, hasPrompt)).toBe(expected);
  });
});

describe('shouldShowInstallOffer', () => {
  for (const standalone of [false, true]) {
    for (const stored of [null, 'pending', 'dismissed', 'unknown']) {
      for (const forced of [false, true]) {
        it(`standalone=${standalone}, stored=${stored}, forced=${forced}`, () => {
          const expected = standalone ? false : forced ? true : stored === 'pending';
          expect(shouldShowInstallOffer({ standalone, stored, forced })).toBe(expected);
        });
      }
    }
  }
});
