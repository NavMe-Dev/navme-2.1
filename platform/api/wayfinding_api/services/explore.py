"""Optional, cached, read-only metadata for the existing venue Explore panel."""
import threading
import time
from urllib.error import HTTPError
from . import navme, navme_sync, studio_live

_cache = {}
_locks = {}
_guard = threading.Lock()
TTL = 300


def _fetch_rows_compatible(cfg, table, filters, primary_select, fallback_select):
    """Read optional translated columns when present, with legacy-schema fallback.

    Older NavMe Dashboard projects have only the canonical English columns. A
    missing optional column is a schema mismatch (HTTP 400), not an unavailable
    Explore service; retrying the compact projection keeps public Wayfinding
    usable across both schema generations.
    """
    try:
        return navme_sync.fetch_rows(cfg, table, {**filters, "select": primary_select})
    except HTTPError as exc:
        if exc.code != 400:
            raise
        try:
            exc.close()
        except Exception:
            pass
        return navme_sync.fetch_rows(cfg, table, {**filters, "select": fallback_select})


def metadata(cfg, building):
    ptype = navme.poi_type(building)
    key = (cfg.supabase_url, building.slug, ptype, building.matterport_model_id)
    with _guard:
        lock = _locks.setdefault(key, threading.Lock())
    with lock:
        cached = _cache.get(key)
        if cached and cached[0] > time.monotonic():
            return cached[1]
        # Match legacy slug fallbacks case-insensitively (for example gcu -> GCU),
        # consistent with the established public Dashboard endpoints.
        operator = 'eq.' if studio_live.enabled(cfg, building) else 'ilike.'
        filters = {'poi_type': operator + navme.pg_value(ptype)}
        rows = _fetch_rows_compatible(cfg, 'navme_pois',
            {**filters, 'is_active': 'is.true'},
            'id,poi_name,poi_names,floor_id', 'id,poi_name,floor_id')
        floors = _fetch_rows_compatible(cfg, 'navme_floors', filters,
            'id,name,floor_names', 'id,name')
        facilities = navme_sync.fetch_rows(cfg, 'navme_facilities', {
            **filters, 'is_active': 'is.true',
            'select': 'id,facility_name,facility_category,facility_group,floor_name,icon_key'})
        by_floor = {str(f['id']): f for f in floors}
        pois = []
        for row in rows:
            floor = by_floor.get(str(row.get('floor_id')), {})
            pois.append({'id': str(row['id']), 'name': row.get('poi_name'), 'names': row.get('poi_names'),
                         'floor_name': floor.get('name'), 'floor_names': floor.get('floor_names')})
        data = {'building_slug': building.slug, 'source': 'dashboard', 'pois': pois,
                'facilities': facilities}
        ttl = 5 if studio_live.enabled(cfg, building) else TTL
        _cache[key] = (time.monotonic() + ttl, data)
        return data
