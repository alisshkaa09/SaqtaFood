import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from sqlalchemy import create_engine, event

from app.db.session import Base, get_db
from app.main import app
from app.seed import seed_database


@pytest.fixture(autouse=True)
def reset_request_limits():
    from app.core.guard import traffic
    from app.core.rate_limit import limiter
    limiter.reset()
    traffic.reset()
    yield
    limiter.reset()


@pytest.fixture(autouse=True)
def no_error_journal(monkeypatch):
    """Tests never write to the developer's own database."""
    from app.services import errors
    monkeypatch.setattr(errors, "record_error", lambda *args: False)


@pytest.fixture
def database(monkeypatch):
    # These existing fixtures intentionally exercise the isolated synthetic workspace.
    from app.core.config import get_settings
    monkeypatch.setattr(get_settings(), "workspace_mode", "demo")
    monkeypatch.setattr(get_settings(), "forecast_requires_subscription", True)
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)

    @event.listens_for(engine, "connect")
    def enforce_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")

    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    with factory() as session:
        # A short synthetic history keeps the suite fast; tests/test_demo_history.py covers the full demo.
        seed_database(session, days=42)
        session.commit()
    yield factory
    engine.dispose()


@pytest.fixture
def client(database):
    def override():
        with database() as session:
            try:
                yield session
            except Exception:
                session.rollback()
                raise
    app.dependency_overrides[get_db] = override
    with TestClient(app) as api:
        yield api
    app.dependency_overrides.clear()


@pytest.fixture
def pickup_code(database):
    """Synthetic demo has no logged-in buyer; read its real generated code in tests."""
    from app.models import Order

    def read(order_id):
        with database() as db:
            return db.get(Order, order_id).pickup_code

    return read
