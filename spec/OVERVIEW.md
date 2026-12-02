# Overview

A multi-tenant pharmacy management and e-commerce platform:

```text
Platform (the company that runs MediFlow)      Platform Super Admin
 ├── Pharmacy company A                        Company Owner, Company Admin
 │    ├── Branch 1                             Branch Manager, Pharmacist, Cashier …
 │    ├── Branch 2
 │    └── Warehouse
 └── Pharmacy company B
      └── Branch 1
```

- A "tenant" in the code is one pharmacy company.
- Companies never see each other's data.
- One person can belong to several companies.
- Branches and warehouses belong to one company. Both are locations with a type, and roles can be limited to them.
- Products, categories, brands and units belong to a company and are shared by all its branches. Stock per branch follows in phase 3c.

## Surfaces

| Surface                        | Users                          | State                                          |
| ------------------------------ | ------------------------------ | ---------------------------------------------- |
| Management application         | Staff of the pharmacies        | Organization, settings, custom fields, catalog |
| Platform administration        | The company that runs MediFlow | Pharmacies and platform settings               |
| Online store, one per pharmacy | Customers                      | Not started                                    |
