import json

from fastapi.testclient import TestClient

from wayfinding_api import main
from wayfinding_api.config import Settings


def _client(monkeypatch, *, enabled, client=("127.0.0.1", 54321)):
    settings = Settings(
        _env_file=None,
        cors_origins="http://localhost:3001",
        local_supabase_export_enabled=enabled,
        supabase_export_database_url="postgresql://postgres:secret@db.example.supabase.co/postgres?sslmode=require",
    )
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    return TestClient(
        main.create_app(),
        base_url="http://localhost:3001",
        client=client,
    )


def test_local_export_is_disabled_by_default(monkeypatch):
    with _client(monkeypatch, enabled=False) as client:
        response = client.post(
            "/api/local/supabase-export",
            headers={"Origin": "http://localhost:3001", "X-Navme-Local-Export": "1"},
            json={"include_data": False},
        )
    assert response.status_code == 404


def test_local_export_rejects_non_local_origin(monkeypatch):
    with _client(monkeypatch, enabled=True) as client:
        response = client.post(
            "/api/local/supabase-export",
            headers={"Origin": "https://untrusted.example", "X-Navme-Local-Export": "1"},
            json={"include_data": True},
        )
    assert response.status_code == 403


def test_local_export_downloads_json_only_from_local_access(monkeypatch, tmp_path):
    export_path = tmp_path / "snapshot.json"
    export_path.write_text('{"format":"navme-supabase-json"}', encoding="utf-8")
    calls = []

    def create_export_file(database_url, include_data):
        calls.append((database_url, include_data))
        return export_path, "snapshot.json"

    monkeypatch.setattr(main, "create_export_file", create_export_file)
    with _client(monkeypatch, enabled=True) as client:
        response = client.post(
            "/api/local/supabase-export",
            headers={"Origin": "http://localhost:3001", "X-Navme-Local-Export": "1"},
            json={"include_data": True},
        )

    assert response.status_code == 200
    assert json.loads(response.content) == {"format": "navme-supabase-json"}
    assert response.headers["content-disposition"].endswith('filename="snapshot.json"')
    assert calls == [(
        "postgresql://postgres:secret@db.example.supabase.co/postgres?sslmode=require",
        True,
    )]
    assert not export_path.exists()
