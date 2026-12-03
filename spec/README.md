# Project Specification: Backend

Start here. Each topic has one file, and each fact is written in one place.

| File                                                 | Answers                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| [OVERVIEW.md](OVERVIEW.md)                           | What is MediFlow? How do platform, pharmacies and branches fit together?  |
| [STATUS.md](STATUS.md)                               | What is done, what is missing, what are the limits?                       |
| [ROADMAP.md](ROADMAP.md)                             | What comes next, and how is it built?                                     |
| [PHASE-2B.md](PHASE-2B.md)                           | How are platform, locations, branch roles and employees secured?          |
| [PHASE-2C.md](PHASE-2C.md)                           | How do currency, time zone, tax classes and document numbers work?        |
| [PHASE-2D.md](PHASE-2D.md)                           | How are custom fields defined, stored and checked?                        |
| [PHASE-3.md](PHASE-3.md)                             | How do units, categories, brands, products, prices and stock work?        |
| [PHASE-4.md](PHASE-4.md)                             | How do suppliers, purchase orders, receiving and invoices work?           |
| [PHASE-5.md](PHASE-5.md)                             | How do customers, the POS, sales, payments and sales returns work?        |
| [STRUCTURE.md](STRUCTURE.md)                         | Where is what in the code?                                                |
| [ROLES.md](ROLES.md)                                 | Who may do what, today and as planned?                                    |
| [DATABASE.md](DATABASE.md)                           | Which collections and rules exist?                                        |
| [API.md](API.md)                                     | Which endpoints exist, and who may call them?                             |
| [WORKFLOWS.md](WORKFLOWS.md)                         | How do registration, login, invitations and the rest run?                 |
| [EMAIL.md](EMAIL.md)                                 | How is email sent, how is Resend set up, how is a provider replaced?      |
| [DECISIONS.md](DECISIONS.md)                         | What has been decided, and what is still open?                            |
| [PRODUCTION-DEPLOYMENT.md](PRODUCTION-DEPLOYMENT.md) | How are backend and frontend built, configured, released and rolled back? |
| [PRODUCTION-CHECKLIST.md](PRODUCTION-CHECKLIST.md)   | What must be done before and after each production deployment?            |
| [BACKUP-AND-RECOVERY.md](BACKUP-AND-RECOVERY.md)     | How is the database backed up, restored and checked?                      |
| [WORK-LOG.md](WORK-LOG.md)                           | What was done, when, and with which test results?                         |

How to run and configure the project is in the [main README](../README.md); deployment is in [PRODUCTION-DEPLOYMENT.md](PRODUCTION-DEPLOYMENT.md). The frontend has its own `spec/` folder.

## Keeping it current

| When                          | Update           |
| ----------------------------- | ---------------- |
| A task is finished            | STATUS, WORK-LOG |
| A phase is finished           | ROADMAP          |
| A role or permission changes  | ROLES            |
| A collection or index changes | DATABASE         |
| An endpoint changes           | API              |
| A folder or module is added   | STRUCTURE        |
| Something is decided          | DECISIONS        |
