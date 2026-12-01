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

## Open

All questions of the analysis are in `docs/product/MEDIFLOW-PRODUCT-OVERVIEW.md`, outside this repository.
