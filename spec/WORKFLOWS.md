# Workflows

## Built

**Register and start.** Register → email with a code → sign in → verify → create or choose a company.

**Log in.** Email and password → session with two HttpOnly cookies. The access token lasts 15 minutes and the session 7 days. Each refresh token works once; using it again ends the session.

**Every request.** Cookie → session valid? → user active? → company selected? → member of it? → company active? → permission? Only then the operation runs.

**Create a company.** Verified user → company, its starting roles, owner membership and audit entry are created together or not at all.

**Invite a person.** Choose email and roles → email with a secret token, valid for 7 days → the person signs in with the same, verified email → accepts → is a member. A new invitation replaces the pending one.

**Change or remove a member.** Allowed only within the limits in [ROLES.md](ROLES.md). It takes effect on the next request.

**Switch the company.** Choose → membership is checked → old access tokens stop working. Tabs that still show the old company cannot write to the new one.

**Suspend a company.** Platform Super Admin → status suspended → its members lose access at once. Reactivating restores it.

**Reset a password.** Request → email with a token, valid for 30 minutes → new password → all sessions end.

**Platform admin creates a pharmacy.** Name, short name and the admin's email → an empty company with its roles → invitation → the admin opens the link, creates an account or signs in, accepts → becomes Company Owner → creates branches → invites staff. Until then the invitation can be replaced, afterwards the platform cannot add anyone.

**First platform admin.** `pnpm admin:create` on the server → email with a link → the person sets a password.

**Custom fields.** Owner or Company Admin adds a field to employees or locations → it appears in their forms → values are checked and saved with the record. Deactivating hides the field from forms; stored values stay and are shown read-only. A required field added later is asked for at the record's next edit.

**Currency lock.** Choose the currency → enter the first price or cost → the currency is locked for good. A change of the currency and the first price at the same moment cannot both succeed.

**Catalog setup.** Units come with the company (add your own) → categories in up to three levels → brands → products.

**Product.** Save as draft with name and SKU → complete it: category, base unit, packaging levels with whole factors, prices, barcodes → activate. Edits name the version they started from; a newer version wins and the edit is refused with `VERSION_CONFLICT`. Deactivate when no longer sold; products are never deleted and barcodes stay with them. Levels used by documents (from phase 3c) keep their unit and factor.

**Opening stock.** Choose a location where you may adjust stock → add products by search or scan → per line: packaging level, whole quantity, batch number and expiry (or month and year), optional cost → post. The document gets an ADJ number, stock and movements are written in the same transaction, and the product's tracking and used levels become fixed. A repeated post of the same form returns the first document.

**Close a location.** Deactivating a branch or warehouse is refused while it holds stock; a deactivation and stock arriving at the same moment cannot both succeed.

**Find a product.** Scan a barcode or type an SKU → the product and its packaging level.

**Branch staff.** Invitation with roles per location → the person sees only those locations and their employees.

**Self-registration**, when switched on. Register → verify → create company → usable at once, or pending until the platform approves it.

## Later

The workflows of later modules (stock from phase 3c, purchasing, POS, returns, orders) are described in the product analysis, `docs/product/BUSINESS-WORKFLOWS.md`, outside this repository.
