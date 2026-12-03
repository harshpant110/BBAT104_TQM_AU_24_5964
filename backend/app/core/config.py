from pydantic import SecretStr
from functools import lru_cache
from typing import Literal

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    app_name: str = "Restaurant Management & Smart POS API"
    app_version: str = "0.1.0"

    environment: Literal["development", "testing", "production"] = "development"
    debug: bool = True

    api_v1_prefix: str = "/api/v1"

    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)

    database_url: str = Field(min_length=1)
    jwt_secret_key: SecretStr = Field(min_length=32)
    access_token_expire_minutes: int = Field(default=15, gt=0, le=60)

    @model_validator(mode="after")
    def validate_production_settings(self):
        if self.environment == "production" and self.debug:
            raise ValueError("Debug mode must be disabled in production.")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
