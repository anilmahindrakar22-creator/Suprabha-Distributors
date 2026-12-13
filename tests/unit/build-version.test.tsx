import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BuildVersion } from '../../components/build-version';

describe('BuildVersion', () => {
  it('shows the yearless short version and full version at their respective breakpoints', () => {
    const html = renderToStaticMarkup(<BuildVersion version="2026.12.14+abc1234" />);
    expect(html).toContain('title="StockFlow v2026.12.14+abc1234"');
    expect(html).toContain('<span class="sm:hidden">v12.14+abc1234</span>');
    expect(html).toContain('<span class="hidden sm:inline">v2026.12.14+abc1234</span>');
  });

  it('shows versions without a leading year and dot unchanged', () => {
    expect(renderToStaticMarkup(<BuildVersion version="release+abc1234" />)).toContain('<span class="sm:hidden">vrelease+abc1234</span>');
  });

  it('renders nothing for an empty version', () => {
    expect(renderToStaticMarkup(<BuildVersion version="" />)).toBe('');
  });
});
