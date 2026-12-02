# Phase 2c: Settings Core

Currency, time zone, tax and document numbers. POS and purchasing need them before phase 7, where the PRD placed settings. Code: `src/modules/settings`.

## Company settings

One record per company, defaults until the first save.

| Setting            | Default | Rule                                                                   |
| ------------------ | ------- | ---------------------------------------------------------------------- |
| `currency`         | none    | ISO 4217 code that the server's `Intl` knows. One currency per company |
| `timeZone`         | `UTC`   | IANA name. Days of reports and document dates use it                   |
| `pricesIncludeTax` | off     | On: entered prices contain tax. Off: tax is added on top               |
| `taxRounding`      | `line`  | `line` rounds every line, `document` rounds once per rate              |

Decimal places come from a fixed ISO 4217 table in `company-settings.ts`, not from `Intl`, which follows CLDR and gives 0 for PKR. Amounts will be integers in the smallest unit.

## Tax classes

A code, a name and one rate in basis points (1700 = 17 %), from 0 to 100 %. Codes are unique per company and cannot change. A class is deactivated, not deleted. At most one active class is the default; a unique partial index enforces it. Several taxes on one class are not supported (see Q-27 in DECISIONS).

Calculation (`domain/tax.ts`): integers only, rounding half away from zero. With included tax, net is rounded and tax is the rest, so net + tax always equals the price.

## Document numbers

Format per document type: `PREFIX-BRANCHCODE-000042`, or `PREFIX-000042` when counted for the whole company (Q-12). Prefixes are unique among a company's types. Changing a format never restarts a counter.

`DocumentNumberService.next(scope, type, location)` is for later modules. It must run inside the transaction that saves the document: the counter is a scoped `$inc` with upsert, so an aborted document gives its number back. Parallel sales at one branch therefore wait for each other on the counter, which is accepted for pharmacy volumes.

Types now: sale, sale return, order, purchase order, goods receipt, purchase return, stock transfer, stock adjustment. A type is added with its module.

## Access

| Permission        | Starting roles       | Routes                                                       |
| ----------------- | -------------------- | ------------------------------------------------------------ |
| `settings.read`   | All ten              | Reading, at any location, because cashiers need the currency |
| `settings.manage` | Owner, Company Admin | Every change, company-wide only                              |

Migration 0003 gives the starting roles of existing companies these permissions. Custom roles are not changed.

## Not in this phase

Yearly restart of numbers, several taxes per class, tax per branch, price and inventory settings, locking the currency once documents exist (phase 5 must add this before the first sale is stored).
