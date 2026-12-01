# Decisions

## Decided

| Topic            | Decision                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Database         | MongoDB Atlas with Mongoose, shared collections with `tenantId`                                                                |
| Roles            | The ten roles of the requirements, plus custom roles. "Company Admin" for the company, "Platform Super Admin" for the platform |
| Country          | Configurable. No country's tax, licence or prescription rules are hardcoded                                                    |
| Company creation | Approved earlier: verified users through onboarding, with configurable platform approval. **Under review**, see below          |

## Open before phase 2b

| Question                                                                           | Proposal                                                          |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Who creates a company: only the platform admin, only the pharmacy itself, or both? | Both, with a platform setting that switches self-registration off |
| Are branch and warehouse two types of one "location"?                              | Yes                                                               |
| Can a person have different roles in different branches?                           | Yes                                                               |
| Can an employee exist without a login?                                             | Yes, without payroll                                              |
| Is platform approval on at first?                                                  | Off, if self-registration is kept                                 |
| Which email provider and which file storage?                                       | Adapters first, provider later                                    |

Also open: may a platform admin see a company's internal data? Today no. Proposal: keep it so.

All 56 questions of the analysis are in `docs/product/MEDIFLOW-PRODUCT-OVERVIEW.md`, outside this repository.
