# SHADOW Jobs

Open the app in the morning and see what the agent did overnight: which roles it applied to and through
which platform, how many emails went to HR and came back, where you stand with each company, and what
interviews, tests, quizzes and classes are coming up, each with a prep plan and a priority.

```
 ┌──────────────┐  HTTPS/JSON   ┌───────────────────┐      ┌────────────┐
 │  app/        │ ────────────► │ server/  Node.js  │ ───► │  Postgres  │
 │  Expo (TS)   │ ◄──────────── │ Fastify + Prisma  │      └─────▲──────┘
 │  Android APK │   push        │ accounts, Gmail   │            │ same tables
 └──────▲───────┘               │ OAuth, dashboard, │      ┌─────┴──────────────┐
        │                       │ send to HR        │      │ worker/  Python     │
        │  Expo push service    └───────────────────┘      │ every hour per user:│
        └───────────────────────────────────────────────── │ find jobs → score → │
                                                           │ tailor LaTeX → apply│
                                                           │ read Gmail → events │
                                                           │ prep plans, alerts  │
                                                           └─────────────────────┘
```

| Folder | What it is |
|---|---|
| `app/` | Mobile app: Expo SDK 58, TypeScript, Expo Router. Today, Companies, Schedule, Mail and More tabs. |
| `server/` | REST API in Node.js + TypeScript. Accounts, settings, Gmail sign-in, dashboard data, cover letters, email to HR. `server/prisma/schema.prisma` defines the database. |
| `worker/` | Python agent. Runs every hour for each user, and immediately when the app asks ("Run now", add company, tailor, apply, write cover letter). |
| `shadow/` | The job-finding, matching, resume-tailoring and form-filling code the worker uses. |

## How each platform is handled

| Platform | How |
|---|---|
| Company career pages (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, plain careers pages) | The agent finds every role, matches your resumes, tailors one, and fills the form. It submits by itself on Greenhouse, Lever and Ashby when **Submit automatically** is on and there's no captcha or unanswered required question. Otherwise the role goes to **Needs you**. |
| Google Jobs | Searched once a day per resume profile (needs a SerpApi key). Results that link to a company form are applied to as above. The rest go to **Needs you** with the link. |
| HR email addresses in postings | With **Email HR automatically** on, it sends your default cover letter + tailored PDF from your Gmail. |
| LinkedIn, Naukri, Indeed, Glassdoor, Wellfound, Internshala | Tracked from their emails in your Gmail: applications, recruiter messages, rejections. **Not auto-applied.** They have no API for this, their terms forbid bots, and they restrict accounts that use them. SHADOW never asks for those passwords. Applications you make there show up automatically from their confirmation emails, or tap "I applied myself". |
| Unstop, HackerEarth, HackerRank, GradPartner, assessment portals | Tests, quizzes, hackathons and classes are picked up from email onto the Schedule, with reminders and a prep plan. |

## 0. Set it all up from nothing (new PC, or after deleting this folder)

Follow this from top to bottom. Each step links to the section with the details.

### 0.1 Before you delete anything: what lives where

| Thing | Where it lives | If you lose it |
|---|---|---|
| **The code** (this folder) | Only on your PC, unless you push it to Git | **Gone for good**, including the app. The server only has a copy of `server/`, `worker/`, `shadow/`. **Push it to a private GitHub repo** (below). |
| **`.env`** (all keys and secrets) | Your PC, and a copy on the server at `~/shadow/.env` | Get it back from the server: `scp -i ~/.ssh/<name>.pem ubuntu@<SERVER-IP>:shadow/.env .env`. Keep a copy in a password manager too. |
| **`JWT_SECRET`, `ENCRYPTION_KEY`** (inside `.env`) | `.env` | New values sign everyone out, and stored Gmail connections and AI keys can no longer be read: every user must reconnect Gmail. **Reuse the old values.** |
| **SSH key** (`<name>.pem`) | `C:\Users\<you>\.ssh\` | Lightsail → Account → SSH keys → download it again (the region's default key), or use browser SSH in Lightsail. |
| **User data** (accounts, jobs, emails, companies) | Supabase | Safe. Nightly dumps are also on the server in `~/shadow/backups`. |
| **App signing key** | Your Expo account (EAS stores it) | Safe while you build from the same Expo account, so new APKs install over the old app. |

Save the code to a private GitHub repo once (Git Bash, in this folder). The `.gitignore` here already keeps out
`.env`, keys (`*.pem`), `node_modules`, build output, backups and editor folders:

```bash
git init -b main
git add .
git status            # check: no .env, no .pem, no node_modules in the list
git commit -m "SHADOW Jobs"
# GitHub → New repository → Private → no README/.gitignore (this folder has them) → copy its URL, then:
git remote add origin https://github.com/<you>/shadow-jobs.git
git push -u origin main
```

If GitHub asks you to sign in, use the browser window it opens. Never commit `.env`: if it is ever pushed by
mistake, change every key in it (database password, Google secret, AI keys, `JWT_SECRET`), because deleting the
file later does not remove it from the history.

### 0.2 Accounts you need

| Service | What it's for | Cost |
|---|---|---|
| [GitHub](https://github.com) | Keeps the code safe | Free (private repo) |
| [Supabase](https://supabase.com) | Database, and "Continue with Google" sign-in | Free plan |
| [Google Cloud Console](https://console.cloud.google.com) | Google sign-in client, Gmail access | Free |
| [Google AI Studio](https://aistudio.google.com) | Gemini API key: the AI that reads resumes, scores jobs, writes letters | Free tier with daily limits; very cheap with billing on |
| [SerpApi](https://serpapi.com) | Google Jobs search (jobs from LinkedIn, Naukri, Indeed and others) | Free plan ~100 searches/month |
| [AWS Lightsail](https://lightsail.aws.amazon.com) | The server that runs all day | ~$12/month (2 GB plan) |
| [Expo](https://expo.dev) | Builds the Android APK in the cloud | Free plan |
| Optional: [OpenRouter](https://openrouter.ai), [OpenAI](https://platform.openai.com) | Backup AI if Gemini is down | Pay as you go |

### 0.3 Tools on your PC

- **Git for Windows** (includes **Git Bash**, used for the deploy scripts): [git-scm.com](https://git-scm.com)
- **Node.js 22 LTS**: [nodejs.org](https://nodejs.org)
- **VS Code** (optional): [code.visualstudio.com](https://code.visualstudio.com)
- **Docker Desktop**: only if you want to run the server on your PC for testing. The real server builds everything itself.

Get the code back:

```bash
git clone https://github.com/<you>/shadow-jobs.git "SHADOW Agent"
cd "SHADOW Agent"
cp .env.example .env          # or restore your saved .env and skip 0.4
cd app && npm install && cd ..
```

### 0.4 Fill in `.env`: where each value comes from

| Setting | Where to get it |
|---|---|
| `JWT_SECRET`, `ENCRYPTION_KEY` | Reuse your old ones (see 0.1). Only for a brand-new setup, generate each with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `DATABASE_URL`, `DIRECT_URL` | Supabase → your project → **Connect** → **Transaction pooler** string into `DATABASE_URL`, **Session pooler** string into `DIRECT_URL`. Put in your database password and keep the endings shown in `.env.example`. Forgot the password? Supabase → Database → Settings → **Reset database password**, then update both lines. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Supabase → Project Settings → **API Keys** (`https://<PROJECT-REF>.supabase.co` and `sb_publishable_...`) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud → Google Auth Platform → **Clients** → your Gmail client (see [section 2](#connect-gmail)). Open it to copy the ID; the secret is shown there too (or add a new secret). |
| `DOMAIN`, `PUBLIC_URL` | Your server's address (see [Step 2](#step-2-choose-the-servers-address)): `DOMAIN=api.203-0-113-10.sslip.io`, `PUBLIC_URL=https://api.203-0-113-10.sslip.io` |
| `OPENROUTER_FREE_ONLY` | `false` |
| `SHARED_LLM_PROVIDER`, `SHARED_LLM_MODEL`, `SHARED_LLM_API_KEY` | `gemini`, `gemini-3.5-flash`, and the key from Google AI Studio → **Get API key** → **Create API key** |
| `SHARED_GEMINI_API_KEY`, `SHARED_GEMINI_MODEL` | The same Gemini key and model (or leave the key blank) |
| `SHARED_OPENROUTER_API_KEY`, `SHARED_OPENAI_API_KEY` | Optional backups: openrouter.ai/keys, platform.openai.com/api-keys (OpenAI needs credits) |
| `SHARED_SERPAPI_KEY` | serpapi.com → sign in → **Dashboard** → Your Private API Key |
| `ALLOW_SIGNUPS`, `SIGNUP_ALLOWLIST` | Who may create accounts. A nonempty allowlist requires verified Google sign-in for new accounts. Existing password users can still sign in with their password. |

Every key in `.env` is private. Never paste them into chat, Git or screenshots.

### 0.5 Set up the services (only for a brand-new setup)

If Supabase, Google Cloud and the server still exist, skip to 0.6.

1. **Supabase**: create a project in the region closest to you. The server creates all tables on its first start.
2. **Google Cloud**: follow [section 2](#2-google-sign-in-and-gmail-one-time-for-the-server-owner): sign-in client for Supabase, then
   Gmail API, scopes, test users and the Gmail client.
3. **Server**: follow [1b](#1b-deploy-to-aws-lightsail-runs-all-day-with-https), Steps 1–3: create the Lightsail instance, static IP,
   firewall, SSH key, then run `scripts/server-setup.sh` once.

### 0.6 Deploy the server

```bash
sh scripts/deploy.sh <SERVER-IP> ~/.ssh/<name>.pem
```

Then run the checks in [Step 5](#step-5-check-it-works): `https://<DOMAIN>/health` must show `{"ok":true,"sharedAi":true}`.

### 0.7 Build and install the app

1. In `app/app.json` set `extra.apiUrl` to `https://<DOMAIN>`.
2. Build, from the **same Expo account** as before (so the APK installs over the old app):
   ```bash
   cd app
   npx eas-cli@latest login
   npx eas-cli@latest build -p android --profile preview
   ```
3. Open the link EAS prints on your phone, download the APK, install. Details: [section 3](#3-build-the-android-apk-in-the-cloud-expo-eas).

### 0.8 Use it

[Section 4](#4-first-use-each-person): sign in with Google, upload your resume, connect Gmail, add companies.

### 0.9 Everyday workflow after a change

| You changed | Do this |
|---|---|
| `server/`, `worker/`, `shadow/` or `.env` | `sh scripts/deploy.sh <SERVER-IP> ~/.ssh/<name>.pem`. The app needs no rebuild. Check nothing is running first: a deploy restarts the worker and stops any resume upload or apply in progress. |
| `app/` (screens, text, app.json) | `cd app && npx tsc --noEmit && npx expo lint`, then build a new APK (0.7) and install it over the old one. |
| Both | Deploy the server first, then build the app. |
| Before you finish for the day | `git add . && git commit -m "what changed" && git push` |

### 0.10 Common situations

| Situation | What to do |
|---|---|
| New PC, server still running | 0.3 (clone) → restore `.env` (from the server or your password manager) → put the SSH key in `~/.ssh/`. Done. |
| Server deleted or broken | New Lightsail instance (1b Steps 1–3) → update `DOMAIN`/`PUBLIC_URL` if the IP changed, and the Gmail redirect URI and Supabase Site URL to match → deploy → if the address changed, rebuild the app. Data is safe in Supabase. |
| Everything lost except accounts | 0.3 → 0.4 (new Supabase password, new Gemini/SerpApi keys if needed) → 0.6 → 0.7 |
| Gmail shows disconnected after 7 days | Your Google app is still in **Testing**. Google Auth Platform → **Audience** → **Publish app**. |

## 1. Run the backend

You need Docker and a free [Supabase](https://supabase.com) project (the database). On your PC it runs on your network;
on a cloud server it runs all day.

```powershell
copy .env.example .env
# Fill in JWT_SECRET and ENCRYPTION_KEY. Generate each with:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# Supabase -> your project -> Connect: paste the Transaction pooler string into DATABASE_URL
# and the Session pooler string into DIRECT_URL (see the notes in .env.example).
docker compose up -d --build
```

The server creates the tables in Supabase on first start.

The API is then on port 4000 (`/health` returns `{"ok":true}`). The worker container includes headless Chromium
for forms. Compose also starts a network-isolated document processor for PDF and DOCX uploads and LaTeX compilation.

**The server must stay on for the hourly runs.** If it runs on your laptop, nothing happens while the laptop sleeps.

### Connecting the phone to a server on your PC (testing only)

1. Find your PC's Wi-Fi address: `ipconfig` → **Wi-Fi** → IPv4 address (e.g. `192.168.1.20`). It changes when you
   change networks.
2. Allow port 4000 through the Windows firewall once (PowerShell **as Administrator**):
   `New-NetFirewallRule -DisplayName "Shadow Agent server" -Direction Inbound -Protocol TCP -LocalPort 4000 -Action Allow -Profile Any`
3. Phone on the **same Wi-Fi** → app sign-in screen → **Change server** → `http://<PC-IP>:4000`.
4. Check from the PC first: `curl http://<PC-IP>:4000/health` must print `{"ok":true,...}`.

Google sign-in and Gmail need https, so they only work once the server is deployed (next section).
After changing code, rebuild: `docker compose up -d --build` (a plain start reuses the old images).

## 1b. Deploy to AWS Lightsail (runs all day, with HTTPS)

What runs on the server: `server` (API), `worker` (agent + headless Chrome), `compiler` (isolated document processing), `caddy` (HTTPS certificate,
the only thing open to the internet) and `backup` (nightly database dump). The database stays on Supabase.
Measured need: ~0.6 GB RAM idle, ~1.5 GB peak, ~10 GB disk.

### Step 1: Create the server (Lightsail console)

1. [lightsail.aws.amazon.com](https://lightsail.aws.amazon.com) → **Create instance**.
   - Region: the one closest to your Supabase project (new AWS accounts on the free plan may be limited to one region).
   - Platform **Linux operating system** (not "Linux apps") → blueprint **Ubuntu 24.04 LTS**.
   - Plan: General purpose, **Dual-stack**, **$12: 2 GB RAM, 2 vCPU, 60 GB SSD**. ($5 / $7 plans are too small:
     Chrome and the builds crash.)
   - Name `shadow-server` → **Create instance**. Leave automatic snapshots off (they cost extra).
2. **Static IP**: instance → **Networking** → **Attach static IP** → create and attach. Use this IP from now on
   (the default one changes when the server restarts).
3. **Firewall** (instance → Networking → IPv4 Firewall). You need exactly these three rules:

   | Application | Port | Source | Why |
   |---|---|---|---|
   | HTTP | 80 | Anywhere IPv4 + Anywhere IPv6 | Let's Encrypt issues/renews the certificate; Caddy redirects to https |
   | HTTPS | 443 | Anywhere IPv4 + Anywhere IPv6 | The app and its users |
   | SSH | 22 | Anywhere IPv4 + Anywhere IPv6, Lightsail browser SSH on | You, to manage the server. Safe: login needs your key file |

   Never open 4000 or 5432; the API and database are only reachable inside the server.
4. **SSH key**: Lightsail → **Account → SSH keys** → download the default key for your region. Save it as
   `C:\Users\<you>\.ssh\<name>.pem`. **Keep it private**: never put it in this folder, Git, chat or email. If it
   leaks, create a new key in Lightsail and delete the old one.

### Step 2: Choose the server's address

Caddy needs a domain name to get the https certificate.
- **Your own domain** (recommended; Google requires one for Gmail in production): add a DNS **A record**
  `api.yourdomain.com` → the static IP.
- **No domain yet**: use the free `sslip.io` name, which points at the IP written inside it:
  IP `203.0.113.10` → `api.203-0-113-10.sslip.io`. Some college/office networks block sslip.io, so test from
  mobile data if it doesn't open on your Wi-Fi.

Then in `.env`:
```
DOMAIN=api.yourdomain.com
PUBLIC_URL=https://api.yourdomain.com
SIGNUP_ALLOWLIST=you@gmail.com        # optional: who may create accounts
```

### Step 3: One-time server setup (Git Bash, in this folder)

```bash
KEY=~/.ssh/<name>.pem
scp -i $KEY scripts/server-setup.sh ubuntu@<SERVER-IP>:~
ssh -i $KEY ubuntu@<SERVER-IP> "sh server-setup.sh"
```

`scripts/server-setup.sh` installs Docker, adds 2 GB swap, installs all security updates (and keeps installing them
automatically), and hardens SSH: key-only login, no root login, 3 tries per connection, and **fail2ban** bans an IP
for an hour after 5 failed logins.

### Step 4: Deploy (and again after every code change)

```bash
sh scripts/deploy.sh <SERVER-IP> ~/.ssh/<name>.pem
```

`scripts/deploy.sh`:
1. refuses to run unless `DOMAIN` and an https `PUBLIC_URL` are set in `.env`;
2. uploads only the backend (`server/`, `worker/`, `shadow/`, `Caddyfile`, `docker-compose.prod.yml`, `.env`;
   no `node_modules`, no app, no keys) to `~/shadow` on the server and locks `.env` to your user;
3. starts the build **on the server in the background**, so a dropped connection can't stop it, and watches it,
   reconnecting if needed (first build 10–15 minutes; later ones are faster);
4. shows the container status. Database migrations run automatically when the server starts.

### Step 5: Check it works

| Check | How | Expected |
|---|---|---|
| Server answers over https | open `https://<DOMAIN>/health` (phone on mobile data, or any browser) | `{"ok":true,...}` |
| Containers healthy | `ssh -i $KEY ubuntu@<SERVER-IP> "cd shadow && docker compose -f docker-compose.prod.yml ps"` | server `healthy`, worker `healthy`, caddy and backup `Up` |
| Logs | add `logs --tail 50 server` (or `worker`, `caddy`) to the command above | no errors; caddy says `certificate obtained successfully` |
| Data is protected | `curl -i https://<DOMAIN>/connections` | `401` (needs a login) |

### Step 6: Point the app at the server

- Now: app sign-in screen → **Change server** → `https://<DOMAIN>`.
- For the next build: in `app/app.json` set `extra.apiUrl` to `https://<DOMAIN>` and
  `expo-build-properties` → `android.usesCleartextTraffic` to `false`, so nobody has to change the server.

### Running the server

| Task | Command (`S="ssh -i ~/.ssh/<name>.pem ubuntu@<SERVER-IP>"`) |
|---|---|
| Status | `$S "cd shadow && docker compose -f docker-compose.prod.yml ps"` |
| Live logs | `$S "cd shadow && docker compose -f docker-compose.prod.yml logs -f --tail 100"` |
| Restart | `$S "cd shadow && docker compose -f docker-compose.prod.yml restart"` |
| Last deploy's build log | `$S "tail -50 shadow/deploy.log"` |
| Memory / disk | `$S "free -h; df -h /"` |
| Banned IPs | `$S "sudo fail2ban-client status sshd"` |
| Backups | nightly dumps in `~/shadow/backups` (14 kept). Copy them off the server now and then: `scp -i ~/.ssh/<name>.pem "ubuntu@<SERVER-IP>:shadow/backups/*" .` |

**If something goes wrong**

| Symptom | Cause / fix |
|---|---|
| `ssh: connect ... timed out` | SSH rule removed or restricted to an old IP → fix the firewall rule. Browser SSH in Lightsail still works. |
| `Permission denied (publickey)` | Wrong key file, or the key is for another region. Use the key the instance was created with. |
| `/health` doesn't open but containers are up | Port 443 missing from the firewall, DNS doesn't point at the static IP yet, or your network blocks the domain (try mobile data). |
| caddy log: `challenge failed` | Port 80 closed, or the domain doesn't resolve to the static IP. |
| Deploy fails with `JavaScript heap out of memory` | The build ran short of memory. `deploy.sh` already builds one image at a time and the server image raises Node's limit; check swap is on (`free -h` shows 2 GB swap). |
| worker restarting, `Killed` in logs | Out of memory → Lightsail snapshot → create a 4 GB instance from it. |
| App: "Can't reach the server" | Wrong address on the sign-in screen (must be `https://<DOMAIN>`, no port). |

## 2. Google sign-in and Gmail (one-time, for the server owner)

Two separate things use Google:

| | What it does | Set up in |
|---|---|---|
| **Continue with Google** (sign-in) | Identifies the user. Runs through **Supabase Auth**. | Supabase dashboard |
| **Connect Gmail** (More → Connections) | Lets the agent read job mail and send cover letters. | Your own Google OAuth client in `.env` |

### Continue with Google (Supabase Auth)

1. Supabase → **Authentication → Sign In / Providers → Google** → **Enabled**, paste your Google client ID and
   secret → Save.
2. Supabase → **Authentication → URL Configuration → Site URL** → `https://<DOMAIN>` (your server). Supabase sends the
   browser back to `https://<DOMAIN>/auth/google/return`, which opens the app; no app address is needed in Redirect URLs.
3. Google Cloud → your OAuth client → **Authorized redirect URIs** → add
   `https://<PROJECT-REF>.supabase.co/auth/v1/callback`.
4. `.env`: `SUPABASE_URL=https://<PROJECT-REF>.supabase.co` and `SUPABASE_PUBLISHABLE_KEY=sb_publishable_...`
   (Supabase → Project Settings → API Keys). Both are public values; they stay on the server.

The app makes a one-time PKCE secret, Supabase returns a one-time code, and the server swaps them and only accepts a
**verified Google identity** before issuing its own login token.

### Connect Gmail

LinkedIn, Naukri, Indeed, Internshala and the other portals are tracked **from their emails in Gmail**, so they
show nothing until Gmail is connected.

1. [Google Cloud Console](https://console.cloud.google.com) → the same project as your sign-in client →
   **APIs & Services → Library** → enable **Gmail API**.
2. **OAuth consent screen** (Google Auth Platform): External. Add scopes `gmail.readonly` and `gmail.send`. Add each
   person who will use the app as a **test user** (up to 100). In Testing, Google disconnects Gmail every 7 days:
   **Audience → Publish app** stops that and lets anyone connect (they see an "unverified app" warning first).
3. Your OAuth client (type **Web application**) → Authorized redirect URI: `https://<DOMAIN>/oauth/google/callback`.
4. Put the client ID and secret in `.env` (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`) and redeploy
   (`sh scripts/deploy.sh ...`, or `docker compose up -d` on your PC).
5. In the app: **More → Connections → Connect Gmail**, then **Turn on** each portal you use.

Google only accepts an https address (or localhost), so this works once the server is deployed. Opening the app to
more than 100 people requires Google's verification of the Gmail scopes, which needs a domain you own.

## 3. Build the Android APK in the cloud (Expo EAS)

```powershell
cd app
npx eas-cli@latest login
npx eas-cli@latest init                       # links the app to your Expo account (needed for push)
npx eas-cli@latest build -p android --profile preview
```

When the build finishes, EAS gives you a link and QR code to download the `.apk`. Open it on your phone to install.

- Set the default server address in `app/app.json` → `extra.apiUrl` before building. Anyone can also change it on the sign-in screen.
- **Push notifications** on a standalone APK need Firebase: create a Firebase project with Android package
  `com.shadowjobs.app`, download `google-services.json` into `app/`, add `"googleServicesFile": "./google-services.json"`
  under `android` in `app.json`, and upload the Firebase service-account key with `npx eas-cli credentials`
  (Android → Google Service Account → FCM V1). Push does not work in Expo Go on Android.
- Day-to-day development: `npx expo start` in `app/`, plus a development build (`--profile development`).

## 4. First use (each person)

1. Create an account in the app.
2. **Profile → Settings**: fill in your details, choose auto-submit / auto-email. The AI is included if the server owner set `SHARED_LLM_*` in `.env` (see below); otherwise pick a provider (OpenRouter, Claude, ChatGPT or Gemini) and paste your key.
3. **Profile → Resumes → + Add a resume**: **Choose file** (PDF, Word or LaTeX); the AI fills in the LaTeX and the job
   titles it fits. Check them and **Save**. One resume per job profile.
4. **Profile → Connections**: connect Gmail (the inbox where your job mail arrives) and turn on the portals you use.
5. **Profile → Cover letters**: edit the default HR letter, or have AI draft one, and mark your default ★.
6. **Companies**: add the companies you want. Each is searched right away and then every hour.

## What runs when

| When | What |
|---|---|
| Every hour | Search watched companies → score new roles → tailor + apply (up to your daily limit) → read new Gmail → update company stages → schedule events → write prep plans → push "Applied to N (Greenhouse 3, Lever 1)". |
| Every 5 minutes | Reminder 1 hour before each interview, test or class. |
| Your morning hour | Digest: applied in the last 24 h by platform, HR replies, today's schedule. |
| Once a day | Google Jobs search (if set up). |

## One AI key for all users

Set these in `.env`, then deploy (`sh scripts/deploy.sh <SERVER-IP> ~/.ssh/<name>.pem`; on your PC `docker compose up -d --build`):

```
OPENROUTER_FREE_ONLY=false            # true = free models only: slow, and often no answer
SHARED_LLM_PROVIDER=gemini            # openrouter | anthropic | openai | gemini
SHARED_LLM_MODEL=gemini-3.5-flash
SHARED_LLM_API_KEY=...
SHARED_SERPAPI_KEY=...                # optional, Google Jobs for everyone
```

New users then skip the AI step at sign-up, and the agent runs for everyone on your key. The key stays on the server and is
never sent to the app. Anyone can still add their own key in Settings, and it takes priority. You pay for every user's usage,
so only give the server address to people you trust, and set a spending limit in your provider's dashboard.
