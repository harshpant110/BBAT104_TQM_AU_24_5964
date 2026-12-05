"""Shared bounded pagination parameters for API list endpoints."""

from dataclasses import dataclass

from fastapi import Query


@dataclass(frozen=True)
class Pagination:
    skip: int
    limit: int


def pagination_params(
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
) -> Pagination:
    """Return validated offset pagination parameters."""
    return Pagination(skip=skip, limit=limit)
