from logging.config import fileConfig
from sqlalchemy import engine_from_config, pool
from alembic import context

from app.core.config import settings
from app.db.session import Base
import app.models.user        # noqa: F401
import app.models.macro_cache  # noqa: F401
import app.models.ism          # noqa: F401
import app.models.portfolio    # noqa: F401
import app.models.market_data  # noqa: F401
import app.models.cot_data     # noqa: F401
import app.models.track_record  # noqa: F401
import app.models.basket        # noqa: F401
import app.models.ism_services  # noqa: F401
import app.models.high_beta_momentum  # noqa: F401
import app.models.ranking_table  # noqa: F401
import app.models.ism_market  # noqa: F401

config = context.config
config.set_main_option("sqlalchemy.url", settings.DATABASE_URL)

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata

# Tables created and managed outside our models — autogenerate must not propose dropping them.
EXTERNAL_TABLES = {"apscheduler_jobs"}  # APScheduler's SQLAlchemyJobStore (app/scheduler.py)


def include_object(obj, name, type_, reflected, compare_to):
    return not (type_ == "table" and name in EXTERNAL_TABLES)


def run_migrations_offline() -> None:
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        include_object=include_object,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, include_object=include_object)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
