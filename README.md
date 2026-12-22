<div align="center">

# 📅 SSN Assignment Reminder

**Track SSN Moodle LMS deadlines, get deadline reminders, and auto-login — right from your browser.**

![Manifest V3](https://img.shields.io/badge/Manifest-V3-1d4ed8?style=flat-square)
![Browsers](https://img.shields.io/badge/Chrome%20%7C%20Brave%20%7C%20Edge%20%7C%20Opera%20%7C%20Safari*-0f766e?style=flat-square)
![OS](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-475569?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-57%20Passing-16a34a?style=flat-square)

</div>

---

## 🔑 Highlight: Smart LMS Auto Login

Click **Auto Login** in the popup header to skip manual logins on `lms.ssn.edu.in`:

- Save your **College Email** + **LMS Password** (with Show/Hide toggle)
- **Pause / Resume** anytime with one click
- **Stops after 5 failed attempts** and pops up an **Update Email & Password** prompt
- Automatically pauses on **CAPTCHA, Cloudflare, MFA, SSO, or locked accounts**

---

## ✨ Key Features

- 🔄 **Auto Sync:** Updates every 15 min (configurable `5`–`60` min) with live UI refresh
- 🎯 **Smart Filtering:** Detects assignments & quizzes, skips holidays/lectures/meetings
- 📊 **3D Dashboard:** Stats, search, course & deadline filters, **Done / Restore** tracking
- 🔔 **Deadline Alerts:** Defaults to **6h, 3h, and 1h** before due (customizable, no duplicates)
- 🖱️ **Clickable Notifications:** Opens the assignment URL (or SSN LMS Calendar if omitted)

---

## 🚀 Setup (Takes 2 Minutes)

### 1. Download

```bash
git clone https://github.com/VishnuVineeth14/lms-deadline-tracker.git
```

### 2. Load the Extension

| Browser | Open URL | Action |
| :--- | :--- | :--- |
| **Chrome** | `chrome://extensions` | Developer mode **ON** → **Load unpacked** → select `lms-deadline-tracker` |
| **Brave** | `brave://extensions` | Developer mode **ON** → **Load unpacked** → select `lms-deadline-tracker` |
| **Edge** | `edge://extensions` | Developer mode **ON** → **Load unpacked** → select `lms-deadline-tracker` |
| **Opera / Vivaldi / Arc** | `opera://extensions` / `vivaldi://extensions` / `arc://extensions` | Developer mode **ON** → **Load unpacked** → select `lms-deadline-tracker` |

> **Safari (macOS):** Run `xcrun safari-web-extension-converter /path/to/lms-deadline-tracker` in Terminal (requires Xcode), build, then enable in **Safari → Settings → Extensions**.  
> **Firefox:** Update `manifest.json` to use `background.scripts` + `browser_specific_settings.gecko.id`, then load via `about:debugging`.

### 3. Connect Your SSN LMS Calendar

1. Open `https://lms.ssn.edu.in/` → **Calendar** → **Export calendar**
2. Select **All events** + **Recent and next 60 days** → click **`Get calendar URL`** *(not Export)*
3. In the extension, click **⚙️ Settings** → paste the URL → **Save & Sync Now**
4. Click **Send Test Notification** to verify desktop banners

### 4. Allow Notifications

- **Windows:** Settings → System → Notifications → turn your browser **ON**
- **macOS:** System Settings → Notifications → turn your browser **ON**

---

## 🧪 Tests

```bash
node --test
```

Zero installs needed (Node.js 20+). All **57 tests** pass.

---

## 🔐 Privacy

- All data (calendar URL, assignments, preferences, and optional Auto Login credentials) stays strictly in **`chrome.storage.local`** on your device — no backend servers, cloud sync, or console logs.
- Note: `chrome.storage.local` is local file storage (not OS-keychain encrypted). Avoid enabling Auto Login on shared computers, and use **Pause** or **Clear** anytime.
- Restricted to `https://lms.ssn.edu.in/*` with minimal permissions (`storage`, `alarms`, `notifications`, `tabs`).

---

<div align="center">

Made for **SSN College of Engineering** students 🎓

</div>
