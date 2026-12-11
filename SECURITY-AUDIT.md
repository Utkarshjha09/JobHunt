# JobHunt security audit

**11 December 2026 · Baseline `f6897ab` · Remediation in the local working tree**

## Executive summary

The highest-priority findings involved Google and password account linking, outbound requests to untrusted destinations, and document processing in a worker with database credentials. The patches bind Google sign-in to a verified provider identity, enforce destination checks at connection time, and move PDF, DOCX, and LaTeX processing to a constrained service with no network or application credentials.

This is a defensive source audit with local regression checks. Cloudflare’s planner identified eight units and 53 route registrations. The review covered the API and Expo client, database migrations, the Python worker and its provider integrations, and the Docker, Caddy, and deployment configuration. Cloudflare’s full independent reviewer workflow requires a separate read-only agent environment. The findings below use source evidence, and the verification section records the local checks and runtime gaps. [Cloudflare security audit skill](https://github.com/cloudflare/security-audit-skill)

## Trust boundaries

| Boundary | Assets and controls reviewed |
|---|---|
| Mobile app → API | Password and Google sign-in, token persistence, origin selection, app redirects, request limits |
| API → database and worker | Tenant-scoped reads and writes, task admission and ownership, revocable document links, Prisma migrations, Supabase row-level security |
| API and worker → providers | Google and Gmail grants, encrypted provider keys, mail recipients, AI routing, search, push notifications |
| Untrusted documents and web content → worker | Resume PDF and DOCX input, AI-generated LaTeX, career pages and redirects, browser automation and candidate disclosures |
| Deployment host → services | Published ports, proxy trust, container isolation, build inputs, backup permissions |

The assumed principals are a public visitor, a signed-in JobHunt user, and an external sender or website that can influence data JobHunt consumes. Configuration evidence comes from the checked-in deployment files. Supabase and Google dashboard settings, host firewall rules, service credentials, and deployed account data were outside the review.

## Findings and remediation

Severity indicates the priority of the baseline source defect. A change described as patched refers to the local source and configuration.

| ID | Severity | Baseline finding | Remediation |
|---|---|---|---|
| JH-01 | High | Google sign-in selected JobHunt accounts by email alone. Open password registration accepted self-asserted emails, allowing an existing password credential to retain access to an account later used through Google. | Require an explicit verified-email claim and bind the stable Google subject. A password account keeps its original sign-in method. Existing Google-only accounts bind on their next verified Google login. The migration revokes existing session tokens. See [account routes](server/src/routes/account.ts) and [migration](server/prisma/migrations/4_identity_binding/migration.sql). |
| JH-02 | High | Password registration treated an unverified email as proof of membership in an invite-only deployment, including allowlisted domains. | Require verified Google sign-up when an allowlist is configured. Existing password users can still sign in. See [account routes](server/src/routes/account.ts). |
| JH-03 | High | Career-discovery and browser destination checks were separate from the network connection. A cached DNS decision and browser request interception left the worker’s internal-network boundary unreliable. | Pin HTTPS and HTTP discovery connections to checked public addresses and retain origin identity for TLS. Recheck each redirect. Run automated application browsing through a pinned HTTPS proxy for supported ATS hosts. Discovery also bounds response size and read time. See [network guard](shadow/netguard.py), [browser proxy](shadow/browser_proxy.py), and [application flow](shadow/apply.py). |
| JH-04 | High | LaTeX compilation relied on source filtering within the credentialed worker. Untrusted document parsing also shared the worker process that handles all accounts’ jobs. | Run TeX and document parsing in a separate, unprivileged, network-isolated container with a read-only root, bounded scratch space, memory and process limits, and timed child processes. Pass bytes over a Unix socket. Remove the remote shell installer for Tectonic and pin the PDF parser. See [processor service](worker/compiler.py), [parser](worker/document_extract.py), and [production Compose](docker-compose.prod.yml). |
| JH-05 | Medium | Pending Gmail authorization could survive a disconnect or password change. The callback accepted a signed state without a durable single-use connection attempt or PKCE. | Bind the grant to a per-attempt PKCE verifier. Consume it transactionally when saving credentials. Clear pending authorization on disconnect and password change. Guard refresh writes against stale encrypted credentials. See [connection routes](server/src/routes/connections.ts), [Gmail integration](server/src/gmail.ts), and [worker sync](worker/gmail_sync.py). |
| JH-06 | Medium | Signed document links could remain valid briefly after the session generation changed. The mobile client stored a bearer independently of its server origin. | Check document ownership and the current session generation on redemption. Mark links and downloads as non-cacheable. Bind stored mobile bearer tokens to the canonical API origin, discard legacy unbound tokens, and reject API redirects. See [agent routes](server/src/routes/agent.ts) and [mobile API client](app/src/lib/api.ts). |
| JH-07 | Medium | Job descriptions and email classification could supply recipients for unattended delivery of candidate resumes. | Require a recipient explicitly saved by the user or selected in a manual send before unattended mail. Previously recorded addresses start unapproved. See [worker pipeline](worker/pipeline.py), [company routes](server/src/routes/data.ts), and [mail routes](server/src/routes/letters.ts). |
| JH-08 | Medium | A single account could accumulate expensive tasks at the API rate limit. Concurrent requests could also bypass the existing run deduplication check. | Serialize admission per account in PostgreSQL, cap pending and recent tasks, verify job ownership before queuing, and deduplicate pending runs, applications, and tailoring. Bound each worker drain cycle. See [task admission](server/src/taskQueue.ts), [agent routes](server/src/routes/agent.ts), and [worker loop](worker/__main__.py). |
| JH-09 | Medium | Default production proxy trust extended through the proxy chain. Authentication routes could share the global JWT-derived key policy. New passwords could exceed bcrypt’s effective input length. | Default to direct-client trust and configure one trusted hop for Caddy. Use IP keys for public credential routes. Enforce the bcrypt byte limit when setting new passwords and preserve existing password login compatibility. See [API configuration](server/src/index.ts), [auth middleware](server/src/auth.ts), and [account routes](server/src/routes/account.ts). |
| JH-10 | Low | Nightly backups inherited filesystem permissions and wrote directly to the final filename. A failing dump could replace the last successful backup for the day. | Create private temporary dumps and publish each final filename only after a successful dump. Restrict deployment directory permissions. Existing dumps require an operator permission check. See [production Compose](docker-compose.prod.yml) and [deployment script](scripts/deploy.sh). |

## Dependency scan

- The baseline npm audit returned **zero advisory entries** for the API and **six moderate package entries** for the app. The app now loads a bundled PNG generated from its existing logo geometry, removing the unused SVG parsing chain. A narrowly scoped override pins Expo’s build-time `minimatch` to 11.0.10 and covers a low-severity follow-up advisory. The final npm audit returned **zero advisory entries for both lockfiles**, including development dependencies. [minimatch amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249) · [minimatch escaping](https://github.com/advisories/GHSA-c859-jr93-m5j4) · [minimatch cache handling](https://github.com/advisories/GHSA-3924-r96c-gp9w) · [CSS structural delimiters](https://github.com/advisories/GHSA-4x64-245j-54h4) · [selector parsing](https://github.com/advisories/GHSA-2xp8-p559-r942) · [selector serialization](https://github.com/advisories/GHSA-9j36-46c5-8qff)
- The document image pins pypdf 7.3.1 and verifies the published wheel checksum before installation. This release includes the December 8 parser resource-limit fixes. The rest of the Python dependency set and operating-system image packages still need a resolved-image advisory scan. [pypdf 7.3.1 release](https://github.com/py-pdf/pypdf/releases/tag/7.3.1)

## Coverage and remaining verification

| Area | Review result or remaining condition |
|---|---|
| Tenant isolation and injection | The reviewed Prisma and worker SQL entry points use owner-scoped lookups and parameterized inputs. Checked-in migrations enable RLS and revoke public Supabase Data API access. Verify the effective grants and roles in the target Supabase project. |
| Session lifecycle | Account deletion and password change revoke database-checked sessions. Ordinary mobile sign-out clears the local session. A copied bearer can still remain valid until expiration or a version change. Google-only account deletion still uses email confirmation, which is weaker than fresh provider authentication. |
| Historical account collisions | Session revocation cannot determine who owns historical data already attached to a password account. Open password sign-up can still reserve an unverified email, while a later Google login is refused on that collision. Review known collisions before manually linking or recovering an account. Confirm the first-sign-in migration for existing Google-only accounts with a staging identity. |
| External services and data | Provider and DNS behavior, cloud egress policy, Gmail grant revocation at Google, Expo push access controls, and secret rotation were outside local verification. The per-account API budget leaves deployment-wide AI spending controls to the operator. |
| Application automation | Custom application domains and unsupported destinations fall back to manual application. The browser requires Chromium sandbox support from the host. ATS forms that require additional origins may also need manual completion. |
| Document processing | The processor handles PDF and DOCX extraction and LaTeX compilation. When compilation is unavailable, the tailored LaTeX source remains available. Only source bytes cross the service boundary, so resumes that rely on private local TeX assets need a supported package or manual compilation. |
| Backups and incident review | Confirm existing backup file modes, encryption and off-host retention, and perform a restore drill. The bounded secret-pattern scan matched no tracked files at the baseline. The live `.env` is ignored by Git. |

## Local verification

- API build and TypeScript check passed. Five Fastify tests passed for invite-only registration, Google identity verification and account separation, document-link revocation, and Gmail PKCE setup.
- The worker compiled successfully and all three Python tests passed. The tests covered mixed public and private DNS results, preservation of HTTP and TLS origin identity when pinning, and normal DOCX extraction.
- Expo type-checking, lint, and fingerprint generation passed after the dependency changes.
- Both Compose configurations passed validation. The document image built successfully and compiled and parsed synthetic LaTeX, PDF, and DOCX under the configured isolation limits and with no network interface beyond loopback.
- All Prisma migrations applied to disposable PostgreSQL 17. The migration increased a synthetic account’s token version, left an existing inferred recipient unapproved, and created the task-admission index. All runtime checks used local fixtures.

## Rollout implications

Apply the Prisma migration and rebuild the API, worker and document-processor images together. The migration invalidates existing sessions. Updated mobile builds also discard older stored tokens that lack an origin. Users will sign in again and will need to confirm previously inferred email recipients before unattended delivery. Check the currently running environment for previous account-linking incidents or credential exposure before treating the findings as closed in production.

## Production verification and follow-up fixes (11 December 2026)

The remediation was built and tested on the production host under a separate Compose project before release,
using the real resume profiles, uploaded documents and live ATS pages. Four defects in the remediation would have
broken production and were fixed before deployment:

| Area | Defect found in testing | Fix |
|---|---|---|
| Deployment (JH-10) | `umask 077` during extraction made every source file owner-only, so the non-root worker and document-processor containers could not read their own code (`Permission denied`, crash loop). | Keep `~/shadow` at 700 and `.env` at 600, without the umask on extracted code. See [deployment script](scripts/deploy.sh). |
| Document processing (JH-04) | `-halt-on-error` stopped at the first TeX error, so an AI-generated resume with a minor recoverable slip (`\vert` outside math) produced no PDF, which also blocks automatic application. | Compile in nonstopmode without halting, still bounded by the per-run timeout, isolation and size limits. See [processor service](worker/compiler.py). |
| Application automation (JH-03) | `chromium_sandbox=True` cannot start under Docker's default seccomp profile, so every application fell back to manual review. The proxy also blocked the ATS's own asset hosts (e.g. `job-boards.cdn.greenhouse.io`). | Chromium's sandbox stays off (as in the baseline); isolation is the non-root container plus the CONNECT proxy, which now allows the ATS's own registrable domains (`greenhouse.io`, `lever.co`, `ashbyhq.com`, `ashbyprd.com`) and nothing else. A blocked captcha request now counts as a captcha, so such forms go to manual review without a submit attempt. See [browser proxy](shadow/browser_proxy.py) and [application flow](shadow/apply.py). |
| Mail delivery (JH-07) | The new catch-all returned "Check Gmail Sent before retrying" even when Gmail was not connected and nothing was sent. | Check the Gmail connection and server configuration before sending and return a clear message. See [mail routes](server/src/routes/letters.ts). |

Verified on the live deployment after release:

- All five migrations applied, including `4_identity_binding`. Every session was revoked as intended; Google subjects bind on each user's next Google sign-in.
- `/health` returns ok. With one trusted proxy hop, the API logs the forwarded client address rather than Caddy's.
- The real resume profile compiles to a PDF in about 1 second in the network-isolated processor; uploaded PDF resumes extract 4–7 KB of text.
- Discovery reaches public career pages and ATS APIs; `169.254.169.254` and `server:4000` are refused.
- Greenhouse, Lever and Ashby application forms render through the proxy with their fields and file inputs; only captcha, analytics and third-party logo hosts are blocked.
- `~/shadow` is 700, `.env` 600, and all backup dumps 600 (the pre-existing dump was corrected).
- Server security tests (5) and worker security tests (3) pass; app type-check and lint pass.
