# Phase 2d: Custom Fields

Storage, validation and API of custom fields. Written before the implementation and approved on 2026-12-02. The visual form builder, form versions, conditional visibility and formulas stay in phase 7. Code: `src/modules/custom-fields`.

## Definitions and values are separate

```text
custom_field_definitions          employees / locations / later products …
 tenantId, entity, key, type ──┐   tenantId, …, customFields: { batch_note: "…", shelf: "B4" }
 label, rules, options, status  └── referred to by key only
```

- A **definition** describes a field: entity, key, type, label, rules, options, order, status.
- **Values** are stored on the business record in `customFields`, keyed by the definition's key. They are written in the record's own transaction, and lists need no second query (the tenant guard blocks joins).
- Records without `customFields` read as `{}`. Existing records are never rewritten.

## Definition

| Field          | Rule                                                                          |
| -------------- | ----------------------------------------------------------------------------- |
| `entity`       | From the entity registry. Cannot change                                       |
| `key`          | `^[a-z][a-z0-9_]{0,39}$`. Cannot change. Unique per company and entity        |
| `type`         | One of the twelve types. Cannot change                                        |
| `label`        | 1 to 100 characters                                                           |
| `description`  | Help text, up to 500 characters                                               |
| `placeholder`  | Up to 100 characters                                                          |
| `required`     | See "Writing values"                                                          |
| `order`        | Integer; ties by key                                                          |
| `status`       | `active` or `inactive`. Definitions are never deleted, so keys stay reserved  |
| `validation`   | Rules of the type, below                                                      |
| `options`      | Select types only: key, label, status. At most 100. Option keys cannot change |
| `defaultValue` | Checked like a value. Used by forms on create; the server does not apply it   |

At most 100 definitions per company and entity, active or not. `custom_field_counters` counts them inside the creating transaction, so parallel creations cannot pass the limit. The count also gives a new field its place at the end.

## Entities

`employee` and `location` are available. `product`, `category`, `supplier`, `customer`, `purchase-order` and `sale` are registered but unavailable: their module turns them on, with no migration.

## Types

| Type                    | API value              | Stored as        | Rules                                              |
| ----------------------- | ---------------------- | ---------------- | -------------------------------------------------- |
| `text`                  | string                 | string           | `minLength`, `maxLength` (≤ 500)                   |
| `long_text`             | string                 | string           | `minLength`, `maxLength` (≤ 5000)                  |
| `number`                | integer                | number           | `min`, `max`, safe integers                        |
| `decimal`               | string, e.g. `"12.50"` | Decimal128       | `scale` 0 to 6, `min`, `max` (strings)             |
| `boolean`               | boolean                | boolean          |                                                    |
| `date`                  | `"YYYY-MM-DD"`         | string           | `min`, `max`. A calendar day, no zone              |
| `date_time`             | ISO 8601 with zone     | Date (UTC)       | `min`, `max`                                       |
| `select`                | option key             | string           | an active option                                   |
| `multi_select`          | option keys            | array of strings | active options, no repeats, `minItems`, `maxItems` |
| `email`, `phone`, `url` | string                 | string           | fixed format check                                 |

Decimals are strings in the API so that no precision is lost in JSON. They are returned with exactly `scale` decimal places. Tenants cannot enter their own regular expressions, because a bad pattern can block the server.

Deferred: file and image (needs a storage provider), currency (phase 5), barcode (with barcodes), formula (no language yet). Radio, checkbox and toggle are display variants for the phase 7 builder.

## Writing values

`CustomFieldValues.prepare` is called by the record's module inside its transaction.

1. **Merge.** A key that is sent sets the value, `null` clears it, an absent key stays unchanged. A client that does not know a new field cannot wipe it.
2. **Unknown key:** rejected.
3. **Inactive field:** its stored value is kept and returned. Writing it is rejected.
4. **Changed rules** apply to the keys being written only. Old values are not checked again.
5. **Required** fields are checked on create and on every update through the record's form. A required field added later must be filled at the record's next edit. Status-only operations do not check custom fields.
6. **Options** are deactivated, never removed, so old values keep their label.

Errors: `400 CUSTOM_FIELD_VALUES_INVALID` with `details` listing each key and reason.

## API

| Operation                                                         | Access                       |
| ----------------------------------------------------------------- | ---------------------------- |
| `GET /tenant/custom-fields/options` entities and types            | `customFields.read` (branch) |
| `GET /tenant/custom-fields?entity=&status=` sorted by order       | `customFields.read` (branch) |
| `GET /tenant/custom-fields/{id}`                                  | `customFields.read` (branch) |
| `POST /tenant/custom-fields`                                      | `customFields.manage`        |
| `PUT /tenant/custom-fields/{id}` everything but key, type, entity | `customFields.manage`        |
| `PUT /tenant/custom-fields/{id}/status`                           | `customFields.manage`        |
| `PUT /tenant/custom-fields/order` all ids of one entity           | `customFields.manage`        |

Errors: `409 CUSTOM_FIELD_KEY_TAKEN`, `409 CUSTOM_FIELD_LIMIT`, `400 CUSTOM_FIELD_INVALID`, `400 CUSTOM_FIELD_ORDER_INVALID`. Another company's id gives `404`, like a missing one.

Employees and locations accept an optional `customFields` object on create and update, and return `customFields`. Without it, they behave as before.

Audit: `custom-field.created`, `.updated`, `.active`, `.inactive`, `.reordered`.

## Access

| Permission            | Starting roles       | Routes                                     |
| --------------------- | -------------------- | ------------------------------------------ |
| `customFields.read`   | All ten              | Reading, at any location                   |
| `customFields.manage` | Owner, Company Admin | Every change of a definition, company-wide |

Writing values needs the permission of the record (`employees.manage`, `locations.manage`), not `customFields.manage`.

Migration 0004 gives the starting roles of existing companies these permissions and creates the collection and its indexes. Custom roles and records are not changed.

## Not in this phase

Form builder, drafts and versions of forms, conditional visibility, unique values, filtering lists by custom fields, permissions per field (health data of customers, phase 5), the deferred types.
