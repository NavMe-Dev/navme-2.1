import {loadEnv} from 'vite';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {parseEnv} from 'node:util';

// Development often has only the database credentials in .env. Reuse the
// published browser storage settings only for the matching NavMe database.
// Both Vite and the local mesh-save middleware read these two variables.
export function resolveDashboardStorage(local, published) {
  const url = local.VITE_STORAGE_SUPABASE_URL?.trim();
  const key = local.VITE_STORAGE_SUPABASE_ANON_KEY?.trim();
  if (url && key) return {};
  if (url || key) throw Error('Set both VITE_STORAGE_SUPABASE_URL and VITE_STORAGE_SUPABASE_ANON_KEY together.');
  const origin = value => value?.trim().replace(/\/+$/, '');
  const database = origin(local.VITE_SUPABASE_URL);
  if (!database || database !== origin(published.VITE_SUPABASE_URL)) return {};
  const storage = origin(published.VITE_STORAGE_SUPABASE_URL);
  const clientKey = published.VITE_STORAGE_SUPABASE_ANON_KEY?.trim();
  if (!storage || !clientKey) throw Error('Missing project-media storage settings for the dashboard.');
  return {VITE_STORAGE_SUPABASE_URL:storage, VITE_STORAGE_SUPABASE_ANON_KEY:clientKey};
}

export function configureDashboardStorage(root, mode) {
  const local = loadEnv(mode,root,'VITE_');
  // loadEnv('production') also applies process overrides. A developer's
  // database override must never make a different tenant match production.
  const published = parseEnv(readFileSync(join(root,'.env.production'),'utf8'));
  Object.assign(process.env,resolveDashboardStorage(local,published));
}
