"""Presentation labels for published destinations."""
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade():
    op.execute(r"""
ALTER TABLE public.pois ADD COLUMN IF NOT EXISTS display_name text;

UPDATE public.pois p
SET display_name = CASE WHEN p.name LIKE '% Meeting Room' THEN 'Meeting Room ' || replace(split_part(p.name, ' Meeting', 1), ' ', '')
    WHEN p.name LIKE '% Storage' THEN 'Storage Room ' || split_part(p.name, ' ', 1)
    ELSE CASE p.name
    WHEN 'ATM''s' THEN 'ATM'
    WHEN 'Mebane  Building' THEN 'Mebane Hall'
    WHEN 'Friday building' THEN 'Friday Building'
    WHEN 'UREC Building' THEN 'University Recreation Center'
    WHEN 'WoodWard Building' THEN 'Woodward Hall'
    WHEN 'Union Deck' THEN 'Union Parking Deck'
    WHEN 'Lynch Hall' THEN 'Lynch Hall Residence'
    WHEN '101A-101E-CHHS Advising Center' THEN 'CHHS Advising Center · Rooms 101A-101E'
    WHEN '101 CHHS' THEN 'CHHS · Room 101'
    WHEN '161 CHHS' THEN 'CHHS · Room 161'
    WHEN '222B WW' THEN 'Woodward Hall · Room 222B'
    WHEN '323B - WW' THEN 'Woodward Hall · Room 323B'
    WHEN '260 Student Union' THEN 'Student Union · Room 260'
    WHEN '174 Janitor' THEN 'Custodial Room 174'
    WHEN '120 C Electrical' THEN 'Electrical Room 120C'
    WHEN '122 Electrical' THEN 'Electrical Room 122'
    WHEN 'Barnes&Noble Charlotte' THEN 'Barnes & Noble Charlotte · Room 112'
    WHEN 'Market' THEN 'Market · Room 140B'
    WHEN 'Niner Tech' THEN 'Niner Tech · Room 124'
    WHEN 'Half Moon-Empanadas' THEN 'Half Moon Empanadas'
    WHEN 'Center For Student Involvement' THEN 'Center for Student Involvement · Room 210'
    WHEN 'Leadership & Community Engagement' THEN 'Leadership & Community Engagement · Room 252'
    WHEN 'Union Administration Reservations & Event Services' THEN 'Reservations & Event Services · Room 251'
    ELSE regexp_replace(regexp_replace(p.name, '^([0-9]+) ([AB]) ', '\1\2 '),
                        '^([0-9]+[AB]?) (.+)$', '\2 · Room \1')
END END
FROM public.buildings b
WHERE p.building_id = b.id AND b.slug = 'uncc-main-campus'
  AND p.display_name IS NULL AND p.published;
""")


def downgrade():
    op.drop_column("pois", "display_name")
