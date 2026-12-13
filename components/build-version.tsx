export function BuildVersion({ version = typeof __STOCKFLOW_VERSION__ === 'string' ? __STOCKFLOW_VERSION__ : '' }: { version?: string }) {
  if (!version) return null;
  const shortVersion = version.replace(/^\d{4}\./, '');
  return (
    <p title={'StockFlow v' + version} className="whitespace-nowrap text-[10px] leading-tight text-sf-subtle">
      <span className="sm:hidden">v{shortVersion}</span>
      <span className="hidden sm:inline">v{version}</span>
    </p>
  );
}
