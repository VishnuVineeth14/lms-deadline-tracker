# 📅 SSN Assignment Reminder

A lightweight, local-only **Chrome Extension (Manifest V3)** built for students of **SSN College of Engineering** to track Moodle LMS (`https://lms.ssn.edu.in/`) assignment deadlines, organize pending & completed work, and get timely desktop notifications before submissions.

> ✅ **Cross-Platform:** Works seamlessly on **Windows**, **macOS**, and **Linux** in Google Chrome (no backend, no database, no build step, zero external dependencies).

---

## 📖 Table of Contents

- [Features](#-features)
- [Quick Start (Clone & Run)](#-quick-start-clone--run)
- [How to Get Your SSN LMS Calendar URL](#-how-to-get-your-ssn-lms-calendar-url)
- [Enable Desktop Notifications (Windows & macOS)](#-enable-desktop-notifications-windows--macos)
- [Reminder & Auto-Sync Configuration](#-reminder--auto-sync-configuration)
- [Technology Stack](#-technology-stack)
- [Architecture](#-architecture)
- [Project Structure](#-project-structure)
- [Running Tests](#-running-tests)
- [Troubleshooting](#-troubleshooting)
- [Privacy & Security](#-privacy--security)

---

## ✨ Features

- 🔄 **Live LMS Calendar Sync:** Connects directly to your private SSN Moodle `.ics` export URL (`cache: 'no-store'`).
- ⏱️ **Automatic Background Sync:** Uses Chrome Alarms (default **15 minutes**; configurable to `5`, `10`, `15`, `30`, or `60` min) with automatic **overdue catch-up sync** after sleep, browser restarts, or extension reloads.
- 🔍 **Smart Change Detection:** Tracks **added**, **updated**, **deadline-changed**, and **deleted** assignments across every sync with live UI refresh (`chrome.storage.onChanged`).
- 🧩 **Local RFC 5545 ICS Parser:** Handles folded lines, escaped characters, UTC (`Z`), `TZID` (`Asia/Kolkata` & aliases), `VTIMEZONE` offsets, floating local times, all-day (`VALUE=DATE`) events, `RRULE`/`EXDATE`, and duplicate `UID`/`SEQUENCE` — **zero CDN scripts**.
- 🎯 **Moodle-Aware Assignment Detection:** Recognizes Moodle cues (`"is due"`, quiz closes, `/mod/assign/`, `/mod/quiz/`), cleans up titles, preserves full course codes from `CATEGORIES`, and filters out non-assignment events (lectures, holidays, meetings).
- 📊 **Modern Dashboard Popup:**
  - Summary tiles: **Pending**, **Due Today**, **Done**, **Overdue**, **Upcoming**
  - Instant **Search** (title, course, description) with clear button
  - **Course** dropdown filter + **Deadline** window filter (`Today`, `Next 24h`, `Next 7 days`, `Overdue`)
  - Status pills (**All**, **Pending**, **Completed**, **Overdue**)
  - Grouped **Overdue / Upcoming / Completed** sections sorted by nearest deadline
  - Color-coded urgency indicators: 🔴 Overdue / Urgent (≤6h) • 🟠 Approaching (≤24h) • 🔵 Upcoming • 🟢 Completed
  - **Open Assignment** button (or verified **Open LMS Calendar** fallback when the ICS export omits a direct URL — never fabricates links)
  - **Mark Done** / **Restore** completion tracking (persisted across syncs)
- 🔔 **Smart Deadline Reminders & Duplicate Prevention:**
  - Defaults: **6 hours**, **3 hours**, and **1 hour** before deadline
  - Add, remove, toggle, and edit custom reminders (`1 min` to `7 days`)
  - Deduplicated via persisted `assignmentId::deadlineVersion::minutesBefore` history
  - Automatically resets reminders when a deadline changes
  - Anti-spam missed-reminder recovery sends only the most urgent active threshold after sleep
  - Excludes completed assignments from reminders
- 🖱️ **Clickable Desktop Notifications:** Opens the direct Moodle assignment URL (or verified `https://lms.ssn.edu.in/calendar/view.php` fallback), works even after service worker restarts, and gracefully retries without buttons if an OS/Chrome build restricts them.
- 🧪 **Built-In Test Notification:** Click **Send Test Notification** in Settings to preview a real desktop banner without adding any fake assignment to your dashboard.
- ⚙️ **Clean Settings Page:** Masked private URL storage, live status pill, symmetrical **4 × 2** diagnostics grid (including **Next auto-sync** & delta chips), validation checks, and confirmation dialog for clearing data.

---

## 🚀 Quick Start (Clone & Run)

No `npm install`, no compiler, and no server required!

### 1. Clone the Repository

**Windows (PowerShell / Command Prompt) or macOS / Linux (Terminal):**

```bash
git clone https://github.com/VishnuVineeth14/lms-deadline-tracker.git
cd lms-deadline-tracker
```

*(Alternatively, click **Code → Download ZIP** on GitHub and extract it to a permanent folder on your computer.)*

### 2. Load the Extension in Google Chrome

1. Open Google Chrome and navigate to:
   ```
   chrome://extensions
   ```
2. Toggle **Developer mode** **ON** (top-right corner).
3. Click **Load unpacked**.
4. Select the extracted/cloned **`lms-deadline-tracker`** folder (the folder containing `manifest.json`).
5. Click the puzzle-piece icon 🧩 in Chrome's toolbar and **pin** **SSN Assignment Reminder**.

### 3. Connect Your SSN LMS Calendar

1. Click the **SSN Assignment Reminder** icon → click the **⚙️ Settings** gear icon.
2. Paste your private SSN Moodle calendar export URL (steps below).
3. Click **Save & Sync Now**.
4. Confirm **Synchronization Status** turns green (**Synced**) and shows your real event and assignment counts.

### 4. Test Desktop Notifications

1. In **Settings → Automatic Sync & Deadline Reminders**, click **Send Test Notification**.
2. A desktop banner will appear (clicking it opens `https://lms.ssn.edu.in/calendar/view.php`).
3. No fake assignment is added to your real dashboard.

> 💡 **Keep the folder in place:** Chrome loads unpacked extensions directly from disk. Moving or deleting the folder later will disable the extension until you re-load it.

---

## 🔗 How to Get Your SSN LMS Calendar URL

1. Sign in to `https://lms.ssn.edu.in/`.
2. Open **Calendar** → scroll down and click **Export calendar**.
3. Select these exact options:
   - **Events to export:** `All events` *(recommended — non-assignments are automatically skipped)* or `Events related to courses`.
   - **Time period:** `Recent and next 60 days` *(rolling window so future & newly posted assignments keep updating)*.
4. Click **`Get calendar URL`** *(⚠️ do **not** click `Export`, which only downloads a static one-time `.ics` file)*.
5. Copy the generated `https://lms.ssn.edu.in/calendar/export_execute.php?...` link and paste it into the extension's **Settings** page.

> 🔒 **Keep this URL private!** It contains your personal Moodle `authtoken`. The extension masks it after saving and never logs or commits it.

---

## 🔔 Enable Desktop Notifications (Windows & macOS)

### 🪟 Windows 10 / 11
1. Open **Settings → System → Notifications**.
2. Turn **Notifications** **ON**.
3. Scroll to **Google Chrome** and make sure it is toggled **ON** with banners enabled.
4. Ensure **Do not disturb / Focus Assist** is **OFF** when testing.

### 🍎 macOS
1. Open **System Settings → Notifications → Google Chrome**.
2. Enable **Allow Notifications** and choose **Banners** or **Alerts**.
3. Ensure **Focus / Do Not Disturb** is **OFF** when testing.

---

## ⚙️ Reminder & Auto-Sync Configuration

Open **Settings → 3. Automatic Sync & Deadline Reminders**:

- **Automatic background sync:** Toggle ON/OFF and choose interval (`Every 5 min`, `10 min`, `15 min` *(default)*, `30 min`, `60 min`).
- **Desktop deadline notifications:** Global toggle ON/OFF.
- **Reminder timings:** Defaults to **6 hours**, **3 hours**, and **1 hour** before due time. Toggle rules individually, edit values in hours or minutes, add up to **6** unique reminders (**+ Add Reminder**), or remove extras (`×`).
- Click **Save Preferences** to save and reschedule Chrome alarms immediately.

---

## 🛠️ Technology Stack

- **UI:** HTML5, CSS3, Vanilla JavaScript (ES6+ modules)
- **Extension Platform:** Chrome Extension **Manifest V3**
- **Chrome APIs:** `chrome.storage.local`, `chrome.alarms`, `chrome.notifications`, `chrome.tabs`
- **Calendar Parsing:** Dependency-free RFC 5545 parser (`utils/ics-parser.js`) + Fetch API
- **Automated Testing:** Node.js built-in test runner (`node --test`) — zero npm packages

---

## 🏗️ Architecture

```mermaid
flowchart TD
    subgraph UI["Extension UI"]
        Popup["popup/ (Dashboard)"]
        Settings["options/ (Settings)"]
    end

    subgraph BG["MV3 Service Worker"]
        SW["background/service-worker.js"]
        Sched["services/scheduler-service.js<br/>(chrome.alarms + catch-up)"]
    end

    subgraph Services["Services"]
        Cal["services/calendar-service.js"]
        Assign["services/assignment-service.js"]
        Rem["services/reminder-service.js"]
        Notif["services/notification-service.js"]
        Store["services/storage-service.js"]
    end

    subgraph Utils["Utilities"]
        ICS["utils/ics-parser.js"]
        DateU["utils/date-utils.js"]
        LinkE["utils/link-extractor.js"]
    end

    LMS[("SSN Moodle LMS<br/>https://lms.ssn.edu.in/")]
    Local[("chrome.storage.local")]
    OS["Windows / macOS Notifications"]

    Popup <--> SW
    Settings <--> SW
    SW --> Sched
    SW --> Cal
    SW --> Assign
    SW --> Notif
    Sched --> Rem
    Sched --> Notif
    Sched --> Store
    Cal --> LMS
    Cal --> ICS
    Assign --> DateU
    Assign --> LinkE
    Notif --> OS
    Store <--> Local
```

---

## 📁 Project Structure

```text
lms-deadline-tracker/
├── manifest.json                     # MV3 manifest & minimal permissions
├── .gitignore                        # Ignores OS/IDE files & private .ics calendars
├── README.md                         # Setup, usage & troubleshooting guide
├── assets/icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── background/
│   └── service-worker.js             # Message router, sync coordinator, alarm & click listeners
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js                      # Dashboard UI with search, filters, stats & live updates
├── options/
│   ├── settings.html
│   ├── settings.css
│   └── settings.js                   # Private ICS URL, toggles, reminders & diagnostics
├── services/
│   ├── storage-service.js            # chrome.storage.local wrapper, masking & StorageError
│   ├── calendar-service.js           # ICS fetch, timeout, error classifier & token redaction
│   ├── assignment-service.js         # Detection, normalization, delta, filters & stats
│   ├── reminder-service.js           # Pure reminder engine, recovery & notification payloads
│   ├── notification-service.js       # chrome.notifications wrapper & persistent click targets
│   └── scheduler-service.js          # chrome.alarms sync/heartbeat/tick & catch-up sync
├── utils/
│   ├── ics-parser.js                 # Local RFC 5545 parser
│   ├── date-utils.js                 # UTC/TZID/VTIMEZONE/floating/all-day/RRULE & countdowns
│   └── link-extractor.js             # Domain validation, URL extraction & redaction
└── tests/
    ├── fixtures/                     # Isolated sample ICS fixtures (tests only)
    ├── ics-parser.test.mjs
    ├── date-utils.test.mjs
    ├── link-extractor.test.mjs
    ├── assignment-service.test.mjs
    ├── calendar-service.test.mjs
    ├── reminder-engine.test.mjs
    ├── scheduler-and-sync.test.mjs
    └── dashboard-filters.test.mjs
```

---

## 🧪 Running Tests

Requires **Node.js 20+** (works identically on Windows PowerShell, CMD, macOS, and Linux — no `npm install` needed):

```bash
node --test
```

The test suite includes **49 automated tests** covering:
- ✅ RFC 5545 parsing, folded lines, escapes, `VTIMEZONE`, `RRULE`, `EXDATE`, empty & malformed feeds
- ✅ UTC / `Asia/Kolkata` / custom `VTIMEZONE` / floating / all-day date handling & countdowns
- ✅ SSN Moodle assignment detection, `"is due"` cleanup, course extraction, non-assignment skipping, quiz `DTEND` selection & deduplication
- ✅ Dashboard stats, urgency indicators, search, course filter, deadline filter & 500-event bulk performance
- ✅ URL validation, trusted domain enforcement, description link parsing & token redaction
- ✅ Calendar fetch error handling (403, 404, HTML login redirect, network errors) without token leaks
- ✅ 6h / 3h / 1h reminder evaluation, disabled rules, deadline-change resets, missed-reminder recovery & history pruning
- ✅ Delta sync detection, completion persistence, auto-sync alarm scheduling, **overdue catch-up sync**, restart duplicate prevention, notification click handling & permission/button fallbacks

---

## 🧯 Troubleshooting

| Problem | Solution |
|---|---|
| **"SSN LMS returned a login or web page..."** | Re-generate the URL with **Get calendar URL** in Moodle (token may have expired or been reset). |
| **"Could not reach SSN LMS..."** | Check your internet connection or campus Wi-Fi / VPN access to `https://lms.ssn.edu.in/`. |
| **Calendar is empty (0 events)** | Confirm **All events** and **Recent and next 60 days** were selected during Moodle export. |
| **Test notification doesn't appear** | Verify Google Chrome notifications are allowed in Windows/macOS settings and Focus/Do Not Disturb is OFF. |
| **Button says `Open LMS Calendar` instead of `Open Assignment`** | SSN Moodle omits `URL` and leaves `DESCRIPTION` empty on some events. Rather than fabricating a broken link, the extension opens the verified SSN LMS Calendar page. |
| **Changes after pulling updates don't show up** | Open `chrome://extensions`, click **Reload** 🔄 on **SSN Assignment Reminder**, and refresh any open Settings tab. |

---

## 🔐 Privacy & Security

- 🏠 **100% Local:** Your calendar URL, assignments, preferences, and notification history live exclusively in `chrome.storage.local` (never `chrome.storage.sync`).
- 🙈 **Token Protection:** Private query parameters (`authtoken`, `userid`) are masked in Settings (`?[hidden]`), never displayed in the popup, redacted from error messages, and never written to console logs.
- 🚫 **No Passwords or Servers:** Never asks for your SSN LMS password and makes zero requests to third-party servers or CDNs.
- 🛡️ **Minimal Permissions:** Requests only `storage`, `alarms`, `notifications`, and `tabs`, with host permissions and clickable links restricted strictly to `https://lms.ssn.edu.in/*`.
- 📄 **Safe to Share:** `.gitignore` blocks personal `.ics` exports, keys, and environment files so private data is never accidentally committed.

---

Made for **SSN College of Engineering** students 🎓
