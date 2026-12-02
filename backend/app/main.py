from fastapi import FastAPI

from app.api.v1.health import router as health_router
from app.core.config import settings


app = FastAPI(
    title=settings.app_name,
    description="Backend API for restaurant operations and management.",
    version=settings.app_version,
    debug=settings.debug,
)

app.include_router(health_router)


@app.get(settings.api_v1_prefix, tags=["API"])
async def api_version():
    return {
        "message": settings.app_name,
        "version": "v1",
        "status": "active",
    }
