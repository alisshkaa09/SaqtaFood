"""People's corrections of the bake plan and the baker's ticks."""
from alembic import op
import sqlalchemy as sa


revision = "e3f4a5b6c7d8"
down_revision = "d2e3f4a5b6c7"
branch_labels = depends_on = None


def upgrade():
    op.create_table('bake_plans',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('bakery_id', sa.Integer(), nullable=False),
    sa.Column('product_id', sa.Integer(), nullable=False),
    sa.Column('location_id', sa.Integer(), nullable=False),
    sa.Column('date', sa.Date(), nullable=False),
    sa.Column('quantity', sa.Integer(), nullable=True),
    sa.Column('done', sa.Boolean(), server_default='0', nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("quantity IS NULL OR quantity >= 0", name='bake_plan_nonnegative'),
    sa.ForeignKeyConstraint(['bakery_id'], ['bakeries.id'], ),
    sa.ForeignKeyConstraint(['product_id'], ['products.id'], ),
    sa.ForeignKeyConstraint(['location_id'], ['bakery_locations.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('product_id', 'location_id', 'date', name='uq_bake_plan_day')
    )
    for column in ('bakery_id', 'product_id', 'location_id', 'date'):
        op.create_index(op.f(f'ix_bake_plans_{column}'), 'bake_plans', [column], unique=False)


def downgrade():
    op.drop_table('bake_plans')
