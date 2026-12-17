# WhatsApp Automation — Class Group Builder (shareable link)

A web app you can **host once and share as a link**. A professor opens the link, scans a WhatsApp QR code, types the course group name, pastes the students' phone numbers, and the app creates the WhatsApp group on **their own account**. The professor installs nothing.

> **تطبيق ويب تنشره مرة واحدة ثم ترسل رابطه للأساتذة.** يفتح الأستاذ الرابط، يمسح رمز QR، يكتب اسم المجموعة، يلصق أرقام الطلاب، فتُنشأ المجموعة على حسابه تلقائيًا بدون تثبيت أي برنامج. (التعليمات العربية في آخر الملف.)

- Each visitor gets **their own isolated WhatsApp session** (their own Chromium and QR code).
- The session is **destroyed and the account unlinked** when the group is created, when the professor presses **Finish & Disconnect**, when the tab is closed, or after inactivity.
- Nothing is saved on the server: no login files, no phone numbers in logs.
- Mandatory **consent checkbox**, Egyptian number normaliser (`01…` → `201…@c.us`), batch adding with 1–2 s random pauses, and a detailed result table.

---

## 1. Run it locally (port 3001)

Needs [Node.js 18+](https://nodejs.org) (LTS).

```bash
git clone https://github.com/MRxAlc0h0lic/whatsapp-automation.git
cd whatsapp-automation
npm install      # also downloads Chrome for Puppeteer
npm start        # http://localhost:3001
```

Or just double-click **`start.bat`** (Windows) / run **`./start.sh`** (macOS, Linux): it installs what is missing, starts the app and opens <http://localhost:3001>.

Port 3001 is the default so it does not clash with a service on 3000. Change it with `PORT`:
`PORT=3002 npm start` (PowerShell: `$env:PORT=3002; npm start`).

## 2. Get a live link for the professors (deploy in ~2 minutes)

GitHub Pages cannot run this app (it needs a server and Chromium), so it is deployed from the included **Dockerfile**.

### Option A — Render

1. Push this repo to GitHub (already done if you are reading this there).
2. On <https://render.com>: **New → Blueprint** → select this repository → **Apply**. Render reads `render.yaml`.
3. Wait for the first build (about 5–10 minutes). Your link looks like `https://whatsapp-automation-xxxx.onrender.com`.
4. **Send that link to the professors.**

### Option B — Railway

1. On <https://railway.com>: **New Project → Deploy from GitHub repo** → pick this repository. Railway reads `railway.json` and builds the Dockerfile.
2. Open the service → **Settings → Networking → Generate Domain**. That `https://…up.railway.app` address is the link to share.
3. Optionally add variables under **Variables** (`MAX_SESSIONS`, `ACCESS_CODE`, see below).

### Plan size matters

Every connected professor runs a Chromium browser that needs roughly **300–500 MB of RAM**. `MAX_SESSIONS` limits how many can be connected at once; extra visitors see "server busy, try again in a few minutes".

| Hosting RAM | Suggested `MAX_SESSIONS` |
|---|---|
| 512 MB (Render free) | `1` (set in `render.yaml`) |
| 1 GB | `2` |
| 2 GB | `3–4` |

Free plans change over time and may put the app to sleep when nobody uses it (the first visit then takes about a minute). Check each provider's current pricing and limits. The first QR code can take up to a minute to appear.

### Keep strangers out (recommended)

A public link can be opened by anyone. Set the environment variable **`ACCESS_CODE`** (Render: *Environment*, Railway: *Variables*) and tell the professors the code along with the link; they enter it before connecting.

## 3. How a professor uses it

1. Open the link and press **Connect WhatsApp**. A QR code appears (up to a minute).
2. On the phone: WhatsApp → **Linked devices → Link a device** → scan.
3. Type the group name, paste the numbers (or upload a `.txt` / `.csv`), tick the consent box, press **Create Group & Add Students**.
4. Read the table: **Added**, **Invite / Pending** (student privacy settings; an invitation is sent or share the invite link), **Failed** (with the reason).
5. The session closes automatically after the group is created, or press **Finish & Disconnect**.

Accepted formats: one per line or separated by commas, spaces or dashes, with or without `+`/`00`, Arabic digits, CSV rows with names (`Ahmed Ali, 0100 555 6677`). Duplicates and invalid lines are skipped and listed.

## Important notes (please read)

- **Only add people who agreed.** The app requires the consent tick for every run.
- **Unofficial library.** [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js) drives WhatsApp Web. WhatsApp does not endorse it and may restrict accounts that automate. It also may break when WhatsApp changes. Logging in from a cloud server's IP address can look unusual to WhatsApp. Use it for occasional class groups, never for bulk messaging.
- **Trust.** While connected, the server controls the professor's WhatsApp Web session. Only share the link with people who trust whoever hosts it, and host it yourself. The page tells visitors this.
- The app never sends messages to students except WhatsApp's own invitation when privacy settings require it.

## Configuration

Environment variables (all optional; see `.env.example`):

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3001` | Web port (Render/Railway set it themselves) |
| `HOST` | `127.0.0.1` | Local only. The Docker image sets `0.0.0.0` |
| `MAX_SESSIONS` | `2` | Professors connected at the same time |
| `IDLE_MINUTES` | `10` | Close a connected session after this much inactivity |
| `QR_MINUTES` | `5` | Close if the QR code is not scanned in time |
| `ACCESS_CODE` | _(empty)_ | If set, visitors must enter it before connecting |
| `MAX_PARTICIPANTS` | `256` | Safety limit per group |
| `BATCH_SIZE` | `5` | Students added per request |
| `DEFAULT_COUNTRY_CODE` | `20` | Used for numbers starting with `0` |
| `CHROME_PATH` | _(auto)_ | Use an installed Chrome / Chromium |

## Troubleshooting

| Problem | Fix |
|---|---|
| `Could not find Chrome` locally | `npx puppeteer browsers install chrome`, or set `CHROME_PATH`. |
| Port busy | Use another port: `PORT=3002 npm start`. |
| "Server is busy" | Everyone's slot is taken. Wait a few minutes, or raise `MAX_SESSIONS` on a bigger plan. |
| Session dies on Render/Railway | Usually out of memory: lower `MAX_SESSIONS` or use a plan with more RAM. |
| QR never appears | Wait up to a minute; if it still fails check the service logs for the Chromium error. |
| "Could not create the group …" | WhatsApp changes the internals of WhatsApp Web often, and whatsapp-web.js can break. The message now contains the real reason and the WhatsApp Web version. The app first tries the library, then a built-in fallback that looks for the group-creation code itself. If both fail, run `npm update whatsapp-web.js`, and report the message (see the server console line starting with `[createGroup failed]`). |

## Architecture (for academic submission)

```
whatsapp-automation/
├── src/
│   ├── server.js          Express + Socket.IO; one session per socket.id; origin checks; access code; start limiter
│   ├── sessionManager.js  Cap on concurrent sessions + idle sweeper (pure, unit-tested)
│   ├── whatsappClient.js  WhatsAppSession: one isolated whatsapp-web.js client (NoAuth) per visitor
│   └── utils/numberParser.js  Messy text → valid JIDs + skipped list (pure, unit-tested)
├── public/                Single-page UI (index.html, styles.css, app.js)
├── test/                  node:test suites (parser, session manager)
├── Dockerfile  render.yaml  railway.json     Cloud deployment
└── start.bat  start.sh                        Local one-click launchers
```

```
Browser A ─socket A─┐                    ┌─ WhatsAppSession A ─ Chromium A ─▶ WhatsApp Web (professor A)
Browser B ─socket B─┼─ server.js ─ SessionManager ─┤
Browser C ─socket C─┘   (max N, idle sweep)         └─ WhatsAppSession B ─ Chromium B ─▶ WhatsApp Web (professor B)
```

- **Isolation.** The Socket.IO `socket.id` is the session key. Each session has its own `Client` with `NoAuth`, so nothing is shared or written to disk.
- **Lifecycle.** `start` → Chromium launches → QR streamed over Socket.IO → `READY`. The session is destroyed on: group created, `finish`, socket disconnect, or the idle/QR timeout (`SessionManager.sweep`). Destroy logs the account out (unlinking the device), then closes and, if needed, kills Chromium. If the tab closes while Chromium is still launching, destroy waits for the launch to finish so no browser leaks.
- **Group creation.** Numbers are checked with `getNumberId`; the group is created with the first batch; the rest is added in batches with 1–2 s random pauses. Each failure is caught per number or per batch, so one bad number never stops the run. Result codes `200/409` → added, `403` → pending (privacy), others → failed with the reason.
- **Safety.** API and WebSocket requests from other websites are rejected (Origin check); optional access code (constant-time compare); limit of session starts per IP; a running job is never interrupted by the idle sweeper; phone numbers are never logged.

Tests: `npm test`.

**Limitations.** Unofficial library; a restart of the server ends all sessions; the Docker image and the Render/Railway files were written for these platforms but could not be built on the development machine (no Docker there), so test the first deploy with your own phone.

## License

MIT © MRxAlc0h0lic

---

## التعليمات بالعربية

**ما هذا؟** رابط واحد ترسله للأساتذة: يفتحه الأستاذ، يمسح رمز QR بواتساب الخاص به، يكتب اسم المجموعة، يلصق أرقام الطلاب، فتُنشأ المجموعة على حسابه. لكل أستاذ جلسة منفصلة، وتُغلق الجلسة ويُفصل الحساب تلقائيًا بعد إنشاء المجموعة أو عند الضغط على **إنهاء وفصل الحساب** أو بعد فترة خمول.

### التشغيل على جهازك (المنفذ 3001)

1. ثبّت Node.js (نسخة LTS) من <https://nodejs.org>.
2. حمّل المشروع ثم شغّل: `npm install` ثم `npm start`، أو اضغط مرتين على `start.bat` (ويندوز) أو `./start.sh` (ماك/لينكس).
3. افتح <http://localhost:3001>.

### الحصول على رابط عام للأساتذة (خلال دقيقتين تقريبًا)

لا يمكن استخدام GitHub Pages لأن التطبيق يحتاج خادمًا ومتصفح Chromium، لذلك يُنشر عبر ملف `Dockerfile`.

**Render:** من <https://render.com> اختر **New ← Blueprint** ثم اختر هذا المستودع ثم **Apply**. بعد انتهاء البناء (5–10 دقائق) ستحصل على رابط مثل `https://whatsapp-automation-xxxx.onrender.com`، أرسله للأساتذة.

**Railway:** من <https://railway.com> اختر **New Project ← Deploy from GitHub repo** واختر المستودع، ثم **Settings ← Networking ← Generate Domain** وستحصل على الرابط.

**تنبيهات مهمة:**
- كل أستاذ متصل يستهلك نحو 300–500 ميجابايت من الذاكرة. اضبط `MAX_SESSIONS` حسب حجم الخطة (1 للخطة المجانية 512 ميجا). المستخدم الزائد يرى رسالة "الخادم مشغول".
- الخطط المجانية قد تُوقف التطبيق عند عدم الاستخدام، فقد تستغرق أول زيارة حوالي دقيقة.
- لحماية الرابط من الغرباء عيّن المتغير `ACCESS_CODE` وأعطِ الرمز للأساتذة مع الرابط.
- أضف فقط الأشخاص الذين وافقوا على الانضمام. المكتبة غير رسمية وقد يقيّد واتساب الحسابات التي تُستخدم فيها الأتمتة، وتسجيل الدخول من خادم سحابي قد يبدو غير معتاد لواتساب.
- أثناء الاتصال يتحكم الخادم بجلسة واتساب ويب الخاصة بالأستاذ، فاستضف التطبيق بنفسك ولا تشاركه إلا مع من يثقون بك.
