# Phase 2b: Architecture

Written before the implementation. Progress of the steps is in [ROADMAP.md](ROADMAP.md).

## Security boundaries

```text
Platform Admin ──creates──> Company (empty) ──invitation──> Pharmacy Admin (Company Owner)
      │                                                          │
      └ sees: name, short name, status, admin email,             └ branches, staff, all data
        whether the admin has joined
```

1. A platform account can never be a member of a company. It is refused when a platform role is granted, when an invitation is accepted and when a company is created. As a last defence, a session of a platform account never gets a company.
2. Platform code works on the company registry only. It gets a tenant scope in one place: while a company is being provisioned and has no owner yet.
3. The platform may invite the first admin, and replace that invitation, only until an owner has joined. Afterwards it has no way to add anyone. Otherwise it could invite itself.
4. The admin's email must not belong to a platform account.
5. Inviting and accepting both write the company record, so they cannot pass each other unnoticed.
6. Support access does not exist. If it is ever built, it must be temporary, explicitly granted by the company and fully audited.

## Platform settings

| Setting            | Default | Effect                                                                                   |
| ------------------ | ------- | ---------------------------------------------------------------------------------------- |
| `selfRegistration` | off     | Off: nobody can register an account or create a company on their own                     |
| `requireApproval`  | off     | On: companies created by their owner wait as `pending` until the platform activates them |

Company status: `pending`, `active`, `suspended`. Only active companies can be used.

People invited to a company can always create their account, with the secret token of the invitation. The token proves the email address.

The first Platform Admin is created on the server: `pnpm admin:create <email> "<name>"`. The account has no usable password. The person sets one with the emailed reset link.

## Locations

Branches and warehouses are one entity, `Location`, with a type. Code and indexes are unique per company. A location is deactivated, not deleted.

## Roles per branch

A membership holds **assignments**: a role plus a location, or no location for the whole company.

```text
Sara: Branch Manager @ Branch 1, Pharmacist @ Branch 2
Ali:  Accountant @ whole company
```

- Permissions at a location = company-wide permissions plus those assigned there.
- Assignments at inactive locations give nothing.
- The owner role is always company-wide.
- Nobody can assign a role at a place where they lack any of its permissions.
- Members, invitations, roles and the audit log need company-wide permissions.

## Enforcement

| Level      | Mechanism                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| Route      | `@RequireTenantPermission` needs the permission company-wide. `@RequireLocationPermission` needs it somewhere |
| Scope      | `LocationScope`, issued from the verified access for one permission, lists the permitted locations            |
| Repository | Branch data is read and written only with a `LocationScope`                                                   |
| Schema     | `tenantOwned` still rejects queries without the company                                                       |

## Employees

A record of a person who works at one or more locations. It may be linked to a member of the company. It works without a login. No payroll.

Reading needs `employees.read` at one of the employee's locations, and shows only those. Lists can be narrowed to one location with `locationId`. Narrowing can never add a location. Editing needs `employees.manage` at all of them. Linking a login needs `members.manage`.

## Adapters

`Mailer` and `FileStorage` are contracts. No provider is connected. File keys always start with the company's id, and it comes from the scope.

## Migration 0002

Keeps all data: role assignments move to the new form, `tenant-owner` and `tenant-admin` become `company-owner` and `company-admin`, the other agreed roles are added, and old or custom roles stay.

## Not in this phase

Background jobs (first needed in phase 3), payroll, support access, real email and storage providers.
