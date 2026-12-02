# Decisions

## Decided

| Topic                               | Decision                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Database                            | MongoDB Atlas with Mongoose, shared collections with `tenantId`                                                                      |
| Roles                               | The ten roles of the requirements, plus custom roles. Platform Super Admin is separate                                               |
| Country                             | Configurable. No country's tax, licence or prescription rules are hardcoded                                                          |
| Company creation                    | Both ways are supported. Self-registration is off at first: only the Platform Admin creates a company and invites its Pharmacy Admin |
| Platform Admin and company data     | No access to stock, sales, customers, prescriptions or other records. Basic information and status only                              |
| Support access                      | Not built. If ever: temporary, explicitly authorized, fully audited                                                                  |
| Platform approval                   | Configurable, off at first                                                                                                           |
| Branches and warehouses             | One location architecture with types                                                                                                 |
| Roles per branch                    | Yes                                                                                                                                  |
| Employees                           | Records can exist without a login. No payroll                                                                                        |
| Email and file storage              | Interfaces only. No provider yet                                                                                                     |
| Password reset and invitation pages | Part of phase 2b                                                                                                                     |

The term "Pharmacy Admin" means the first person of a company, who gets the role Company Owner.

## Phase 2c, proposals used

Taken from the analysis because they keep every option open. Change them here if the product owner decides otherwise.

| Topic                 | Used                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------ |
| Q-11 Currency         | One per company, chosen by the company. No default currency                                            |
| Q-12 Document numbers | Prefix + branch code + running number per type, without gaps. Counting per company is a setting        |
| Q-27 Tax              | Tax classes with one rate each. Included or added, and rounding per line or per document, are settings |
| Tax changes           | A new rate or setting applies to new documents only. Documents keep what they were made with           |

Still open for phase 5: several taxes on one line, yearly restart of numbers.

## Phase 2d, approved on 2026-12-02

Details in [PHASE-2D.md](PHASE-2D.md).

| Topic                | Decision                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| Storage              | Definitions in their own collection. Values on the business record under `customFields`, keyed by the field key |
| First entities       | Employees and locations, as the reference integration. No new business modules                                  |
| Types                | text, long_text, number, decimal, boolean, date, date_time, select, multi_select, email, phone, url             |
| Decimals             | Strings in the API, Decimal128 in the database                                                                  |
| Required fields      | Checked on create and on every edit through the record's form. Status-only operations are exempt                |
| Permissions          | `customFields.read` for all ten starting roles, `customFields.manage` for Owner and Company Admin, company-wide |
| Deletion             | Never. Definitions are deactivated, keys stay reserved, stored values stay readable                             |
| Fixed after creation | Key, entity and type                                                                                            |
| Compatibility        | Existing records and requests work unchanged. Records are never rewritten to add custom fields                  |

## Open

All questions of the analysis are in `docs/product/MEDIFLOW-PRODUCT-OVERVIEW.md`, outside this repository.
