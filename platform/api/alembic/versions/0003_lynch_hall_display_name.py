"""Update the published visitor label for Lynch Hall."""
from alembic import op
from sqlalchemy import text

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def _rename(previous, updated):
    op.get_bind().execute(text("""
        UPDATE public.pois p
        SET display_name = :updated
        FROM public.buildings b
        WHERE b.id = p.building_id AND b.slug = 'uncc-main-campus'
          AND p.published AND lower(btrim(p.name)) = 'lynch hall'
          AND p.display_name = :previous
    """), {"previous": previous, "updated": updated})


def upgrade():
    _rename("Lynch Hall Residence", "Hostel - Lynch Hall")


def downgrade():
    _rename("Hostel - Lynch Hall", "Lynch Hall Residence")
