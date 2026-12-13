import { sites } from '@openai/sites-vite-plugin';
import tailwindcss from '@tailwindcss/postcss';
import vinext from 'vinext';
import { defineConfig } from 'vite';
import hostingConfig from './.openai/hosting.json';
import { buildVersion } from './scripts/stamp-version.mjs';

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  '00000000-0000-4000-8000-000000000000';

const { d1, r2 } = hostingConfig;

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === 'seatbelt';

const localBindingConfig = {
  main: 'vinext/server/fetch-handler',
  compatibility_flags: ['nodejs_compat'],
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: 'site-creator-d1',
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: 'site-creator-r2',
        },
      ]
    : [],
};

export default defineConfig(async ({ mode }) => {
  const productionStaffBuild = mode === 'staff-production';
  const staffBuild = mode === 'staff' || productionStaffBuild;
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= 'false';
  process.env.WRANGLER_LOG_PATH ??= '.wrangler/logs';
  process.env.MINIFLARE_REGISTRY_PATH ??= '.wrangler/registry';

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import('@cloudflare/vite-plugin');

  return {
    define: { __STOCKFLOW_VERSION__: JSON.stringify(buildVersion()) },
    css: { postcss: { plugins: [tailwindcss()] } },
    server: isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : undefined,
    plugins: [
      vinext(),
      ...(staffBuild ? [] : [sites()]),
      cloudflare({
        viteEnvironment: { name: 'rsc', childEnvironments: ['ssr'] },
        config: staffBuild ? {
          main: 'vinext/server/fetch-handler',
          // Separate artifact targets; never reuse acceptance bindings in production.
          name: productionStaffBuild ? 'suprabha-staff' : 'suprabha-staff-acceptance',
          compatibility_date: '2026-05-15',
          compatibility_flags: ['nodejs_compat'],
          workers_dev: true,
          preview_urls: false,
          // Run each staff Worker next to its database: production in Tokyo, acceptance in Mumbai.
          placement: { mode: 'targeted', region: productionStaffBuild ? 'aws:ap-northeast-1' : 'aws:ap-south-1' },
          vars: {
            STOCKFLOW_AUTH_MODE: 'supabase',
            STOCKFLOW_FUNCTION_REGION: productionStaffBuild ? 'ap-northeast-1' : 'ap-south-1',
            // Production owner completed SMTP recovery on 4 Oct 2026.
            // Keep the separate acceptance environment gated independently.
            STOCKFLOW_AUTH_EMAIL_RESET_ENABLED: productionStaffBuild ? 'true' : 'false',
            STOCKFLOW_AUTH_EXPECTED_PROJECT: productionStaffBuild ? 'aormuidjbdqruglmyseh' : 'ayrvhemxzizpkfcycvip',
          },
        } : localBindingConfig,
      }),
    ],
  };
});
