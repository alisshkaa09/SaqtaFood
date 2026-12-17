"""Organization applications, Save reviews and complaints with photos, error journal, declared facts of an order."""
from alembic import op
import sqlalchemy as sa


revision = "d2e3f4a5b6c7"
down_revision = "c1d2e3f4a5b6"
branch_labels = depends_on = None


def upgrade():
    op.create_table('error_events',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('fingerprint', sa.String(length=64), nullable=False),
    sa.Column('source', sa.String(length=10), nullable=False),
    sa.Column('kind', sa.String(length=120), nullable=False),
    sa.Column('place', sa.String(length=200), nullable=False),
    sa.Column('times', sa.Integer(), nullable=False),
    sa.Column('last_seen_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('fingerprint')
    )
    op.create_index(op.f('ix_error_events_last_seen_at'), 'error_events', ['last_seen_at'], unique=False)
    op.create_table('organization_applications',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('bakery_id', sa.Integer(), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('role', sa.String(length=20), nullable=False),
    sa.Column('legal_form', sa.String(length=10), nullable=False),
    sa.Column('legal_name', sa.String(length=160), nullable=False),
    sa.Column('tax_id', sa.String(length=12), nullable=False),
    sa.Column('contact_name', sa.String(length=100), nullable=False),
    sa.Column('contact_phone', sa.String(length=12), nullable=False),
    sa.Column('link', sa.String(length=300), nullable=False),
    sa.Column('comment', sa.String(length=500), nullable=False),
    sa.Column('status', sa.String(length=10), nullable=False),
    sa.Column('note', sa.String(length=500), nullable=False),
    sa.Column('decided_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("legal_form IN ('ip','too','self','fund','other')", name='application_form_valid'),
    sa.CheckConstraint("role IN ('business','charity')", name='application_role_valid'),
    sa.CheckConstraint("status IN ('pending','approved','rejected')", name='application_status_valid'),
    sa.ForeignKeyConstraint(['bakery_id'], ['bakeries.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['auth_users.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_organization_applications_bakery_id'), 'organization_applications', ['bakery_id'], unique=False)
    op.create_index(op.f('ix_organization_applications_status'), 'organization_applications', ['status'], unique=False)
    op.create_index(op.f('ix_organization_applications_user_id'), 'organization_applications', ['user_id'], unique=False)
    op.create_table('save_complaints',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('order_id', sa.Integer(), nullable=False),
    sa.Column('listing_id', sa.Integer(), nullable=False),
    sa.Column('bakery_id', sa.Integer(), nullable=False),
    sa.Column('buyer_id', sa.Integer(), nullable=False),
    sa.Column('kind', sa.String(length=12), nullable=False),
    sa.Column('text', sa.String(length=1000), nullable=False),
    sa.Column('facts_json', sa.Text(), nullable=False),
    sa.Column('status', sa.String(length=10), nullable=False),
    sa.Column('seller_reply', sa.String(length=1000), nullable=False),
    sa.Column('seller_replied_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('note', sa.String(length=500), nullable=False),
    sa.Column('decided_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint("kind IN ('expired','spoiled','allergen','wrong','not_given','other')", name='complaint_kind_valid'),
    sa.CheckConstraint("status IN ('open','confirmed','rejected')", name='complaint_status_valid'),
    sa.ForeignKeyConstraint(['bakery_id'], ['bakeries.id'], ),
    sa.ForeignKeyConstraint(['buyer_id'], ['auth_users.id'], ),
    sa.ForeignKeyConstraint(['listing_id'], ['surplus_listings.id'], ),
    sa.ForeignKeyConstraint(['order_id'], ['orders.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('order_id')
    )
    op.create_index(op.f('ix_save_complaints_bakery_id'), 'save_complaints', ['bakery_id'], unique=False)
    op.create_index(op.f('ix_save_complaints_buyer_id'), 'save_complaints', ['buyer_id'], unique=False)
    op.create_index(op.f('ix_save_complaints_listing_id'), 'save_complaints', ['listing_id'], unique=False)
    op.create_index(op.f('ix_save_complaints_status'), 'save_complaints', ['status'], unique=False)
    op.create_table('save_reviews',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('order_id', sa.Integer(), nullable=False),
    sa.Column('bakery_id', sa.Integer(), nullable=False),
    sa.Column('buyer_id', sa.Integer(), nullable=False),
    sa.Column('rating', sa.Integer(), nullable=False),
    sa.Column('text', sa.String(length=500), nullable=False),
    sa.Column('reply', sa.String(length=500), nullable=False),
    sa.Column('hidden', sa.Boolean(), server_default='0', nullable=False),
    sa.Column('hidden_reason', sa.String(length=300), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.CheckConstraint('rating BETWEEN 1 AND 5', name='review_rating_range'),
    sa.ForeignKeyConstraint(['bakery_id'], ['bakeries.id'], ),
    sa.ForeignKeyConstraint(['buyer_id'], ['auth_users.id'], ),
    sa.ForeignKeyConstraint(['order_id'], ['orders.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('order_id')
    )
    op.create_index(op.f('ix_save_reviews_bakery_id'), 'save_reviews', ['bakery_id'], unique=False)
    op.create_index(op.f('ix_save_reviews_buyer_id'), 'save_reviews', ['buyer_id'], unique=False)
    op.create_table('complaint_photos',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('complaint_id', sa.Integer(), nullable=False),
    sa.Column('content', sa.LargeBinary(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['complaint_id'], ['save_complaints.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_complaint_photos_complaint_id'), 'complaint_photos', ['complaint_id'], unique=False)
    op.add_column('order_items', sa.Column('declared', sa.JSON(), nullable=True))


def downgrade():
    op.drop_column('order_items', 'declared')
    op.drop_index(op.f('ix_complaint_photos_complaint_id'), table_name='complaint_photos')
    op.drop_table('complaint_photos')
    op.drop_index(op.f('ix_save_reviews_buyer_id'), table_name='save_reviews')
    op.drop_index(op.f('ix_save_reviews_bakery_id'), table_name='save_reviews')
    op.drop_table('save_reviews')
    op.drop_index(op.f('ix_save_complaints_status'), table_name='save_complaints')
    op.drop_index(op.f('ix_save_complaints_listing_id'), table_name='save_complaints')
    op.drop_index(op.f('ix_save_complaints_buyer_id'), table_name='save_complaints')
    op.drop_index(op.f('ix_save_complaints_bakery_id'), table_name='save_complaints')
    op.drop_table('save_complaints')
    op.drop_index(op.f('ix_organization_applications_user_id'), table_name='organization_applications')
    op.drop_index(op.f('ix_organization_applications_status'), table_name='organization_applications')
    op.drop_index(op.f('ix_organization_applications_bakery_id'), table_name='organization_applications')
    op.drop_table('organization_applications')
    op.drop_index(op.f('ix_error_events_last_seen_at'), table_name='error_events')
    op.drop_table('error_events')
