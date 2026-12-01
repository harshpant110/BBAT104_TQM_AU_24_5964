# Menu Management, Recipe Management & Pricing Lifecycle

## Overview

This workflow defines how restaurant menu items are created, configured, priced, linked to ingredient-based recipes, made available for ordering and modified over time.

Menu management and recipe management are connected to inventory, order management, costing and financial reporting.

The system must preserve historical menu, pricing and recipe information associated with previously processed orders.

## Workflow Diagram

```mermaid
flowchart TD
    A[Create Menu Item] --> B[Enter Item Details]
    B --> C[Assign Category]
    C --> D[Configure Price]
    D --> E[Create Recipe]
    E --> F[Add Ingredients and Quantities]
    F --> G[Validate Ingredient Units]
    G --> H{Recipe Valid?}
    H -->|No| I[Correct Recipe]
    I --> F
    H -->|Yes| J[Calculate Estimated Cost]
    J --> K[Review Selling Price and Margin]
    K --> L[Configure Availability]
    L --> M[Publish Menu Item]
    M --> N[Customer or Staff Orders Item]
    N --> O[Check Availability and Inventory Rules]
    O --> P[Process Order]

    M --> Q[Menu or Recipe Modification]
    Q --> R[Create New Version]
    R --> S[Validate and Review Changes]
    S --> T[Publish Updated Version]
    T --> U[Preserve Historical Records]
```

## 1. Menu Item Creation

1. An authorized user initiates menu item creation.
2. The item name and description are entered.
3. A menu category is assigned.
4. Selling price is configured.
5. Applicable item attributes are configured.
6. Recipe information is associated where applicable.
7. The menu item is validated.
8. The item is saved.

Menu item information may include:

- Menu item ID
- Item name
- Description
- Category
- Selling price
- Item image
- Availability status
- Recipe reference
- Preparation information
- Creation timestamp
- Created by

## 2. Menu Categories

Menu items may be organized into configurable categories.

Examples:

- Starters
- Main Course
- Snacks
- Beverages
- Desserts
- Combos

Categories help staff and customers navigate the menu.

Authorized users may create, modify or deactivate categories.

Category changes must not invalidate historical order records.

## 3. Menu Item Availability

Menu items may be configured as:

- Available
- Temporarily unavailable
- Disabled
- Scheduled for availability, where supported

Availability may be affected by:

- Manual management actions
- Ingredient shortages
- Business configuration
- Operational decisions

An unavailable item must not be accepted through normal ordering workflows unless an authorized override is explicitly supported.

Availability must be consistent across staff ordering and customer-facing QR ordering interfaces.

## 4. Recipe Management

A recipe defines the ingredients and quantities required to prepare a menu item.

1. An authorized user selects a menu item.
2. A recipe is created or associated with the item.
3. Ingredients are selected from the inventory catalogue.
4. Required ingredient quantities are entered.
5. Units of measurement are specified.
6. Recipe validation is performed.
7. The recipe is saved.

Recipe information may include:

- Recipe ID
- Menu item reference
- Recipe version
- Ingredient references
- Ingredient quantities
- Measurement units
- Preparation instructions
- Effective date
- Recipe status

## 5. Ingredient Requirements

Each recipe ingredient must reference an appropriate inventory item.

The system must validate:

- Ingredient existence
- Quantity validity
- Unit compatibility
- Required ingredient configuration
- Recipe completeness

The system must prevent invalid or incompatible unit conversions from silently producing incorrect ingredient calculations.

Ingredient quantities should be expressed using supported measurement units.

## 6. Recipe Cost Calculation

Recipe cost is calculated using ingredient quantities and applicable ingredient costs.

The estimated ingredient cost of a menu item is calculated from the cost of the ingredients required by its recipe.

For example:

Recipe Cost = Sum of Ingredient Quantity × Applicable Ingredient Unit Cost

Ingredient costs are obtained from inventory costing records.

The system should support the configured inventory costing method, initially weighted-average costing.

Recipe cost represents an estimated ingredient cost and does not automatically include every operational cost such as labour, rent, utilities or marketing.

## 7. Selling Price Management

Authorized users may configure and modify menu item selling prices.

Price management may consider:

- Recipe ingredient cost
- Desired gross margin
- Market positioning
- Operational costs
- Tax configuration
- Business decisions

The system may display calculated costing information to authorized users.

Selling price changes must be authorized and recorded where required.

## 8. Margin Calculation

The system may calculate estimated gross margin using recipe cost and selling price.

Estimated Gross Profit per Item = Selling Price - Estimated Recipe Cost

Estimated Gross Margin Percentage:

Gross Margin % = (Selling Price - Estimated Recipe Cost) / Selling Price × 100

The calculation represents an estimated ingredient-based gross margin and must not be presented as net profit.

Applicable taxes must be handled according to the restaurant's configured pricing and tax rules.

## 9. Menu Item Publishing

1. The menu item is created and validated.
2. Recipe information is reviewed where applicable.
3. Price and availability are configured.
4. The menu item is published.
5. The item becomes available to authorized ordering interfaces according to its availability configuration.

Publishing must not bypass required menu, recipe or pricing validations.

## 10. Ordering Integration

When a menu item is ordered:

1. The ordering interface retrieves the currently available menu information.
2. The customer or staff member selects the item.
3. The system validates the item and applicable ordering conditions.
4. The order is created.
5. The applicable selling price is recorded in the order.
6. Recipe and inventory processing follow the inventory and order lifecycle workflows.

The order must preserve the applicable selling price at the time the order is created or confirmed according to the established order pricing rules.

Historical orders must not silently inherit later menu price changes.

## 11. Recipe Modification

Recipes may change due to:

- Ingredient substitutions
- Quantity adjustments
- Portion size changes
- Preparation changes
- Cost optimization
- Menu redesign

Recipe changes must be validated before becoming active.

Changes to recipes must not silently modify the ingredient requirements or costing of previously completed orders.

## 12. Recipe Versioning

The system should maintain recipe versions when meaningful recipe changes occur.

A recipe version may include:

- Version number
- Ingredient composition
- Ingredient quantities
- Effective date
- Created by
- Modification timestamp
- Change reason, where applicable

New recipe versions should be applied to applicable future orders according to the configured effective-date and order-processing rules.

Historical order and costing records must remain traceable to the applicable recipe information.

## 13. Menu Price Modification

1. An authorized user initiates a price change.
2. The new price is entered.
3. Applicable validations are performed.
4. Required approval is obtained, where configured.
5. The new price becomes effective.
6. The modification is recorded.

Historical orders must preserve their recorded selling prices.

Price changes must not silently alter completed bills or historical sales records.

## 14. Menu Item Deactivation

Menu items may be temporarily disabled or permanently retired from active ordering.

1. An authorized user initiates deactivation.
2. The system validates the operation.
3. The item is marked unavailable or inactive.
4. The item is removed from applicable active ordering interfaces.
5. Historical order records remain preserved.

Deactivation must not delete historical transactions associated with the menu item.

## 15. Business Rules

- Menu items must have valid identifying information.
- Menu items must belong to valid categories where category assignment is required.
- Selling prices must satisfy configured validation rules.
- Recipe ingredients must reference valid inventory items.
- Recipe quantities must be valid.
- Ingredient units must be compatible with inventory measurement units.
- Recipe costing must use applicable ingredient costing information.
- Menu availability must be consistent across ordering interfaces.
- Unavailable items must not be accepted through normal ordering workflows.
- Recipe modifications must be traceable.
- Recipe version changes must not silently modify historical transactions.
- Menu price changes must not silently modify historical orders.
- Menu deactivation must preserve historical transaction records.
- Sensitive menu and pricing operations must follow RBAC.
- Applicable menu, recipe and pricing changes must be audited.

## 16. Integration

This workflow integrates with:

- Inventory Management
- Recipe Management
- Order Management
- Customer QR Ordering
- Kitchen Management
- Billing and Payments
- Financial Reporting
- User Management
- RBAC and Approval System
- Audit Logging

## Diagram Export

![Menu Management, Recipe Management and Pricing Lifecycle](images/menu-recipe-pricing-lifecycle.png)
