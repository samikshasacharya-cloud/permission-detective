# Permission Detective

Permission Detective is a Chrome extension that helps users understand what a website can access and which third-party websites it connects to.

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
| Chrome Extension Manifest V3 | Defines the extension and its browser permissions. |
| Chrome Extensions API | Accesses the active tab and reads browser information. |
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

You need Google Chrome or another Chromium-based browser, such as Microsoft Edge.

1. Download or clone this project.
2. If it is a ZIP file, extract it.
3. Open Google Chrome.
4. Type `chrome://extensions` in the address bar and press Enter.
5. Turn on **Developer mode** using the switch at the top-right.
6. Click **Load unpacked**.
7. Select the `Permission-Detective` project folder. Select the folder that contains `manifest.json`.
8. The Permission Detective icon should now appear in your extensions list.
9. Open any normal website and click the extension icon.
10. Use the **Permissions** and **Trackers** sections to view the results.

If you do not see the extension icon beside the address bar, click the Extensions puzzle-piece icon and pin Permission Detective.

## 6. Important Note

- The cookie check asks for permission before reading cookie information.
- Cookie values are not displayed or saved by the extension.
- Some websites or browser pages may not allow scanning.
- A clean result does not mean a website is completely safe.
