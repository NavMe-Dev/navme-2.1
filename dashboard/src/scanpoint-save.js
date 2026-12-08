import { hasSuperadminSession } from './config/superadmin.js';
import { getAuthSession, isProjectAdminSession } from './config/auth-session.js';
import { fetchAllMedia, updateMediaRow } from './services/supabase.js';
import { navmeshProfile, isNavmeshMediaRow } from './ar/media.js';

export async function saveRouteScans(slug, key, choices, profile) {
  const project = sessionStorage.getItem('navme-scan-project') || getAuthSession()?.poiType;
  if (!project || sessionStorage.getItem('navme-scan-editor') !== slug ||
      (!hasSuperadminSession() && !(isProjectAdminSession() && getAuthSession()?.poiType === project))) {
    throw Error('Open Scanpoints from the project in Spatial Studio to save changes.');
  }
  const rows = await fetchAllMedia({poiType:project});
  const row = rows.find(r => isNavmeshMediaRow(r) && r.is_active !== false && navmeshProfile(r) === profile);
  if (!row) throw Error('No active uploaded mesh for this routing profile.');
  const metadata = {...row.metadata, route_scan_copies:{...row.metadata?.route_scan_copies,[key]:choices}};
  const updated = await updateMediaRow(row.id,{metadata});
  if (!updated?.length) throw Error('The route could not be saved. Check project access.');
}
