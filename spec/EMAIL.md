# Email

How MediFlow sends transactional email, how Resend is set up, and how to replace it. Resend is the first provider. Business code does not know which provider is used.

## 1. What is sent

| Template             | Sent by                                                                                    | Link                          | Expiry (from the stored token) |
| -------------------- | ------------------------------------------------------------------------------------------ | ----------------------------- | ------------------------------ |
| `verify-email`       | Registration, `POST /auth/email/verification`                                              | `/verify-email?token=…`       | 24 hours                       |
| `reset-password`     | `POST /auth/password/forgot`; `create-admin` (first Platform Super Admin sets a password)  | `/reset-password?token=…`     | 30 minutes                     |
| `tenant-invitation`  | `POST /tenant/invitations`; platform creating a pharmacy or re-inviting its admin          | `/invitations/accept?token=…` | 7 days                         |
| `already-registered` | Registration with an address that already has an account (so registration reveals nothing) | `/login`                      | none                           |

Links start with the **first entry of `CORS_ORIGINS`**, which must be the web app's origin. Tokens, their hashing and their expiry are unchanged (`src/core/security/one-time-token.ts` and the services). Emails never contain passwords.

## 2. Architecture

```
AccountService, InvitationService, TenantProvisioningService
        │  depend on
        ▼
Mailer  (src/core/contracts/mailer.ts)          ← contract: { to, template, token?, expiresAt? }
        │  implemented by
        ▼
EmailService  (infrastructure/messaging/mail/email.service.ts)
        │  renders templates/ (HTML + plain text), builds the link, logs, maps failures
        ▼
EmailProvider  (email-provider.ts)               ← adapter contract: send(OutgoingEmail) → result
        │  chosen once by email-provider.factory.ts from EMAIL_PROVIDER
        ├── ResendEmailProvider    providers/resend-email.provider.ts   (only file importing `resend`)
        ├── FileEmailProvider      providers/file-email.provider.ts     (development: writes .mail/)
        └── DisabledEmailProvider  providers/disabled-email.provider.ts (test default: sends nothing)
```

- **`Mailer`** is what business code injects. It is unchanged apart from the optional `expiresAt`, which only feeds the "expires in …" sentence.
- **`EmailService`** gives each message a random `reference` (UUID). It renders the template and calls the provider. An accepted message is logged as `Email <reference> (<template>) via <provider> accepted as <provider id>`. A failure is logged with the provider's error code and HTTP status, and the service then throws `EmailDeliveryError`. Its message is always `The email could not be sent`.
- **`EmailProvider`** returns `{ status: 'accepted', providerMessageId }` or `{ status: 'failed', code, retryable, statusCode? }`. `accepted` means the provider took the message, **not** that it reached the inbox. Adapters must not throw for provider errors, and must not pass on provider messages, which may repeat the recipient.
- **Logs** never contain the token, the link, the recipient address, the API key or the provider's error text.
- **Callers** already catch failures. They log `Sending "<template>" failed`, and the API answers the same as before. A failed email never changes an authentication response or weakens a check. Users can ask again: `POST /auth/email/verification`, forgot-password again, or a new invitation, which replaces the pending one.
- No queue or retry worker. Sending happens after the database transaction commits, as before.

### Templates

`templates/layout.ts` holds the shared branded layout. It is table-based with inline styles, a 560 px max width, a button and a copy-paste link, and uses the web app's colors. It also renders the plain-text version. `templates/transactional.ts` holds each template's subject, text and call to action. All values are HTML-escaped.

## 3. Configuration

Validated at start-up in `src/config/validation/env.schema.ts`. Invalid configuration stops the process with the variable names only. Values are never printed.

| Name             | Required                     | Rule                                                                                                                                                                    |
| ---------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMAIL_PROVIDER` | **production: yes**          | `resend`, `file` or `disabled`. Production accepts only a real provider (`resend`). Default: `file` in development, `disabled` in test. Any other value stops start-up. |
| `RESEND_API_KEY` | when `EMAIL_PROVIDER=resend` | Starts with `re_`. Server only: never put it in the frontend or in a `NEXT_PUBLIC_*` variable.                                                                          |
| `EMAIL_FROM`     | when `EMAIL_PROVIDER=resend` | `MediFlow <no-reply@mail.example.com>` or a bare address, on a domain verified in Resend.                                                                               |
| `EMAIL_REPLY_TO` | no                           | An address that receives replies, for example `support@example.com`.                                                                                                    |

## 4. Resend setup

1. Create a Resend account and open **Domains → Add domain**. Use a subdomain that only sends mail, for example `mail.example.com`, so the main domain's reputation and records stay separate.
2. Add the DNS records Resend shows, exactly as shown, at the DNS host of that domain. Typically:
   - **DKIM**: a `TXT` record (`resend._domainkey…`) with the public key.
   - **SPF / return path**: an `MX` and a `TXT` (`v=spf1 include:… ~all`) on the sending subdomain Resend names.
   - **DMARC** (recommended): `TXT` on `_dmarc.<your-domain>`, starting with `v=DMARC1; p=none;` and tightened later.
3. Wait until Resend shows the domain as **Verified**. DNS can take minutes to hours.
4. **API Keys → Create**: permission **Sending access**, limited to that domain. Copy it once into the host's secret manager.
5. Set `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM` (an address on the verified domain) and optionally `EMAIL_REPLY_TO`.

**A verified domain is required for normal production sending.** Without one, Resend only allows its shared test sender `onboarding@resend.dev`. That sender only delivers to the email address of your own Resend account. Invitations, verification and resets to anyone else are refused, and the backend logs them as `not accepted`.

### Render

In the Render dashboard, open the backend **Web Service → Environment** and add `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` and `EMAIL_REPLY_TO` as environment variables, or in a secret **Environment Group** linked to the service. Save and redeploy. If you use a `render.yaml` Blueprint, declare `RESEND_API_KEY` with `sync: false` so its value is entered in the dashboard and never committed. Do not add any of these variables to the frontend service.

## 5. Local testing

- **Default (no setup):** with `NODE_ENV=development` and no `EMAIL_PROVIDER`, each message is written to `.mail/<time>-<template>-<reference>.json` (Git-ignored). The file holds the subject, the HTML and the text, and the text includes the link. Open the HTML in a browser to see the layout.
- **Real sending from your machine:** in your own `.env.development`, set `EMAIL_PROVIDER=resend`, a key and `EMAIL_FROM`. Use a verified domain, or use `onboarding@resend.dev` and send only to your Resend account's address. Resend's test recipients `delivered@resend.dev` and `bounced@resend.dev` simulate outcomes without reaching a real inbox. Check the result under **Emails** in the Resend dashboard.
- **Automated tests** never call Resend. Unit tests (`test/unit/email.spec.ts`) pass a fake SDK. E2E tests replace `Mailer` with an in-memory outbox. The test default is `disabled`.

## 6. Adding or switching a provider

Example: Brevo. Nothing in auth, registration, password reset, invitations or the templates changes.

1. Install the provider's SDK, or use `fetch`.
2. Create `src/infrastructure/messaging/mail/providers/brevo-email.provider.ts` with a class extending `EmailProvider`:
   - set `name = 'brevo'`;
   - in `send(email)`, map `OutgoingEmail` (`to`, `subject`, `html`, `text`, `reference`, `category`) to the provider's API. Use `reference` as an idempotency key or custom header if the provider supports one;
   - return `accepted` with the provider's message id, or `failed` with `safeCode(<provider error code>)`, `retryable` (429, 5xx, network) and `statusCode`. Catch every exception. Never return or log the provider's message text.
3. In `src/config/validation/env.schema.ts`, add `'brevo'` to `EMAIL_PROVIDERS`, add its variables (for example `BREVO_API_KEY`, required when `EMAIL_PROVIDER` is `brevo`) and add them to `Env`.
4. Add them to `src/config/namespaces/email.config.ts`, for example `brevo: { apiKey: env.BREVO_API_KEY }`.
5. Add one entry to `ADAPTERS` in `email-provider.factory.ts`. The `Record` type makes the compiler insist on it.
6. Add adapter tests with a fake SDK, as in `test/unit/email.spec.ts`. Update `.env.example` and this file.
7. Switch with configuration only: set `EMAIL_PROVIDER=brevo` and its variables, and redeploy. Verify the sending domain with the new provider first.
