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
- Branches and warehouses belong to one company. They do not exist in the code yet.

## Surfaces

| Surface                        | Users                          | State                            |
| ------------------------------ | ------------------------------ | -------------------------------- |
| Management application         | Staff of the pharmacies        | API foundation and first screens |
| Platform administration        | The company that runs MediFlow | Small API, no screens            |
| Online store, one per pharmacy | Customers                      | Not started                      |
