# Entity Inventory

## 1. Identity and Access Management
- users — staff and system user accounts
- roles — predefined access roles
- permissions — permission definitions
- role_permissions — permissions assigned to roles
- user_permission_overrides — user-specific permission overrides
- sessions — authenticated session management

## 2. Restaurant Configuration
- restaurant_settings — restaurant-level configuration
- tax_rates — applicable tax configuration
- service_settings — operational settings such as reservation duration and cleaning buffer

## 3. Tables and Reservations
- dining_tables — physical dining tables
- table_sessions — active and historical table occupancy sessions
- reservations — reservation records
- reservation_table_assignments — table assignments for reservations

## 4. Menu Management
- menu_categories — menu categorization
- menu_items — menu products
- menu_item_variants — item variations
- menu_item_addons — optional add-ons
- menu_item_addon_groups — groups and selection rules for add-ons

## 5. Customer Management
- customers — customer records
- customer_addresses — optional customer address records

## 6. Order Management
- orders — unified order records
- order_items — ordered items
- order_item_addons — selected item customizations
- order_status_history — order lifecycle history
- order_item_status_history — individual item lifecycle history

## 7. Kitchen Management
- kitchen_tickets — kitchen work tickets
- kitchen_ticket_items — items assigned to kitchen tickets

## 8. Billing and Payments
- bills — billing records
- bill_items — bill line items
- payments — payment transactions
- refunds — refund records
- discounts — discount records

## 9. Inventory Management
- ingredients — ingredient definitions
- inventory_locations — inventory storage locations
- inventory_stock — stock quantities by ingredient and location
- inventory_transactions — inventory movement ledger
- stock_reservations — reserved inventory
- recipes — menu item recipes
- recipe_items — ingredient quantities in recipes
- wastage_records — inventory wastage

## 10. Purchasing and Suppliers
- suppliers — supplier records
- purchase_orders — purchase orders
- purchase_order_items — purchase order line items
- goods_receipts — goods receiving records
- goods_receipt_items — received goods line items
- supplier_returns — supplier return records

## 11. Cash Management
- cash_registers — register definitions
- register_sessions — register opening and closing sessions
- register_transactions — cash movements
- register_reconciliations — reconciliation results

## 12. Expense Management
- expenses — expense records
- expense_categories — expense classification
- expense_approvals — expense approval records

## 13. Notifications
- notifications — application notifications
- notification_delivery_logs — notification delivery attempts and results

## 14. Customer Feedback
- customer_feedback — feedback and ratings

## 15. Audit Management
- audit_logs — traceable records of sensitive business and system actions

## 16. System Management
- system_events — system-level event records where required

## 17. Reporting
Reports will primarily derive from transactional data.
Dedicated reporting tables, views or materialized views will be evaluated only when justified by performance or reporting requirements.

## Design Notes

- This inventory is a preliminary design baseline.
- Entities may be merged, split or added during ER design.
- Entity relationships, cardinalities, foreign keys and unique constraints will be defined during ER design.
- Financial and inventory records must preserve transaction history.
- Historical transaction data must not be silently overwritten.
- Operational entities must support traceability where required.
- Database design must support transactional consistency.

<!-- VERIFIED_SCHEMA_ADDITIONS -->
### Verified schema additions — current migration baseline

The current Alembic head is `c2d3e4f5a6b7`.

The `bills` table includes the following persisted billing configuration and
calculation fields:

| Column | Purpose |
|---|---|
| `service_charge_type` | Service-charge mode |
| `service_charge_value` | Configured percentage or fixed value |
| `service_charge_amount` | Calculated service-charge amount stored on the bill |
| `custom_tax_name` | Optional custom tax label |
| `custom_tax_rate_percent` | Custom tax rate snapshot |
| `custom_tax_amount` | Calculated custom tax amount stored on the bill |
| `rounding_adjustment` | Persisted final bill rounding adjustment |

The `customers` table includes nullable `user_id`, referencing `users.id`.
The relationship is unique and uses `ON DELETE SET NULL`, allowing a customer
profile to remain when its linked user account is deleted.
