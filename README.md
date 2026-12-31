# Permission Detective

Permission Detective is a browser extension for **Google Chrome and Mozilla Firefox** that helps users understand what a website can access and which third-party websites it connects to.

## 1. Problem Statement

When we visit a website, it may ask to use our location, camera, microphone, or notifications. Many users do not know why a website needs these permissions.

Websites can also connect to other services, such as advertising and analytics websites. These connections are not always easy to notice.

This project makes this information easier to understand. It helps users check website permissions and view third-party domains.

## 2. Project Explanation

Permission Detective is a browser extension with two main sections:

### Permissions

- Checks the current permission status for Location, Camera, Microphone, and Notifications.
- Shows whether each permission is allowed, blocked, or waiting for a decision.
- Gives a simple result such as **Expected**, **Questionable**, or **Unusual** based on the type of website selected.
- Shows more details when the user opens a permission card.

### Trackers

- Finds third-party domains loaded by the current website.
- Marks some known advertising and analytics domains as known trackers.
- Checks the website domain using the OpenPhish public phishing feed and RDAP registration data.
- Can check cookie names and counts after the user gives permission. It does not show or save cookie values.

The extension is meant to give users more information. It does not guarantee that a website is safe or unsafe.

## 3. Tech Stack Used

| Technology | Purpose |
| --- | --- |
| HTML | Builds the extension popup and its content. |
| CSS | Adds the design, colours, and layout. |
| JavaScript | Handles permission checks, tracker checks, and the extension's actions. |
| WebExtension Manifest V3 | Defines the extension and its browser permissions. The same manifest supports Chrome and Firefox. |
| Browser Extensions API | Uses the `browser` namespace in Firefox and the `chrome` namespace in Chrome to access the active tab and read browser information. |
| Firefox background scripts | Firefox uses `background.scripts`; Chrome uses the same file as a `background.service_worker`. |
| OpenPhish | Provides a public phishing URL feed for the domain check. |
| RDAP | Provides domain registration information. |

No database, backend server, or API key is needed.

## 4. Screenshots / Output

### Home Screen

![Permission Detective home screen](screenshots/popup-home.png)

### Permission Details

![Permission details](screenshots/permission-file.png)

### Website Tracker Report

![Website tracker report](screenshots/website-report.png)

### Tracker and Cookie Details

![Tracker and cookie details](screenshots/tracker-report.png)

![Cookie information](screenshots/tracker-cookies.png)

## 5. How to Run the Project

You can run the same project folder in **Chrome / Edge** or **Firefox**. Download or clone this project first.

### Chrome or Edge (Chromium)

1. If it is a ZIP file, extract it.
2. Open Chrome (or Edge) and go to `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode** using the switch at the top-right.
4. Click **Load unpacked**.
5. Select the `Permission-Detective` project folder — the folder that contains `manifest.json`.
6. The Permission Detective icon should now appear in your extensions list.
7. Open any normal website and click the extension icon.
8. Use the **Permissions** and **Trackers** tabs to view the results.

If you do not see the extension icon beside the address bar, click the Extensions puzzle-piece icon and pin Permission Detective.

### Firefox

Requires Firefox 140 or newer (tested on Firefox 162).

1. If it is a ZIP file, extract it.
2. Open Firefox and go to `about:debugging#/runtime/this-firefox`.
3. Click **Load Temporary Add-on…**.
4. Select the `manifest.json` file inside the `Permission-Detective` project folder.
5. Permission Detective appears in the Temporary Extensions list. Pin it from the Extensions puzzle-piece menu if needed.
6. Open any normal website and click the extension icon.
7. Use the **Permissions** and **Trackers** tabs.

Notes for Firefox:

- A temporary add-on is removed when Firefox closes. For a permanent copy, it must be signed on addons.mozilla.org (for example with `npx web-ext sign`).
- Firefox MV3 treats host permissions as user-granted. The first **Scan third-party domains** click may ask you to allow access to `openphish.com` and `rdap.org`. If you decline, the domain list still works and reputation shows a limited/unavailable result.
- **Check cookies** asks for cookie access separately, just like in Chrome.
- The popup, verdicts, tracker scan and cookie flow are the same in both browsers. Firefox 162 supports all four permission queries; older Firefox versions may show Camera/Microphone as **Unsupported**, which is handled gracefully.

## 6. Testing

Run these commands from the project folder:

```bash
# Logic tests (no extra packages)
node --test tests/rules.test.js tests/trackers.test.js

# Chromium browser tests (needs Playwright + openssl)
python tests/browser_smoke.py

# Real Firefox tests (needs Firefox + selenium)
python tests/firefox_smoke.py

# Firefox add-on manifest lint (optional)
npx web-ext lint --source-dir . --ignore-files "tests/**" "screenshots/**" "README.md" "SUBMISSION.md"
```

The browser tests use live OpenPhish and RDAP services for the reputation checks. If a service is briefly unavailable, those specific checks note a skip and the rest still run.

## 7. Important Note

- The cookie check asks for permission before reading cookie information.
- Cookie values are not displayed or saved by the extension.
- Some websites or browser pages may not allow scanning in either browser.
- A clean result does not mean a website is completely safe.
- In Firefox, the extension declares `browsingActivity` data collection because the site's domain name is sent to RDAP.org for the reputation lookup. No other browsing data leaves the popup.
- Both browsers were tested with automated checks: Chromium 148 (76 browser checks), Firefox 162 (40 browser checks), plus 33 logic tests. The real toolbar click and permission prompts should still be checked once by hand in your own browser.
