import { hasSuperadminSession } from './config/superadmin.js';
import { getAuthSession, isProjectAdminSession } from './config/auth-session.js';
import { fetchActiveScanMesh, updateMediaRow } from './services/supabase.js';

export async function saveRouteScans(slug, key, choices, profile) {
  const project = sessionStorage.getItem('navme-scan-project') || getAuthSession()?.poiType;
  if (!project || sessionStorage.getItem('navme-scan-editor') !== slug ||
      (!hasSuperadminSession() && !(isProjectAdminSession() && getAuthSession()?.poiType === project))) {
    throw Error('Open Scanpoints from the project in Spatial Studio to save changes.');
  }
  const identity = key.startsWith('navme-route-scans:v2:') ? JSON.parse(key.slice('navme-route-scans:v2:'.length)).slice(0,5) : null;
  const alias = identity && identity[3] != null && identity[4] != null
    ? 'navme-route-scans:latest:' + JSON.stringify(identity) : null;
  for (let attempt=0; attempt<3; attempt++) {
    const row = await fetchActiveScanMesh(project,profile);
    if (!row) throw Error('No active uploaded mesh for this routing profile.');
    const copies = {...row.metadata?.route_scan_copies,[key]:choices};
    if (alias) copies[alias] = key;
    const revision = crypto.randomUUID();
    const metadata = {...row.metadata,route_scan_copies:copies,route_scan_revision:revision};
    const updated = await updateMediaRow(row.id,{metadata},row.media_url,row.metadata?.route_scan_revision ?? null);
    if (updated?.[0]?.metadata?.route_scan_revision === revision) return;
  }
  throw Error('The shared mesh changed while saving or the project denied the update. Retry Save and preview.');
}
