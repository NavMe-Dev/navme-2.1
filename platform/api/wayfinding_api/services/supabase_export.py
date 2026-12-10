"""Create a local JSON snapshot of the Supabase application schema."""

import base64
from datetime import date, datetime, time
from decimal import Decimal
import json
import math
from pathlib import Path
import tempfile
from uuid import UUID

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool


_APP_SCHEMA = "public"


def _validated_database_url(raw_url: str):
    url = make_url(str(raw_url or "").strip())
    if url.get_backend_name() != "postgresql":
        raise ValueError("Export requires a PostgreSQL connection URI.")
    host = (url.host or "").lower()
    if not (host.endswith(".supabase.co") or host.endswith(".pooler.supabase.com")):
        raise ValueError("Export URI must point to a Supabase PostgreSQL host.")
    sslmode = str(url.query.get("sslmode") or "").lower()
    if sslmode not in {"require", "verify-ca", "verify-full"}:
        raise ValueError("Supabase export connection must require TLS (sslmode=require).")
    if url.drivername in {"postgres", "postgresql"}:
        url = url.set(drivername="postgresql+psycopg")
    return url


def _json_value(value):
    if isinstance(value, Decimal):
        return {"$type": "decimal", "value": str(value)}
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (datetime, date, time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"$type": "binary", "base64": base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, dict):
        return {str(key): _json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_value(item) for item in value]
    if isinstance(value, float) and not math.isfinite(value):
        return {"$type": "float", "value": str(value)}
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    return str(value)


def _rows(connection, statement: str):
    return [dict(row) for row in connection.execute(text(statement)).mappings()]


def _schema_snapshot(connection):
    tables = _rows(connection, """
        SELECT c.relname AS name,
               c.relkind = 'p' AS is_partitioned,
               c.relispartition AS is_partition,
               c.relrowsecurity AS row_level_security,
               c.relforcerowsecurity AS force_row_level_security
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
        ORDER BY c.relname
    """)
    columns = _rows(connection, """
        SELECT table_name, column_name, ordinal_position, data_type, udt_name,
               is_nullable, column_default, is_identity, identity_generation,
               is_generated, generation_expression
        FROM information_schema.columns
        WHERE table_schema = 'public'
        ORDER BY table_name, ordinal_position
    """)
    constraints = _rows(connection, """
        SELECT c.relname AS table_name,
               con.conname AS name,
               CASE con.contype
                   WHEN 'p' THEN 'primary_key'
                   WHEN 'f' THEN 'foreign_key'
                   WHEN 'u' THEN 'unique'
                   WHEN 'c' THEN 'check'
                   WHEN 'x' THEN 'exclusion'
                   ELSE con.contype::text
               END AS type,
               pg_get_constraintdef(con.oid, true) AS definition,
               con.convalidated AS validated
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
        ORDER BY c.relname, con.conname
    """)
    indexes = _rows(connection, """
        SELECT tablename AS table_name, indexname AS name, indexdef AS definition
        FROM pg_indexes
        WHERE schemaname = 'public'
        ORDER BY tablename, indexname
    """)
    policies = _rows(connection, """
        SELECT tablename AS table_name, policyname AS name, permissive,
               roles, cmd AS command, qual AS using_expression,
               with_check AS check_expression
        FROM pg_policies
        WHERE schemaname = 'public'
        ORDER BY tablename, policyname
    """)
    grants = _rows(connection, """
        SELECT table_name, grantee, privilege_type, is_grantable
        FROM information_schema.role_table_grants
        WHERE table_schema = 'public'
        ORDER BY table_name, grantee, privilege_type
    """)
    functions = _rows(connection, """
        SELECT p.proname AS name,
               pg_get_function_identity_arguments(p.oid) AS arguments,
               pg_get_function_result(p.oid) AS returns,
               l.lanname AS language,
               p.prokind AS kind,
               pg_get_functiondef(p.oid) AS definition
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        JOIN pg_language l ON l.oid = p.prolang
        WHERE n.nspname = 'public'
          AND p.prokind IN ('f', 'p')
        ORDER BY p.proname, pg_get_function_identity_arguments(p.oid)
    """)
    triggers = _rows(connection, """
        SELECT c.relname AS table_name, t.tgname AS name,
               pg_get_triggerdef(t.oid, true) AS definition,
               t.tgenabled <> 'D' AS enabled
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND NOT t.tgisinternal
        ORDER BY c.relname, t.tgname
    """)
    views = _rows(connection, """
        SELECT viewname AS name, definition
        FROM pg_views
        WHERE schemaname = 'public'
        ORDER BY viewname
    """)
    materialized_views = _rows(connection, """
        SELECT matviewname AS name, definition, ispopulated
        FROM pg_matviews
        WHERE schemaname = 'public'
        ORDER BY matviewname
    """)
    sequences = _rows(connection, """
        SELECT sequence_name AS name, data_type, start_value, minimum_value,
               maximum_value, increment, cycle_option
        FROM information_schema.sequences
        WHERE sequence_schema = 'public'
        ORDER BY sequence_name
    """)
    types = _rows(connection, """
        SELECT t.typname AS name,
               CASE t.typtype WHEN 'e' THEN 'enum' WHEN 'd' THEN 'domain'
                    WHEN 'r' THEN 'range' ELSE t.typtype::text END AS type,
               format_type(t.oid, NULL) AS definition,
               CASE WHEN t.typtype = 'e' THEN (
                   SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder)
                   FROM pg_enum e WHERE e.enumtypid = t.oid
               ) ELSE NULL END AS enum_values
        FROM pg_type t
        JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public'
          AND t.typtype IN ('e', 'd', 'r')
        ORDER BY t.typname
    """)
    extensions = _rows(connection, """
        SELECT e.extname AS name, e.extversion AS version, n.nspname AS schema
        FROM pg_extension e
        JOIN pg_namespace n ON n.oid = e.extnamespace
        ORDER BY e.extname
    """)

    columns_by_table = {}
    for column in columns:
        columns_by_table.setdefault(column["table_name"], []).append(column)
    for table in tables:
        table_name = table["name"]
        table["columns"] = columns_by_table.get(table_name, [])
        table["constraints"] = [c for c in constraints if c["table_name"] == table_name]
        table["indexes"] = [i for i in indexes if i["table_name"] == table_name]
        table["policies"] = [p for p in policies if p["table_name"] == table_name]
        table["grants"] = [g for g in grants if g["table_name"] == table_name]

    return {
        "application_schema": _APP_SCHEMA,
        "tables": tables,
        "views": views,
        "materialized_views": materialized_views,
        "sequences": sequences,
        "types": types,
        "functions": functions,
        "triggers": triggers,
        "extensions": extensions,
    }


def _project_ref(url) -> str | None:
    host = (url.host or "").lower()
    if host.startswith("db.") and host.endswith(".supabase.co"):
        return host[3:-len(".supabase.co")]
    username = url.username or ""
    if username.startswith("postgres."):
        return username.partition(".")[2]
    return None


def create_export_file(database_url: str, include_data: bool) -> tuple[Path, str]:
    url = _validated_database_url(database_url)
    engine = create_engine(
        url,
        poolclass=NullPool,
        hide_parameters=True,
        connect_args={"connect_timeout": 10},
    )
    filename = f"navme-supabase-{'full' if include_data else 'structure'}-{datetime.now().astimezone():%Y%m%d-%H%M%S}.json"
    temp = tempfile.NamedTemporaryFile(prefix="navme-supabase-export-", suffix=".json", delete=False)
    path = Path(temp.name)
    temp.close()
    try:
        with engine.connect().execution_options(isolation_level="REPEATABLE READ") as connection:
            with connection.begin():
                connection.exec_driver_sql("SET TRANSACTION READ ONLY")
                metadata = {
                    "format": "navme-supabase-json",
                    "format_version": 1,
                    "generated_at": datetime.now().astimezone().isoformat(),
                    "source": {
                        "project_ref": _project_ref(url),
                        "database": connection.execute(text("SELECT current_database()")).scalar_one(),
                        "postgres_version": connection.execute(text("SHOW server_version")).scalar_one(),
                    },
                    "schema": _schema_snapshot(connection),
                }
                with path.open("w", encoding="utf-8") as output:
                    output.write('{"format":')
                    json.dump(metadata["format"], output)
                    for key in ("format_version", "generated_at", "source", "schema"):
                        output.write("," + json.dumps(key) + ":")
                        json.dump(_json_value(metadata[key]), output, ensure_ascii=False, allow_nan=False)
                    output.write(',"data":')
                    if not include_data:
                        output.write("null")
                    else:
                        output.write('{"public":{')
                        data_tables = [table for table in metadata["schema"]["tables"] if not table["is_partition"]]
                        preparer = connection.dialect.identifier_preparer
                        for index, table in enumerate(data_tables):
                            if index:
                                output.write(",")
                            output.write(json.dumps(table["name"]) + ":[")
                            qualified = (
                                f"{preparer.quote(_APP_SCHEMA)}."
                                f"{preparer.quote(table['name'])}"
                            )
                            rows = connection.execution_options(stream_results=True).execute(
                                text(f"SELECT * FROM {qualified}")
                            ).mappings()
                            first = True
                            for row in rows:
                                if not first:
                                    output.write(",")
                                json.dump(
                                    _json_value(dict(row)),
                                    output,
                                    ensure_ascii=False,
                                    allow_nan=False,
                                )
                                first = False
                            output.write("]")
                        output.write('},"sequence_values":')
                        sequence_values = _rows(connection, """
                            SELECT schemaname AS schema, sequencename AS name, last_value
                            FROM pg_sequences
                            WHERE schemaname = 'public'
                            ORDER BY sequencename
                        """)
                        json.dump(_json_value(sequence_values), output, ensure_ascii=False, allow_nan=False)
                        output.write("}")
                    output.write("}")
        return path, filename
    except Exception:
        path.unlink(missing_ok=True)
        raise
    finally:
        engine.dispose()
