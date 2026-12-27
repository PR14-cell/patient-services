import asyncio
import os
import sys
from typing import AsyncGenerator
import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.pool import StaticPool
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

# Add backend directory to sys.path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from app.core.config import settings
from app.core.security import hash_password
from app.db.base import Base
from app.db.init_db import seed_roles_and_permissions
from app.db.session import get_db
from app.main import app
from app.models.organization import Organization
from app.models.practice import Practice
from app.models.rbac import Role
from app.models.user import User

# Test SQLite in-memory database with shared static pool
TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"

test_engine = create_async_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
    echo=False,
)
TestSessionLocal = async_sessionmaker(
    bind=test_engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest_asyncio.fixture(scope="function")
async def db_session() -> AsyncGenerator[AsyncSession, None]:
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with TestSessionLocal() as session:
        await seed_roles_and_permissions(session)
        # Seed a test-only practice (production starts clean with zero sample practices)
        org = (await session.execute(select(Organization).limit(1))).scalar_one()
        session.add(Practice(organization_id=org.id, name="Test Clinic", practice_code="TEST-01", is_active=True))
        await session.commit()
        yield session

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


@pytest_asyncio.fixture(scope="function")
async def client(db_session: AsyncSession) -> AsyncGenerator[AsyncClient, None]:
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as ac:
        yield ac

    app.dependency_overrides.clear()


@pytest_asyncio.fixture
async def test_admin(db_session: AsyncSession) -> User:
    role = (await db_session.execute(Role.__table__.select().where(Role.name == "admin"))).fetchone()
    admin_role = (await db_session.get(Role, role.id))
    admin = User(
        email="admin@test.example",
        full_name="Admin Test",
        password_hash=hash_password("AdminPass123!"),
        employee_code="ADM-01",
        is_active=True,
        is_verified=True,
        roles=[admin_role],
    )
    db_session.add(admin)
    await db_session.commit()
    await db_session.refresh(admin)
    return admin


@pytest_asyncio.fixture
async def test_employee(db_session: AsyncSession) -> User:
    role = (await db_session.execute(Role.__table__.select().where(Role.name == "employee"))).fetchone()
    emp_role = (await db_session.get(Role, role.id))
    emp = User(
        email="emp@test.example",
        full_name="Employee One",
        password_hash=hash_password("EmpPass12345!"),
        employee_code="EMP-01",
        is_active=True,
        is_verified=True,
        roles=[emp_role],
    )
    db_session.add(emp)
    await db_session.commit()
    await db_session.refresh(emp)
    return emp


@pytest_asyncio.fixture
async def test_employee_two(db_session: AsyncSession) -> User:
    role = (await db_session.execute(Role.__table__.select().where(Role.name == "employee"))).fetchone()
    emp_role = (await db_session.get(Role, role.id))
    emp = User(
        email="emp2@test.example",
        full_name="Employee Two",
        password_hash=hash_password("EmpPass12345!"),
        employee_code="EMP-02",
        is_active=True,
        is_verified=True,
        roles=[emp_role],
    )
    db_session.add(emp)
    await db_session.commit()
    await db_session.refresh(emp)
    return emp
