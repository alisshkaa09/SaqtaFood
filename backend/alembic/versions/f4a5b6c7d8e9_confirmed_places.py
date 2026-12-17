"""Points on the map and the check of a bakery's address."""
from alembic import op
import sqlalchemy as sa


revision = "f4a5b6c7d8e9"
down_revision = "e3f4a5b6c7d8"
branch_labels = depends_on = None


def upgrade():
    op.add_column('bakery_locations', sa.Column('lat', sa.Float(), nullable=True))
    op.add_column('bakery_locations', sa.Column('lng', sa.Float(), nullable=True))
    op.add_column('bakery_locations', sa.Column('confirmed_at', sa.DateTime(timezone=True), nullable=True))
    op.create_table('location_checks',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('bakery_id', sa.Integer(), nullable=False),
    sa.Column('location_id', sa.Integer(), nullable=False),
    sa.Column('address', sa.String(length=250), nullable=False),
    sa.Column('city', sa.String(length=100), nullable=False),
    sa.Column('lat', sa.Float(), nullable=False),
    sa.Column('lng', sa.Float(), nullable=False),
    sa.Column('distance_m', sa.Integer(), nullable=False),
    sa.Column('accuracy_m', sa.Integer(), nullable=False),
    sa.Column('photo', sa.LargeBinary(), nullable=True),
    sa.Column('status', sa.String(length=10), nullable=False),
    sa.Column('note', sa.String(length=500), nullable=False),
    sa.Column('decided_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("status IN ('pending','approved','rejected')", name='location_check_status_valid'),
    sa.ForeignKeyConstraint(['bakery_id'], ['bakeries.id'], ),
    sa.ForeignKeyConstraint(['location_id'], ['bakery_locations.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    for column in ('bakery_id', 'location_id', 'status'):
        op.create_index(op.f(f'ix_location_checks_{column}'), 'location_checks', [column], unique=False)


def downgrade():
    op.drop_table('location_checks')
    for column in ('confirmed_at', 'lng', 'lat'):
        op.drop_column('bakery_locations', column)
