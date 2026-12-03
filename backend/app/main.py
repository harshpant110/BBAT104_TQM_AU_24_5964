from fastapi import FastAPI

from app.api.v1.auth import router as auth_router
from app.api.v1.health import router as health_router
from app.api.v1.permissions import router as permissions_router
from app.api.v1.roles import router as roles_router
from app.api.v1.users import router as users_router
from app.core.config import settings

app = FastAPI(
    title=settings.app_name,
    description="Backend API for restaurant operations and management.",
    version=settings.app_version,
    debug=settings.debug,
)

app.include_router(health_router)
app.include_router(auth_router, prefix=settings.api_v1_prefix)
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
