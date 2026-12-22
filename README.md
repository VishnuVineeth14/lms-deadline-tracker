<div align="center">

# 📅 SSN Assignment Reminder

**A lightweight, local-only Manifest V3 browser extension for SSN College of Engineering students to track Moodle LMS deadlines, auto-login cleanly, and never miss a submission.**

![Manifest V3](https://img.shields.io/badge/Extension-Manifest%20V3-1d4ed8?style=flat-square&logo=googlechrome&logoColor=white)
![Multi-Browser](https://img.shields.io/badge/Browsers-Chrome%20%7C%20Brave%20%7C%20Edge%20%7C%20Opera%20%7C%20Safari*-0f766e?style=flat-square)
![Cross Platform](https://img.shields.io/badge/OS-Windows%20%7C%20macOS%20%7C%20Linux-475569?style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-16a34a?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-57%20Passing-16a34a?style=flat-square)

[🔑 Auto Login](#-smart-lms-auto-login) • [🚀 Quick Start](#-quick-start-all-browsers) • [✨ Features](#-features) • [🔗 LMS Setup](#-get-your-ssn-lms-calendar-url) • [🔔 Notifications](#-enable-desktop-notifications) • [🧯 Troubleshooting](#-troubleshooting)

</div>

---

## 🔑 Smart LMS Auto Login

Skip typing your SSN LMS email and password on every visit — built right into both the **3D Popup Dashboard** and **Settings**:

- ⚡ **One-Click Popup Access:** Click the **Auto Login** button in the extension header to manage everything without leaving the popup.
- 📝 **Simple Setup:** Enter your **College Email** + **LMS Password** (masked with Show/Hide toggle), check the consent box, and save — autofill suggestions work cleanly on click.
- ⏸️ **Pause / Resume Anytime:** Toggle **Pause Auto Login** whenever you want to sign in manually without disabling or deleting your saved settings.
- 🚨 **5-Attempt Expiry Detection:** If login fails **5 times** (or SSN LMS reports an expired/change-required password), Auto Login **stops automatically**, sends a desktop alert, and opens an **Update Email & Password** popup right on the LMS login page & extension UI.
- 🛡️ **Safe Challenge Handling:** Automatically pauses for manual completion on **Cloudflare / CAPTCHA**, **MFA / OTP**, **SSO**, or **locked accounts** — never loops or bypasses security checks.
- 🏠 **100% Local Storage:** Stored strictly in `chrome.storage.local` on your device only (see [Privacy & Security](#-privacy--security)).

---

## ✨ Features

| Feature | What It Does |
| :--- | :--- |
| 🔑 **Smart Auto Login** | Popup + Settings panel with Email/Password, **Pause / Resume**, **5-fail expiry popup**, and CAPTCHA/MFA/SSO safe pausing. |
| 🔄 **Auto Sync** | Syncs your SSN Moodle calendar every **15 min** (configurable `5`–`60` min) via Alarms API and auto-catches up after sleep or restart. |
| 🎯 **Smart Detection** | Identifies assignments & quizzes from Moodle metadata, cleans `"is due"` titles, keeps course codes, and skips holidays, lectures & meetings. |
| 📡 **Live Change Tracking** | Detects **new**, **updated**, **deadline-changed**, and **removed** assignments — UI updates live with no refresh needed. |
| 📊 **3D Dashboard Popup** | Summary tiles, instant search, **Course** & **Deadline** filters, segmented status tabs, and **Overdue / Upcoming / Completed** sections. |
| 🔔 **Deadline Reminders** | Defaults to **6h, 3h, and 1h** before due time. Add, edit, toggle, or remove up to **6** custom reminders. |
| 🛡️ **No Spam Duplicates** | Fires each reminder once per deadline version, resets when a deadline moves, and skips completed tasks. |
| 🖱️ **Clickable Alerts** | Opens the direct Moodle assignment URL — or the verified **SSN LMS Calendar** page when the `.ics` feed omits a link (never fakes URLs). |
| ✅ **Completion Tracking** | Mark assignments **Done** or **Restore** anytime; completion persists across calendar re-syncs. |
| 🧪 **Safe Test Notification** | Preview a real desktop banner from Settings without adding fake data to your dashboard. |

### 🎨 Urgency Indicators

| Indicator | Status | Window |
| :---: | :--- | :--- |
| 🔴 **Red** | Overdue / Urgent | Past due or **≤ 6 hours** left |
| 🟠 **Orange** | Approaching | **6 – 24 hours** left |
| 🔵 **Blue** | Upcoming | **> 24 hours** left |
| 🟢 **Green** | Completed | Marked as done |

---

## 🚀 Quick Start (All Browsers)

No `npm install`, build step, or backend server required.

### 1. Download the Project

```bash
git clone https://github.com/VishnuVineeth14/lms-deadline-tracker.git
cd lms-deadline-tracker
```

*(Or click **Code → Download ZIP** on GitHub and extract it to a permanent folder.)*

### 2. Install in Your Browser

#### 🌐 Chromium Browsers (Works Directly Out-of-the-Box)

| Browser | Extensions Page URL | Developer Mode | Load Action |
| :--- | :--- | :--- | :--- |
| **Google Chrome** | `chrome://extensions` | Toggle **ON** (top-right) | **Load unpacked** → select `lms-deadline-tracker` |
| **Brave** | `brave://extensions` | Toggle **ON** (top-right) | **Load unpacked** → select `lms-deadline-tracker` |
| **Microsoft Edge** | `edge://extensions` | Toggle **ON** (left sidebar) | **Load unpacked** → select `lms-deadline-tracker` |
| **Opera** | `opera://extensions` | Toggle **ON** (top-right) | **Load unpacked** → select `lms-deadline-tracker` |
| **Vivaldi** | `vivaldi://extensions` | Toggle **ON** (top-right) | **Load unpacked** → select `lms-deadline-tracker` |
| **Arc** | `arc://extensions` | Toggle **ON** (top-right) | **Load unpacked** → select `lms-deadline-tracker` |

Then pin **SSN Assignment Reminder** from the 🧩 Extensions icon in your toolbar.

#### 🧭 Safari (macOS — Requires Xcode Conversion)

Safari does not support direct "Load unpacked" folders. Convert this Manifest V3 project into a Safari Web Extension using Apple's converter (included with Xcode):

```bash
xcrun safari-web-extension-converter /path/to/lms-deadline-tracker --app-name "SSN Assignment Reminder"
```

1. Open the generated Xcode project and click **Run** (▶) to build the extension wrapper app.
2. In **Safari → Settings → Extensions**, enable **SSN Assignment Reminder** and allow access to `lms.ssn.edu.in`.
   *(If unsigned, temporarily enable **Develop → Allow Unsigned Extensions** in Safari.)*

#### 🦊 Firefox (Note)

Firefox supports WebExtensions MV3 with minor manifest adjustments (`background.scripts` instead of `service_worker`, plus `browser_specific_settings.gecko.id`). After adapting those two keys, load it temporarily via `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `manifest.json`.

### 3. Connect & Verify

1. Click the extension icon → **⚙️ Settings**
2. Paste your [SSN LMS calendar URL](#-get-your-ssn-lms-calendar-url) → click **Save & Sync Now**
3. Confirm status shows **Synced** with your real assignment counts
4. Click **Send Test Notification** to verify desktop banners
5. *(Optional)* Click **Auto Login** in the popup header to configure automatic sign-in

> 💡 Keep the cloned/extracted folder in place — browsers load unpacked extensions directly from disk.

---

## 🔗 Get Your SSN LMS Calendar URL

1. Log in to `https://lms.ssn.edu.in/` → **Calendar** → **Export calendar**
2. Select:
   - **Events to export:** `All events` *(recommended)* or `Events related to courses`
   - **Time period:** `Recent and next 60 days` *(rolling window)*
3. Click **`Get calendar URL`** *(not `Export`, which only downloads a static `.ics` file)*
4. Paste the URL into **Settings** in the extension

> 🔒 Never share or commit this URL — it contains your personal Moodle `authtoken`.

---

## 🔔 Enable Desktop Notifications

| OS | Steps |
| :--- | :--- |
| **🪟 Windows 10/11** | **Settings → System → Notifications** → turn your browser (**Chrome / Brave / Edge**) **ON** (Do Not Disturb **OFF**) |
| **🍎 macOS** | **System Settings → Notifications** → select your browser (**Chrome / Brave / Edge / Safari**) → enable **Allow Notifications** (Focus **OFF**) |
| **🐧 Linux** | Ensure desktop notification daemon (GNOME/KDE) allows browser notifications |

---

## ⚙️ Configuration

Inside **Settings → Automatic Sync & Deadline Reminders**:

- **Auto-Sync:** Toggle ON/OFF • Choose `5`, `10`, `15` *(default)*, `30`, or `60` minutes
- **Notifications:** Global toggle ON/OFF
- **Reminder Rules:** Defaults to `6h`, `3h`, and `1h` before due • Toggle, edit (hours/min), **+ Add Reminder** (up to 6), or remove (`×`)
- Click **Save Preferences** to apply and reschedule alarms instantly

---

## 🏗️ Architecture

```mermaid
flowchart LR
    LMS[("SSN Moodle LMS\n(.ics & Login Page)")] --> Cal["Calendar & ICS Parser"]
    Cal --> Assign["Assignment Engine\n(Detect • Normalize • Delta)"]
    Assign --> Store[("chrome.storage.local")]
    Store --> UI["3D Popup Dashboard\n& Settings UI"]
    Store --> Sched["Alarms & Reminder\nScheduler"]
    Store --> AL["Auto Login Script\n(5-Fail Lock • Pause)"]
    AL --> LMS
    Sched --> Notif["Desktop Notifications\n(Click to Open)"]
```

**Tech Stack:** HTML5 • CSS3 • Vanilla ES6+ • Manifest V3 (`storage`, `alarms`, `notifications`, `tabs`) • Bundled RFC 5545 parser • Node.js built-in test runner

---

## 📁 Project Structure

```text
lms-deadline-tracker/
├── manifest.json            # MV3 config & https://lms.ssn.edu.in/* scope
├── .gitignore               # Blocks OS files, secrets, credentials & personal .ics exports
├── README.md                # Setup, multi-browser guide & documentation
├── assets/icons/            # 16px, 48px, 128px PNG extension icons
├── background/              # Service worker (sync, alarms, click handlers, auto-login guard)
├── content/                 # Scoped https://lms.ssn.edu.in/* auto-login & update popup
├── popup/                   # 3D Dashboard UI + embedded Auto Login panel
├── options/                 # Settings UI (URL, rules, auto-login, diagnostics, test alert)
├── services/                # Storage, calendar, assignment, reminder, notification, scheduler, auto-login & 42-day policy
├── utils/                   # RFC 5545 ICS parser, date/TZ utils, link validator
└── tests/                   # 57 automated tests + sanitized .ics fixtures
```

---

## 🧪 Running Tests

Requires **Node.js 20+** (works on Windows PowerShell/CMD, macOS, and Linux — zero installs):

```bash
node --test
```

**57 tests** covering: ICS parsing (folded lines, escapes, `TZID`, `VTIMEZONE`, `RRULE`, malformed/HTML feeds) • deadline & all-day dates • Moodle detection & non-assignment filtering • search/course/deadline filters • 500-event bulk performance • URL validation & token redaction • fetch error classification • 6h/3h/1h reminders & anti-spam recovery • delta sync, overdue catch-up, duplicate prevention & notification clicks • **Auto Login** (consent, pause/resume, 5-attempt expiry popup, wrong vs expired distinction, CAPTCHA/Cloudflare/MFA/SSO/locked-account pausing).

---

## 🧯 Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **LMS returned a login/web page** | Re-generate the URL using **Get calendar URL** in Moodle (token may have expired). |
| **Could not reach SSN LMS** | Check internet connection or campus Wi-Fi / VPN access. |
| **0 events found** | Re-export with **All events** and **Recent and next 60 days**. |
| **No notification banner shown** | Enable browser notifications in OS settings and turn Focus/Do Not Disturb off. |
| **Auto Login stopped after 5 failures** | Update your email & password in the **Update** popup (or **Auto Login** panel) and click **Save Settings**. |
| **Button shows `Open LMS Calendar`** | SSN Moodle omits `URL` on some events, so the extension opens the verified calendar page instead of faking a link. |
| **Updates not visible after `git pull`** | Open your browser's Extensions page → click **Reload** 🔄 and refresh open Settings tabs. |

---

## 🔐 Privacy & Security

- **Local-only storage (`chrome.storage.local`):** Your calendar URL, assignments, preferences, reminder history, and optional Auto Login email/password are stored strictly in **`chrome.storage.local`** on this device only (never `chrome.storage.sync`, never sent to any backend server, and never written to console logs).
- **Honest password-storage note:** While `chrome.storage.local` keeps your Auto Login credentials **strictly local to your device** and off all external servers, it is **not** hardware/OS-keychain encrypted (anyone with local access to your browser profile folder can inspect extension storage). Avoid enabling Auto Login on shared or public computers, and use **Pause Auto Login** or **Clear** whenever needed.
- **Masked & redacted:** ICS auth tokens are hidden in Settings, excluded from the dashboard, and redacted from error messages. Password fields use masked inputs with Show/Hide toggles and are never returned to the dashboard UI after saving.
- **No external backends:** Zero third-party servers, databases, trackers, or CDNs.
- **Strict scope:** Only `storage`, `alarms`, `notifications`, and `tabs` permissions; content script & navigation locked strictly to `https://lms.ssn.edu.in/*`.

---

<div align="center">

Built for **SSN College of Engineering** students 🎓

</div>
