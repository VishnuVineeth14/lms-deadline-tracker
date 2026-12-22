<div align="center">

# 📅 SSN Assignment Reminder

**A lightweight, local-only Chrome Extension for SSN College of Engineering students to track Moodle LMS deadlines and never miss a submission.**

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-1d4ed8?style=flat-square&logo=googlechrome&logoColor=white)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-16a34a?style=flat-square)
![Cross Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-475569?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-57%20Passing-16a34a?style=flat-square)

[Quick Start](#-quick-start) • [Features](#-features) • [LMS Setup](#-get-your-ssn-lms-calendar-url) • [Notifications](#-enable-desktop-notifications) • [Troubleshooting](#-troubleshooting)

</div>

---

## ✨ Features

| Feature | What It Does |
| :--- | :--- |
| 🔄 **Auto Sync** | Syncs your SSN Moodle calendar every **15 min** (configurable `5`–`60` min) using Chrome Alarms and auto-catches up after sleep or restart. |
| 🎯 **Smart Detection** | Identifies assignments & quizzes from Moodle metadata, cleans `"is due"` titles, keeps course codes, and skips holidays, lectures & meetings. |
| 📡 **Live Change Tracking** | Detects **new**, **updated**, **deadline-changed**, and **removed** assignments — UI updates live with no refresh needed. |
| 📊 **Clean Dashboard** | Summary tiles, instant search, **Course** & **Deadline** filters, status tabs, and grouped **Overdue / Upcoming / Completed** sections. |
| 🔔 **Deadline Reminders** | Defaults to **6h, 3h, and 1h** before due time. Add, edit, toggle, or remove up to **6** custom reminders. |
| 🛡️ **No Spam Duplicates** | Fires each reminder once per deadline version, resets automatically when a deadline moves, and skips completed tasks. |
| 🖱️ **Clickable Alerts** | Opens the direct Moodle assignment URL — or the verified **SSN LMS Calendar** page when the `.ics` feed omits a link (never fakes URLs). |
| ✅ **Completion Tracking** | Mark assignments **Done** or **Restore** anytime; completion state persists across calendar re-syncs. |
| 🧪 **Safe Test Notification** | Preview a real desktop banner from Settings without adding fake data to your dashboard. |
| 🔑 **Auto Login & Pause** | One-click **Auto Login** panel right inside the popup (and Settings) with **Email + Password**, **Pause / Resume** control, **5-failed-attempt expiry detection** (shows an update popup), and pauses cleanly on CAPTCHA, MFA, SSO, or locked accounts. |
| 🔐 **100% Local & Private** | All data stays in `chrome.storage.local`. Tokens are masked, never logged, and zero external servers or CDNs are used. |

### 🎨 Urgency Indicators

| Indicator | Status | Window |
| :---: | :--- | :--- |
| 🔴 **Red** | Overdue / Urgent | Past due or **≤ 6 hours** left |
| 🟠 **Orange** | Approaching | **6 – 24 hours** left |
| 🔵 **Blue** | Upcoming | **> 24 hours** left |
| 🟢 **Green** | Completed | Marked as done |

---

## 🚀 Quick Start

No `npm install`, build step, or server required.

### 1. Download the Project

```bash
git clone https://github.com/VishnuVineeth14/lms-deadline-tracker.git
cd lms-deadline-tracker
```

*(Or click **Code → Download ZIP** and extract it to a permanent folder.)*

### 2. Load in Google Chrome

1. Open `chrome://extensions`
2. Turn **Developer mode** **ON** (top-right)
3. Click **Load unpacked** and select **`lms-deadline-tracker`**
4. Pin **SSN Assignment Reminder** from the 🧩 Extensions toolbar menu

### 3. Connect & Verify

1. Click the extension icon → **⚙️ Settings**
2. Paste your [SSN LMS calendar URL](#-get-your-ssn-lms-calendar-url) → click **Save & Sync Now**
3. Confirm status shows **Synced** with your real assignment counts
4. Click **Send Test Notification** to verify desktop banners

> 💡 Keep the extracted/cloned folder in place — Chrome loads unpacked extensions directly from disk.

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
| **🪟 Windows 10/11** | **Settings → System → Notifications** → turn **Google Chrome** **ON** (Do Not Disturb **OFF**) |
| **🍎 macOS** | **System Settings → Notifications → Google Chrome** → enable **Allow Notifications** (Focus **OFF**) |

---

## ⚙️ Configuration

Inside **Settings → Automatic Sync & Deadline Reminders**:

- **Auto-Sync:** Toggle ON/OFF • Choose `5`, `10`, `15` *(default)*, `30`, or `60` minutes
- **Notifications:** Global toggle ON/OFF
- **Reminder Rules:** Defaults to `6h`, `3h`, and `1h` before due • Toggle, edit (hours/min), **+ Add Reminder** (up to 6), or remove (`×`)
- Click **Save Preferences** to apply and reschedule Chrome alarms instantly

---

## 🏗️ Architecture

```mermaid
flowchart LR
    LMS[("SSN Moodle LMS\n(.ics Feed)")] --> Cal["Calendar & ICS Parser"]
    Cal --> Assign["Assignment Engine\n(Detect • Normalize • Delta)"]
    Assign --> Store[("chrome.storage.local")]
    Store --> UI["Popup Dashboard\n& Settings UI"]
    Store --> Sched["Alarms & Reminder\nScheduler"]
    Sched --> Notif["Desktop Notifications\n(Click to Open)"]
```

**Tech Stack:** HTML5 • CSS3 • Vanilla ES6+ • Chrome Manifest V3 (`storage`, `alarms`, `notifications`, `tabs`) • Bundled RFC 5545 parser • Node.js built-in test runner

---

## 📁 Project Structure

```text
lms-deadline-tracker/
├── manifest.json            # MV3 config & https://lms.ssn.edu.in/* scope
├── .gitignore               # Blocks OS files, secrets & personal .ics exports
├── README.md                # Documentation & setup guide
├── assets/icons/            # 16px, 48px, 128px PNG extension icons
├── background/              # Service worker (sync, alarms, click handlers, auto-login guard)
├── content/                 # Scoped https://lms.ssn.edu.in/* auto-login detector
├── popup/                   # Dashboard UI (stats, search, filters, cards)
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

**57 tests** covering: ICS parsing (folded lines, escapes, `TZID`, `VTIMEZONE`, `RRULE`, malformed/HTML feeds) • deadline & all-day dates • Moodle detection & non-assignment filtering • search/course/deadline filters • 500-event bulk performance • URL validation & token redaction • fetch error classification • 6h/3h/1h reminders & anti-spam recovery • delta sync, overdue catch-up, duplicate prevention & notification clicks • **Auto Login & 42-day password policy** (consent, zero plaintext storage, expiry warnings, wrong vs expired distinction, CAPTCHA/Cloudflare/MFA/SSO/locked-account pausing).

---

## 🧯 Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **LMS returned a login/web page** | Re-generate the URL using **Get calendar URL** in Moodle (token may have expired). |
| **Could not reach SSN LMS** | Check internet connection or campus Wi-Fi / VPN access. |
| **0 events found** | Re-export with **All events** and **Recent and next 60 days**. |
| **No notification banner shown** | Enable Chrome notifications in Windows/macOS settings and turn Focus/DND off. |
| **Button shows `Open LMS Calendar`** | SSN Moodle omits `URL` on some events, so the extension opens the verified calendar page instead of faking a link. |
| **Updates not visible after `git pull`** | Go to `chrome://extensions` → click **Reload** 🔄 and refresh open Settings tabs. |

---

## 🔐 Privacy & Security

- **Local-only storage (`chrome.storage.local`):** Your calendar URL, assignments, preferences, reminder history, and optional Auto Login email/password are stored strictly in **`chrome.storage.local`** on this device only (never `chrome.storage.sync`, never sent to any backend server, and never written to console logs).
- **Honest password-storage note:** While `chrome.storage.local` keeps your Auto Login credentials **strictly local to your device** and off all external servers, it is **not** hardware/OS-keychain encrypted (anyone with local access to your Chrome profile folder can inspect extension storage). Avoid enabling Auto Login on shared or public computers, and use **Pause Auto Login** or **Clear** whenever needed.
- **Masked & redacted:** ICS auth tokens are hidden in Settings, excluded from the dashboard, and redacted from error messages. Password fields use masked inputs with Show/Hide toggles and are never returned to the dashboard UI after saving.
- **No external backends:** Zero third-party servers, databases, trackers, or CDNs.
- **Strict scope:** Only `storage`, `alarms`, `notifications`, and `tabs` permissions; content script & navigation locked strictly to `https://lms.ssn.edu.in/*`.

---

<div align="center">

Built for **SSN College of Engineering** students 🎓

</div>
