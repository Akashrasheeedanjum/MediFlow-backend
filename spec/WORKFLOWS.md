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

## Next, not built

**Platform admin creates a pharmacy** (waits for a decision, see [DECISIONS.md](DECISIONS.md)). Enter company and the admin's email → company with its roles is created → invitation to the admin → the admin accepts and becomes owner → creates branches → invites staff.

**Branches.** Company Owner or Admin creates branches and warehouses → assigns managers and staff → staff see only their branches.

The workflows of later modules (stock, purchasing, POS, returns, orders) are described in the product analysis, `docs/product/BUSINESS-WORKFLOWS.md`, outside this repository.
