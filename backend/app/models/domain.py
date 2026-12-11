import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def uuid_column():
    return mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )


def created_column():
    return mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )


def updated_column():
    return mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class Role(Base):
    __tablename__ = "roles"

    id: Mapped[uuid.UUID] = uuid_column()
    name: Mapped[str] = mapped_column(String(50), unique=True)
    description: Mapped[str | None] = mapped_column(Text)
    is_system: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_column()


class Permission(Base):
    __tablename__ = "permissions"

    id: Mapped[uuid.UUID] = uuid_column()
    key: Mapped[str] = mapped_column(String(150), unique=True)
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(60))
    created_at: Mapped[datetime] = created_column()


class RolePermission(Base):
    __tablename__ = "role_permissions"
    __table_args__ = (
        UniqueConstraint(
            "role_id",
            "permission_id",
            name="uq_role_permission",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    role_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("roles.id", ondelete="CASCADE")
    )
    permission_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("permissions.id", ondelete="CASCADE")
    )


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        Index("ix_users_role_id", "role_id"),
        CheckConstraint(
            "length(username) >= 3",
            name="ck_users_username_length",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    role_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("roles.id", ondelete="RESTRICT")
    )
    username: Mapped[str] = mapped_column(String(80), unique=True)
    email: Mapped[str] = mapped_column(String(255), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(150))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_owner: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class UserPermissionOverride(Base):
    __tablename__ = "user_permission_overrides"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "permission_id",
            name="uq_user_permission_override",
        ),
        CheckConstraint(
            "effect IN ('GRANT', 'DENY')",
            name="ck_permission_override_effect",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE")
    )
    permission_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("permissions.id", ondelete="CASCADE")
    )
    effect: Mapped[str] = mapped_column(String(10))
    updated_at: Mapped[datetime] = updated_column()


class Customer(Base):
    __tablename__ = "customers"
    __table_args__ = (
        Index("ix_customers_phone", "phone"),
        UniqueConstraint("user_id", name="uq_customers_user_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(150))
    phone: Mapped[str | None] = mapped_column(String(20))
    email: Mapped[str | None] = mapped_column(String(255))
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class DiningTable(Base):
    __tablename__ = "dining_tables"

    id: Mapped[uuid.UUID] = uuid_column()
    table_number: Mapped[str] = mapped_column(String(20), unique=True)
    capacity: Mapped[int] = mapped_column(Integer)
    location: Mapped[str | None] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20), default="AVAILABLE")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_column()

    __table_args__ = (
        CheckConstraint("capacity > 0", name="ck_table_capacity"),
        CheckConstraint(
            "status IN ('AVAILABLE', 'OCCUPIED', 'RESERVED', 'MAINTENANCE')",
            name="ck_dining_table_status",
        ),
    )


class TableSession(Base):
    __tablename__ = "table_sessions"
    __table_args__ = (
        Index("ix_table_sessions_table_status", "table_id", "status"),
        Index(
            "uq_table_sessions_one_open_per_table",
            "table_id",
            unique=True,
            postgresql_where=text("status = 'OPEN'"),
            sqlite_where=text("status = 'OPEN'"),
        ),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    table_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("dining_tables.id", ondelete="RESTRICT")
    )
    opened_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    opened_at: Mapped[datetime] = created_column()
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(20), default="OPEN")


class Reservation(Base):
    __tablename__ = "reservations"
    __table_args__ = (
        Index("ix_reservations_start_time", "start_time"),
        Index("ix_reservations_table_start", "table_id", "start_time"),
        CheckConstraint("party_size > 0", name="ck_reservation_party_size"),
        CheckConstraint(
            "duration_minutes BETWEEN 30 AND 240", name="ck_reservation_duration"
        ),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("customers.id", ondelete="SET NULL")
    )
    table_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("dining_tables.id", ondelete="SET NULL")
    )
    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    duration_minutes: Mapped[int] = mapped_column(Integer, default=90)
    party_size: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="PENDING")
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_column()


class MenuCategory(Base):
    __tablename__ = "menu_categories"

    id: Mapped[uuid.UUID] = uuid_column()
    name: Mapped[str] = mapped_column(String(100), unique=True)
    description: Mapped[str | None] = mapped_column(Text)
    display_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_column()


class MenuItem(Base):
    __tablename__ = "menu_items"
    __table_args__ = (
        Index("ix_menu_items_category", "category_id"),
        CheckConstraint("price >= 0", name="ck_menu_item_price"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    category_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("menu_categories.id", ondelete="RESTRICT")
    )
    name: Mapped[str] = mapped_column(String(150))
    description: Mapped[str | None] = mapped_column(Text)
    price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    is_available: Mapped[bool] = mapped_column(Boolean, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class Ingredient(Base):
    __tablename__ = "ingredients"
    __table_args__ = (
        CheckConstraint(
            "base_unit IN ('G', 'ML', 'PIECE')",
            name="ck_ingredient_base_unit",
        ),
        CheckConstraint("reorder_level >= 0", name="ck_ingredient_reorder_level"),
        Index(
            "uq_ingredients_name_lower",
            text("lower(name)"),
            unique=True,
        ),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    name: Mapped[str] = mapped_column(String(150), unique=True)
    category: Mapped[str | None] = mapped_column(String(60))
    base_unit: Mapped[str] = mapped_column(String(10))
    reorder_level: Mapped[Decimal] = mapped_column(
        Numeric(14, 3),
        default=Decimal("0"),
        server_default=text("0"),
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        server_default=text("true"),
    )
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class Recipe(Base):
    __tablename__ = "recipes"

    id: Mapped[uuid.UUID] = uuid_column()
    menu_item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("menu_items.id", ondelete="CASCADE"),
        unique=True,
    )
    instructions: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        server_default=text("true"),
    )
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class RecipeIngredient(Base):
    __tablename__ = "recipe_ingredients"
    __table_args__ = (
        UniqueConstraint(
            "recipe_id",
            "ingredient_id",
            name="uq_recipe_ingredient",
        ),
        CheckConstraint("quantity > 0", name="ck_recipe_quantity"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    recipe_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("recipes.id", ondelete="CASCADE")
    )
    ingredient_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ingredients.id", ondelete="RESTRICT")
    )
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 3))


class InventoryStock(Base):
    __tablename__ = "inventory_stock"
    __table_args__ = (
        CheckConstraint(
            "on_hand_quantity >= 0",
            name="ck_inventory_stock_on_hand_nonnegative",
        ),
        CheckConstraint(
            "reserved_quantity >= 0",
            name="ck_inventory_stock_reserved_nonnegative",
        ),
        CheckConstraint(
            "reserved_quantity <= on_hand_quantity",
            name="ck_inventory_stock_reserved_lte_on_hand",
        ),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    ingredient_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ingredients.id", ondelete="RESTRICT"),
        unique=True,
    )
    on_hand_quantity: Mapped[Decimal] = mapped_column(
        Numeric(14, 3),
        default=Decimal("0"),
        server_default=text("0"),
    )
    reserved_quantity: Mapped[Decimal] = mapped_column(
        Numeric(14, 3),
        default=Decimal("0"),
        server_default=text("0"),
    )
    updated_at: Mapped[datetime] = updated_column()


class StockMovement(Base):
    __tablename__ = "stock_movements"
    __table_args__ = (
        CheckConstraint(
            "movement_type IN "
            "('PURCHASE_RECEIPT', 'CONSUMPTION', 'WASTAGE', 'ADJUSTMENT')",
            name="ck_stock_movement_type",
        ),
        CheckConstraint("quantity != 0", name="ck_stock_movement_nonzero_quantity"),
        CheckConstraint(
            "(movement_type = 'PURCHASE_RECEIPT' AND quantity > 0) OR "
            "(movement_type IN ('CONSUMPTION', 'WASTAGE') AND quantity < 0) OR "
            "movement_type = 'ADJUSTMENT'",
            name="ck_stock_movement_direction",
        ),
        Index("ix_stock_movements_ingredient_created", "ingredient_id", "created_at"),
        Index("ix_stock_movements_reference", "reference_type", "reference_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    ingredient_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ingredients.id", ondelete="RESTRICT")
    )
    movement_type: Mapped[str] = mapped_column(String(30))
    # Positive quantities increase physical stock; negative quantities decrease it.
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 3))
    reference_type: Mapped[str | None] = mapped_column(String(30))
    reference_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True))
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = created_column()


class StockReservation(Base):
    __tablename__ = "stock_reservations"
    __table_args__ = (
        UniqueConstraint(
            "order_item_id",
            "ingredient_id",
            name="uq_stock_reservation_order_item_ingredient",
        ),
        CheckConstraint("quantity > 0", name="ck_stock_reservation_quantity"),
        CheckConstraint(
            "status IN ('RESERVED', 'RELEASED', 'CONSUMED')",
            name="ck_stock_reservation_status",
        ),
        Index("ix_stock_reservations_order_item", "order_item_id"),
        Index("ix_stock_reservations_ingredient_status", "ingredient_id", "status"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    order_item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("order_items.id", ondelete="RESTRICT")
    )
    ingredient_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("ingredients.id", ondelete="RESTRICT")
    )
    quantity: Mapped[Decimal] = mapped_column(Numeric(14, 3))
    status: Mapped[str] = mapped_column(
        String(20),
        default="RESERVED",
        server_default=text("'RESERVED'"),
    )
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class RestaurantOrder(Base):
    __tablename__ = "orders"
    __table_args__ = (
        Index("ix_orders_status_created", "status", "created_at"),
        Index("ix_orders_customer", "customer_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    order_number: Mapped[str] = mapped_column(String(40), unique=True)
    table_session_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("table_sessions.id", ondelete="RESTRICT")
    )
    customer_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("customers.id", ondelete="SET NULL")
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    order_type: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(25), default="PLACED")
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class OrderItem(Base):
    __tablename__ = "order_items"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_order_item_quantity"),
        CheckConstraint("unit_price >= 0", name="ck_order_item_price"),
        CheckConstraint("discount >= 0", name="ck_order_item_discount"),
        CheckConstraint(
            "discount <= unit_price",
            name="ck_order_item_discount_lte_price",
        ),
        Index("ix_order_items_order", "order_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("orders.id", ondelete="CASCADE")
    )
    menu_item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("menu_items.id", ondelete="RESTRICT")
    )
    item_name: Mapped[str] = mapped_column(String(150))
    quantity: Mapped[int] = mapped_column(Integer)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    discount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0"))
    special_instructions: Mapped[str | None] = mapped_column(Text)
    configuration: Mapped[dict | None] = mapped_column(JSON)
    kitchen_status: Mapped[str] = mapped_column(String(20), default="QUEUED")


class Bill(Base):
    __tablename__ = "bills"
    __table_args__ = (
        UniqueConstraint("order_id", name="uq_bill_order"),
        CheckConstraint("subtotal >= 0", name="ck_bill_subtotal"),
        CheckConstraint("tax_amount >= 0", name="ck_bill_tax"),
        CheckConstraint(
            "tax_rate_percent >= 0 AND tax_rate_percent <= 100",
            name="ck_bill_tax_rate",
        ),
        CheckConstraint("discount_amount >= 0", name="ck_bill_discount"),
        CheckConstraint("total_amount >= 0", name="ck_bill_total"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    bill_number: Mapped[str] = mapped_column(String(40), unique=True)
    order_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("orders.id", ondelete="RESTRICT")
    )
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    tax_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), default=Decimal("0"))
    tax_rate_percent: Mapped[Decimal] = mapped_column(
        Numeric(5, 2),
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    discount_amount: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), default=Decimal("0")
    )
    service_charge_type: Mapped[str] = mapped_column(
        String(10), default="NONE", server_default=text("'NONE'")
    )
    service_charge_value: Mapped[Decimal] = mapped_column(
        Numeric(8, 2), default=Decimal("0"), server_default=text("0")
    )
    service_charge_amount: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), default=Decimal("0"), server_default=text("0")
    )
    custom_tax_name: Mapped[str | None] = mapped_column(String(60))
    custom_tax_rate_percent: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), default=Decimal("0"), server_default=text("0")
    )
    custom_tax_amount: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), default=Decimal("0"), server_default=text("0")
    )
    rounding_adjustment: Mapped[Decimal] = mapped_column(
        Numeric(12, 2),
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    total_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    status: Mapped[str] = mapped_column(String(20), default="UNPAID")
    issued_at: Mapped[datetime] = created_column()


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_payment_amount"),
        UniqueConstraint("idempotency_key", name="uq_payments_idempotency_key"),
        Index("ix_payments_bill", "bill_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    bill_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("bills.id", ondelete="RESTRICT")
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    method: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="RECORDED")
    reference: Mapped[str | None] = mapped_column(String(150))
    idempotency_key: Mapped[str | None] = mapped_column(String(64))
    received_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    paid_at: Mapped[datetime] = created_column()


class Refund(Base):
    __tablename__ = "refunds"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_refund_amount"),
        UniqueConstraint("idempotency_key", name="uq_refunds_idempotency_key"),
        Index("ix_refunds_payment", "payment_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    payment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("payments.id", ondelete="RESTRICT"),
        nullable=False,
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    reason: Mapped[str] = mapped_column(String(500), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(64), nullable=False)
    processed_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = created_column()


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (
        Index("ix_audit_logs_created_at", "created_at"),
        Index("ix_audit_logs_actor", "actor_user_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(String(100))
    entity_type: Mapped[str] = mapped_column(String(100))
    entity_id: Mapped[str | None] = mapped_column(String(100))
    details: Mapped[dict | None] = mapped_column(JSON)
    ip_address: Mapped[str | None] = mapped_column(String(45))
    created_at: Mapped[datetime] = created_column()


class RefreshToken(Base):
    """A hashed, revocable refresh token belonging to a user session."""

    __tablename__ = "refresh_tokens"
    __table_args__ = (
        Index("ix_refresh_tokens_user_id", "user_id"),
        Index("ix_refresh_tokens_family_id", "family_id"),
        UniqueConstraint("token_hash", name="uq_refresh_tokens_token_hash"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    token_hash: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
    )
    family_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        nullable=False,
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
    )
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    replaced_by_hash: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
    )
    user_agent: Mapped[str | None] = mapped_column(
        String(512),
        nullable=True,
    )
    ip_address: Mapped[str | None] = mapped_column(
        String(45),
        nullable=True,
    )
    created_at: Mapped[datetime] = created_column()


class MenuItemVariant(Base):
    __tablename__ = "menu_item_variants"
    __table_args__ = (
        UniqueConstraint(
            "menu_item_id",
            "name",
            name="uq_menu_item_variants_item_name",
        ),
        CheckConstraint(
            "price >= 0",
            name="ck_menu_item_variant_price",
        ),
        Index("ix_menu_item_variants_menu_item", "menu_item_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    menu_item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("menu_items.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String(100))
    price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    is_available: Mapped[bool] = mapped_column(Boolean, default=True)
    display_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class MenuItemAddonGroup(Base):
    __tablename__ = "menu_item_addon_groups"
    __table_args__ = (
        UniqueConstraint(
            "menu_item_id",
            "name",
            name="uq_menu_item_addon_groups_item_name",
        ),
        CheckConstraint(
            "min_selections >= 0",
            name="ck_menu_item_addon_group_min",
        ),
        CheckConstraint(
            "max_selections >= 0",
            name="ck_menu_item_addon_group_max",
        ),
        CheckConstraint(
            "max_selections >= min_selections",
            name="ck_menu_item_addon_group_selection_range",
        ),
        Index("ix_menu_item_addon_groups_menu_item", "menu_item_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    menu_item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("menu_items.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String(100))
    min_selections: Mapped[int] = mapped_column(Integer, default=0)
    max_selections: Mapped[int] = mapped_column(Integer, default=1)
    display_order: Mapped[int] = mapped_column(Integer, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()


class MenuItemAddon(Base):
    __tablename__ = "menu_item_addons"
    __table_args__ = (
        UniqueConstraint(
            "group_id",
            "name",
            name="uq_menu_item_addons_group_name",
        ),
        CheckConstraint(
            "price >= 0",
            name="ck_menu_item_addon_price",
        ),
        Index("ix_menu_item_addons_group", "group_id"),
    )

    id: Mapped[uuid.UUID] = uuid_column()
    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("menu_item_addon_groups.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String(100))
    price: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    is_available: Mapped[bool] = mapped_column(Boolean, default=True)
    display_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = created_column()
    updated_at: Mapped[datetime] = updated_column()
