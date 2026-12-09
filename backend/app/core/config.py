from decimal import Decimal
from functools import lru_cache
from typing import Literal

from pydantic import Field, SecretStr, model_validator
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
    tax_rate_percent: Decimal = Field(
        default=Decimal("5.00"),
        ge=Decimal("0"),
        le=Decimal("100"),
        max_digits=5,
        decimal_places=2,
    )

    cors_allowed_origins: list[str] = Field(
        default_factory=lambda: [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
    )
    trusted_hosts: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_production_settings(self):
        if self.environment == "production":
            if self.debug:
                raise ValueError("Debug mode must be disabled in production.")

            if "cors_allowed_origins" not in self.model_fields_set:
                raise ValueError(
                    "At least one CORS origin must be explicitly configured "
                    "in production."
                )

            if not self.cors_allowed_origins:
                raise ValueError(
                    "At least one CORS origin must be explicitly configured "
                    "in production."
                )

            if "*" in self.cors_allowed_origins:
                raise ValueError("Wildcard CORS origins are not allowed in production.")

            if "trusted_hosts" not in self.model_fields_set or not self.trusted_hosts:
                raise ValueError(
                    "Trusted hosts must be explicitly configured in production."
                )

            if "*" in self.trusted_hosts:
                raise ValueError(
                    "Wildcard trusted hosts are not allowed in production."
                )

        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
