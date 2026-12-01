# User Management, Authentication, Authorization & Audit Lifecycle

## Overview

This workflow defines the lifecycle of restaurant staff accounts, authentication, session management, role-based authorization, individual permission overrides, account deactivation and audit logging.

The system provides controlled access to restaurant operations based on user roles, assigned permissions and protected ownership restrictions.

## Workflow Diagram

```mermaid
flowchart TD
    A[Owner/Admin Creates Staff Account] --> B[Assign Role]
    B --> C[Configure User Permission Overrides]
    C --> D[Account Created]
    D --> E[User Login]
    E --> F{Credentials Valid?}
    F -->|No| G[Record Failed Login]
    G --> E
    F -->|Yes| H[Create Secure Session]
    H --> I[User Requests Action]
    I --> J[Check Authentication]
    J --> K[Check Role Permissions]
    K --> L[Apply User Overrides]
    L --> M{Authorized?}
    M -->|No| N[Reject Request and Audit]
    M -->|Yes| O[Execute Authorized Action]
    O --> P{Sensitive Action?}
    P -->|Yes| Q[Record Audit Event]
    P -->|No| R[Continue]
    Q --> R
    R --> S{Account Management Action?}
    S -->|No| I
    S -->|Yes| T[Modify Role or Permissions]
    T --> U[Audit Permission Change]
    U --> V[Update Effective Permissions]

    D --> W[Account Deactivation]
    W --> X[Invalidate Sessions]
    X --> Y[Account Disabled]
```

## 1. Staff Account Creation

1. An authorized Owner or Admin initiates staff account creation.
2. The staff member's required information is entered.
3. A system-supported role is assigned.
4. Permission overrides may be configured.
5. Account information is validated.
6. The account is created.
7. The account creation event is recorded.

Account records may include:

- User ID
- Name
- Username or email
- Assigned role
- Account status
- Permission overrides
- Creation timestamp
- Created by
- Relevant account metadata

## 2. Role Assignment

Each staff member is assigned an appropriate system role.

Supported roles:

- Owner
- Admin
- Manager
- Waiter
- Chef
- Cashier

Customer accounts are handled according to the customer-facing authentication and account requirements of the application.

The system must enforce role assignment permissions.

Users must not be able to assign themselves unauthorized roles.

## 3. User Permission Overrides

The system supports individual permission overrides in addition to role-based permissions.

Permission override types:

- INHERIT: Use the assigned role's default permission.
- GRANT: Explicitly grant the permission, subject to protected restrictions.
- DENY: Explicitly deny the permission, even when the assigned role normally permits it.

Effective permissions are determined by:

1. Protected ownership and security restrictions.
2. User-specific permission overrides.
3. Assigned role permissions.
4. Default-deny behavior for undefined permissions.

Protected restrictions must not be bypassed through user permission overrides.

## 4. Authentication

1. A user accesses the login interface.
2. The user submits credentials.
3. The backend validates the credentials.
4. Invalid authentication attempts are rejected.
5. Failed attempts may trigger configured security restrictions.
6. Successful authentication creates a secure session.
7. The authenticated user is associated with the session.

Authentication must be handled by the backend.

The frontend must not independently determine whether a user is authenticated or authorized.

## 5. Session Management

The system manages authenticated sessions securely.

Session lifecycle:

- Session creation
- Session validation
- Session expiration
- Session renewal, where supported
- Logout
- Session invalidation

Sessions must be invalidated when applicable, including:

- User logout
- Account deactivation
- Relevant credential or security changes
- Administrative session revocation
- Session expiration

The system must prevent unauthorized session access and session reuse.

## 6. Authorization Lifecycle

When a user requests an operation:

1. The backend validates the session.
2. The backend identifies the authenticated user.
3. The backend determines the required permission.
4. The backend retrieves the user's role-based permission.
5. Applicable user-specific overrides are evaluated.
6. Protected restrictions are enforced.
7. The operation is permitted or rejected.
8. Relevant security events are recorded.

Authorization must be enforced server-side for API operations.

Frontend permission checks may control interface visibility but must not replace backend authorization.

Undefined permissions must follow default-deny behavior.

## 7. Permission Management

1. An authorized administrator accesses permission management.
2. The target staff account is selected.
3. The role-based permission configuration is reviewed.
4. User-specific overrides may be modified.
5. The permission change is validated.
6. The change is applied.
7. The change is recorded in the audit log.

Permission changes should record:

- Target user
- Permission key
- Previous value
- New value
- Actor
- Timestamp
- Reason, where required

Permission changes must not bypass protected ownership restrictions.

## 8. Protected Owner Restrictions

The Owner account and ownership-related controls require special protection.

The system must enforce the following restrictions:

- Admin cannot transfer ownership.
- Admin cannot remove or deactivate the last active Owner.
- Admin cannot self-elevate to Owner.
- Ownership transfer requires a protected workflow.
- Ownership-related operations must be audited.
- Audit history must not be deleted through normal application operations.
- Protected restrictions must not be overridden by ordinary user permission overrides.

## 9. Account Modification

Authorized administrators may modify staff account information and access settings.

Possible modifications include:

- Name or contact details
- Assigned role
- Account status
- Permission overrides
- Relevant security settings

Sensitive modifications must be validated and recorded.

Changes must not silently overwrite important historical account or permission information.

## 10. Account Deactivation

1. An authorized user initiates account deactivation.
2. The system validates the request.
3. Protected restrictions are checked.
4. The account is deactivated.
5. Active sessions are invalidated.
6. The account can no longer authenticate or perform protected operations.
7. The deactivation event is recorded.

Deactivation must not remove historical records associated with the account.

Transactions, orders, payments, expenses and audit records previously created by the user must remain traceable.

The system must prevent deactivation of the last active Owner.

## 11. Account Reactivation

Where permitted:

1. An authorized administrator selects a deactivated account.
2. The reactivation request is validated.
3. The account status is updated.
4. Appropriate permissions and account restrictions are re-evaluated.
5. The reactivation event is recorded.

Reactivation must not automatically bypass security restrictions or protected account rules.

## 12. Audit Logging

Audit logs record significant operational, security and administrative actions.

Auditable events may include:

- Login success and failure
- Logout
- Session revocation
- Account creation
- Account modification
- Account deactivation and reactivation
- Role assignment
- Permission modification
- Unauthorized access attempts
- Ownership-related operations
- Sensitive business operations
- Security-related configuration changes

Audit records should include:

- Audit event ID
- Actor user ID
- Action
- Target entity and identifier
- Timestamp
- Action result
- Relevant before-and-after values
- Reason, where applicable
- Request or session context, where appropriate

Audit data must not contain passwords, authentication secrets or other sensitive credential information.

## 13. Audit Log Protection

- Audit records must not be editable through normal application operations.
- Audit records must not be deleted through normal application operations.
- Audit records must be accessible only to authorized users.
- Audit data access must follow permission restrictions.
- Audit logs must preserve traceability of sensitive operations.
- Audit retention must follow the system's configured retention requirements.

## 14. Business Rules

- Every staff account must have a valid system role.
- Role assignment must be authorized.
- Authentication must be performed by the backend.
- Sessions must be validated for protected operations.
- Authorization must be enforced server-side.
- Undefined permissions must follow default-deny behavior.
- Individual overrides must follow the INHERIT, GRANT and DENY model.
- Protected restrictions must take precedence over ordinary permission grants.
- Admin must not self-elevate to Owner.
- Admin must not transfer ownership.
- The last active Owner must not be deactivated or removed.
- Account deactivation must invalidate applicable sessions.
- Historical transactions must remain associated with their originating users.
- Permission changes must be audited.
- Sensitive actions must be auditable.
- Audit history must not be editable or deletable through normal application operations.
- Audit records must not expose authentication secrets.

## 15. Integration

This workflow integrates with:

- User Management
- RBAC and Permission Management
- Order Management
- Kitchen Management
- Billing and Payments
- Inventory Management
- Purchasing
- Expense Management
- Register Management
- Financial Reporting
- Audit Logging
- Notifications

## Diagram Export

![User Management, Authentication, Authorization and Audit Lifecycle](images/user-auth-audit-lifecycle.png)
