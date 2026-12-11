from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.v1.auth import router as auth_router
from app.api.v1.billing import router as billing_router
from app.api.v1.events import router as events_router
from app.api.v1.health import router as health_router
from app.api.v1.inventory import router as inventory_router
from app.api.v1.kitchen import router as kitchen_router
from app.api.v1.menu import router as menu_router
from app.api.v1.orders import router as orders_router
from app.api.v1.permissions import router as permissions_router
from app.api.v1.reports import router as reports_router
from app.api.v1.reservations import router as reservations_router
from app.api.v1.roles import router as roles_router
from app.api.v1.tables import router as tables_router
from app.api.v1.users import router as users_router
from app.core.config import settings
from app.core.errors import install_error_handling


def install_security_middleware(app: FastAPI, config) -> None:
    """Install explicit CORS and production host validation."""
    if config.environment == "production":
        app.add_middleware(
            TrustedHostMiddleware,
            allowed_hosts=config.trusted_hosts,
        )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.cors_allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-Request-ID",
            "X-Tab-Session-ID",
        ],
        expose_headers=["X-Request-ID"],
    )


app = FastAPI(
    title=settings.app_name,
    description="Backend API for restaurant operations and management.",
    version=settings.app_version,
    debug=settings.debug,
)

install_error_handling(app)
install_security_middleware(app, settings)

app.include_router(health_router)
app.include_router(auth_router, prefix=settings.api_v1_prefix)
app.include_router(events_router, prefix=settings.api_v1_prefix)
app.include_router(roles_router, prefix=settings.api_v1_prefix)
app.include_router(permissions_router, prefix=settings.api_v1_prefix)
app.include_router(users_router, prefix=settings.api_v1_prefix)


@app.get(settings.api_v1_prefix, tags=["API"])
async def api_version():
    return {
        "message": settings.app_name,
        "version": "v1",
        "status": "active",
    }


app.include_router(menu_router, prefix=settings.api_v1_prefix)

app.include_router(tables_router, prefix=settings.api_v1_prefix)

app.include_router(reservations_router, prefix=settings.api_v1_prefix)

app.include_router(orders_router, prefix=settings.api_v1_prefix)
app.include_router(kitchen_router, prefix=settings.api_v1_prefix)
app.include_router(inventory_router, prefix=settings.api_v1_prefix)
app.include_router(billing_router, prefix=settings.api_v1_prefix)
app.include_router(reports_router, prefix=settings.api_v1_prefix)
