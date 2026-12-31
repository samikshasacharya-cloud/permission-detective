/*
 * Permission Detective - popup controller
 *
 * Two tabs, two page readers:
 *   Permissions - reads four browser permission states for the active site.
 *   Trackers    - lists third-party domains, optionally counts cookies and
 *                 asks background.js for a domain reputation check.
 *
 * The files rules.js and trackers.js hold the data and pure logic. This file
 * only handles browser APIs and the DOM. Nothing is written to storage.
 */
(function () {
  "use strict";

  var rules = window.PermissionDetectiveRules;
  var trackers = window.TrackerDetective;

  // rules.js and trackers.js are loaded before this file in popup.html.
  if (!rules || !trackers) {
    var errorBox = document.getElementById("scan-error");
    var errorText = document.getElementById("scan-error-text");
    if (errorBox && errorText) {
      errorText.textContent = "The rulebook files did not load. Check rules.js and trackers.js, then reload the extension.";
      errorBox.hidden = false;
    }
    return;
  }

  // Firefox provides the promise-based "browser" namespace. Chrome provides
  // "chrome", whose MV3 APIs also return promises. Using one variable means
  // the rest of this file works unchanged in both browsers.
  var api = (typeof browser !== "undefined" && browser) || (typeof chrome !== "undefined" && chrome) || null;

  var SVG_NS = "http://www.w3.org/2000/svg";

  // Element references, grouped by the part of the popup they belong to.
  var els = {
    tabButtons: Array.prototype.slice.call(document.querySelectorAll('[role="tab"]')),
    panels: {
      scan: document.getElementById("panel-scan"),
      trackers: document.getElementById("panel-trackers")
    },

    // Permissions tab
    siteDomain: document.getElementById("site-domain"),
    siteSub: document.getElementById("site-sub"),
    siteCategory: document.getElementById("site-category"),
    scanButton: document.getElementById("scan-button"),
    scanButtonLabel: document.getElementById("scan-button-label"),
    scanSpinner: document.getElementById("scan-spinner"),
    scanError: document.getElementById("scan-error"),
    scanErrorText: document.getElementById("scan-error-text"),
    scanEmpty: document.getElementById("scan-empty"),
    scanReport: document.getElementById("scan-report"),
    scanCategoryChip: document.getElementById("scan-category-chip"),
    scanPermissionList: document.getElementById("scan-permission-list"),
    scanSummary: document.getElementById("scan-summary"),
    scanAssessment: document.getElementById("scan-assessment"),

    // Trackers tab
    trackerDomain: document.getElementById("tracker-domain"),
    trackerSub: document.getElementById("tracker-sub"),
    trackerScanButton: document.getElementById("tracker-scan-button"),
    trackerScanLabel: document.getElementById("tracker-scan-label"),
    trackerSpinner: document.getElementById("tracker-spinner"),
    trackerError: document.getElementById("tracker-error"),
    trackerErrorText: document.getElementById("tracker-error-text"),
    trackerEmpty: document.getElementById("tracker-empty"),
    trackerReport: document.getElementById("tracker-report"),
    trackerChip: document.getElementById("tracker-chip"),
    reputationCard: document.getElementById("reputation-card"),
    reputationDomain: document.getElementById("reputation-domain"),
    reputationBadge: document.getElementById("reputation-badge"),
    reputationSummary: document.getElementById("reputation-summary"),
    reputationMeta: document.getElementById("reputation-meta"),
    trackerDomainList: document.getElementById("tracker-domain-list"),
    trackerZero: document.getElementById("tracker-zero"),
    cookieSummaryText: document.getElementById("cookie-summary-text"),
    cookieButton: document.getElementById("cookie-button"),
    cookieButtonLabel: document.getElementById("cookie-button-label"),
    cookieSpinner: document.getElementById("cookie-spinner"),
    cookieNote: document.getElementById("cookie-note"),
    trackerSummary: document.getElementById("tracker-summary"),
    trackerAssessment: document.getElementById("tracker-assessment"),

    // Details dialog
    detailModal: document.getElementById("detail-modal"),
    detailClose: document.getElementById("detail-close"),
    detailIcon: document.getElementById("detail-icon"),
    detailTitle: document.getElementById("detail-title"),
    detailTagline: document.getElementById("detail-tagline"),
    detailBadges: document.getElementById("detail-badges"),
    detailAllows: document.getElementById("detail-allows"),
    detailWhy: document.getElementById("detail-why"),
    detailConsider: document.getElementById("detail-consider"),
    detailVerdictReason: document.getElementById("detail-verdict-reason"),
    detailVerdictDisclaimer: document.getElementById("detail-verdict-disclaimer"),
    detailStatusNote: document.getElementById("detail-status-note")
  };

  // Everything below is kept in memory only. Closing the popup clears it.
  var state = {
    activeTab: null,
    tabInfo: {
      domain: "Looking for the page…",
      sub: "Reading the active tab",
      tone: "",
      canInspect: false,
      blockedMessage: ""
    },
    tabReady: false,

    // Permissions tab
    scanning: false,
    categoryId: rules.DEFAULT_CATEGORY_ID,
    results: null,

    // Trackers tab
    trackerScanning: false,
    tracker: null, // { pageHost, pageUrl, baseDomain, items, totalDomains, truncated }
    cookiesChecked: false,
    cookieChecking: false,
    cookieNamesByDomain: {}, // third-party domain -> cookie names (never values)
    firstPartyCookieCount: 0,
    cookieNotice: "",
    reputation: null,
    reputationRequestId: 0,

    lastFocused: null
  };

  /* ======================================================================
   * SMALL HELPERS
   * ==================================================================== */

  function el(tagName, className, text) {
    var node = document.createElement(tagName);
    if (className) {
      node.className = className;
    }
    if (typeof text === "string") {
      node.textContent = text;
    }
    return node;
  }

  function iconUse(name, extraClass) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "icon" + (extraClass ? " " + extraClass : ""));
    svg.setAttribute("aria-hidden", "true");
    var use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "#icon-" + name);
    svg.appendChild(use);
    return svg;
  }

  function showAlert(box, textNode, message) {
    textNode.textContent = message;
    box.hidden = false;
  }

  function hideAlert(box) {
    box.hidden = true;
  }

  // One helper for every "loading" button in the popup.
  function setButtonBusy(button, spinner, label, busy, busyText, idleText) {
    button.disabled = busy;
    spinner.hidden = !busy;
    label.textContent = busy ? busyText : idleText;
    button.setAttribute("aria-busy", busy ? "true" : "false");
  }

  function scrollToNode(node) {
    window.requestAnimationFrame(function () {
      var reduceMotion =
        window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      node.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    });
  }

  /* ======================================================================
   * SHARED RENDERING
   * ==================================================================== */

  function statusPill(stateName) {
    var key = rules.STATUS_META[stateName] ? stateName : "unavailable";
    var pill = el("span", "status-pill status-" + key);
    var dot = el("span", "status-dot");
    dot.setAttribute("aria-hidden", "true");
    pill.appendChild(dot);
    pill.appendChild(document.createTextNode(rules.STATUS_META[key].label));
    return pill;
  }

  function verdictBadge(verdictKey) {
    var meta = rules.VERDICTS[verdictKey] || rules.VERDICTS.QUESTIONABLE;
    var badge = el("span", "verdict-badge verdict-" + verdictKey.toLowerCase());
    badge.appendChild(iconUse(meta.icon));
    badge.appendChild(document.createTextNode(meta.label));
    return badge;
  }

  function renderSummary(container, cards) {
    container.replaceChildren();
    cards.forEach(function (card) {
      var stat = el("div", "stat-card stat-" + card.tone);
      stat.appendChild(el("span", "stat-value", String(card.value)));
      stat.appendChild(el("span", "stat-label", card.label));
      container.appendChild(stat);
    });
  }

  function renderPermissionCards(container, items, onOpen) {
    container.replaceChildren();

    items.forEach(function (item) {
      var permission = rules.PERMISSIONS[item.id];
      var card = el("button", "permission-card tone-" + item.verdict.toLowerCase());
      card.type = "button";
      card.dataset.permission = item.id;
      card.dataset.verdict = item.verdict;
      card.dataset.status = item.state;

      var iconWrap = el("span", "permission-icon");
      iconWrap.appendChild(iconUse(permission.icon));

      var main = el("span", "permission-main");
      main.appendChild(el("span", "permission-name", permission.name));

      var side = el("span", "permission-side");
      side.appendChild(statusPill(item.state));
      side.appendChild(verdictBadge(item.verdict));

      card.appendChild(iconWrap);
      card.appendChild(main);
      card.appendChild(side);
      card.appendChild(iconUse("chevron", "permission-chevron"));

      card.setAttribute(
        "aria-label",
        "Open details for " + permission.name +
          ". Status: " + rules.STATUS_META[item.state].label +
          ". Verdict: " + rules.VERDICTS[item.verdict].label + "."
      );
      card.addEventListener("click", function () {
        onOpen(item);
      });

      container.appendChild(card);
    });
  }

  /* ======================================================================
   * ACTIVE TAB
   * ==================================================================== */

  function isChromeWebStore(hostname, pathname) {
    return (
      hostname === "chromewebstore.google.com" ||
      (hostname === "chrome.google.com" && pathname.indexOf("/webstore") === 0)
    );
  }

  function blockedInfo(domain, sub, message) {
    return { domain: domain, sub: sub, tone: "blocked", canInspect: false, blockedMessage: message };
  }

  function describeTab(tab) {
    if (!tab || typeof tab.id !== "number") {
      return blockedInfo(
        "No active page",
        "Open a website and try again",
        "No active webpage was found. Open a normal website and click the extension icon again."
      );
    }

    if (!tab.url) {
      return blockedInfo(
        "Page address unavailable",
        "The browser did not share this tab's address",
        "Could not read this tab's address. Open a normal http:// or https:// website, click the extension icon and try again."
      );
    }

    var url;
    try {
      url = new URL(tab.url);
    } catch (error) {
      return blockedInfo("Unrecognised page", "Address could not be read", "This page's address could not be read. Try a normal website.");
    }

    var protocol = url.protocol.toLowerCase();

    if (protocol === "http:" || protocol === "https:") {
      var host = url.hostname || "Unknown website";

      if (isChromeWebStore(host, url.pathname)) {
        return blockedInfo(host, "Chrome Web Store — blocked", "Browsers block extensions from inspecting the Chrome Web Store. Open a normal website and try again.");
      }

      if (protocol === "https:") {
        return { domain: host, sub: "HTTPS", tone: "", canInspect: true, blockedMessage: "" };
      }
      return {
        domain: host,
        sub: "HTTP — not encrypted",
        tone: "warn",
        canInspect: true,
        blockedMessage: ""
      };
    }

    if (protocol === "file:") {
      return { domain: "Local file", sub: "Needs file URL access", tone: "warn", canInspect: true, blockedMessage: "" };
    }

    return blockedInfo(
      "Restricted page",
      "Cannot scan this page",
      "Browsers do not allow extensions to inspect browser pages like this one. Open a normal http:// or https:// website and try again."
    );
  }

  function renderTabInfo() {
    [els.siteDomain, els.trackerDomain].forEach(function (domainEl, index) {
      var subEl = index === 0 ? els.siteSub : els.trackerSub;
      domainEl.textContent = state.tabInfo.domain;
      domainEl.title = state.tabInfo.domain;

      var subClass = "site-sub";
      if (state.tabInfo.tone === "warn") {
        subClass += " is-warn";
      } else if (state.tabInfo.tone === "blocked") {
        subClass += " is-blocked";
      }
      subEl.className = subClass;
      subEl.textContent = state.tabInfo.sub;
    });
  }

  async function loadActiveTab() {
    var tab = null;

    try {
      if (!api || !api.tabs || typeof api.tabs.query !== "function") {
        throw new Error("Tabs API is not available");
      }
      // activeTab lets us read the active tab's URL after the toolbar click.
      var tabs = await api.tabs.query({ active: true, currentWindow: true });
      tab = tabs && tabs.length > 0 ? tabs[0] : null;
    } catch (error) {
      tab = null;
    }

    state.activeTab = tab;
    state.tabInfo = describeTab(tab);
    state.tabReady = true;
    renderTabInfo();
  }

  // Shared check used before both page scans.
  async function getInspectableTabId(errorBox, errorText, scanName) {
    if (!state.tabReady) {
      await loadActiveTab();
    }
    if (!state.tabInfo.canInspect) {
      showAlert(errorBox, errorText, state.tabInfo.blockedMessage || "This page cannot be scanned. Open a normal website and try again.");
      return null;
    }
    if (!state.activeTab || typeof state.activeTab.id !== "number") {
      showAlert(errorBox, errorText, "No active tab was found. Reopen the website and try again.");
      return null;
    }
    if (!api || !api.scripting || typeof api.scripting.executeScript !== "function") {
      showAlert(errorBox, errorText, "This browser does not support the scripting API, so the " + scanName + " scan is unavailable.");
      return null;
    }
    return state.activeTab.id;
  }

  function explainPageAccessError(error) {
    var message = error && error.message ? String(error.message) : "";
    var lower = message.toLowerCase();

    if (message === "EMPTY_RESULT") {
      return "The page returned an unexpected result. Reload the page and try again.";
    }
    if (lower.indexOf("gallery") !== -1 || lower.indexOf("webstore") !== -1 || lower.indexOf("web store") !== -1) {
      return "Browsers block extensions from inspecting the Chrome Web Store. Open a normal website and try again.";
    }
    if (lower.indexOf("no tab") !== -1 || lower.indexOf("tab was closed") !== -1 || lower.indexOf("cannot be found") !== -1) {
      return "That tab is no longer available. Reopen the website and try again.";
    }
    if (lower.indexOf("cannot access") !== -1 || lower.indexOf("permission") !== -1 || lower.indexOf("host") !== -1) {
      return "The browser blocked access to this page. Browser pages and the Chrome Web Store cannot be inspected. For local files, enable “Allow access to file URLs” in the extension's Details.";
    }
    return "The check could not be completed. Reload the page and try again.";
  }

  /* ======================================================================
   * PERMISSIONS TAB
   * ==================================================================== */

  /*
   * Runs inside the active tab via chrome.scripting.executeScript, so it must
   * be self-contained (no variables from this file). It asks the Permissions
   * API about the WEBSITE's origin and never triggers a prompt.
   */
  async function readPagePermissions() {
    var names = ["geolocation", "camera", "microphone", "notifications"];
    var ids = ["location", "camera", "microphone", "notifications"];
    var results = [];

    if (!navigator.permissions || typeof navigator.permissions.query !== "function") {
      return ids.map(function (id) {
        return { id: id, state: "unsupported" };
      });
    }

    for (var i = 0; i < names.length; i++) {
      try {
        var status = await navigator.permissions.query({ name: names[i] });
        var value = status && status.state;
        results.push({
          id: ids[i],
          state: value === "granted" || value === "denied" || value === "prompt" ? value : "unavailable"
        });
      } catch (error) {
        var errorName = error && error.name ? error.name : "";
        var unsupported = errorName === "TypeError" || errorName === "NotSupportedError";
        results.push({ id: ids[i], state: unsupported ? "unsupported" : "unavailable" });
      }
    }
    return results;
  }

  function renderScanReport() {
    if (!Array.isArray(state.results)) {
      return;
    }

    // Recomputed on every render, so changing the category updates verdicts
    // immediately without scanning the page again.
    var summary = rules.summarize(state.results, state.categoryId);
    var category = rules.getCategory(state.categoryId);

    els.scanCategoryChip.textContent = category.label;

    renderPermissionCards(els.scanPermissionList, summary.items, function (item) {
      openDetail(item.id, { categoryId: category.id, state: item.state });
    });

    renderSummary(els.scanSummary, [
      { value: summary.granted, label: "Granted", tone: "granted" },
      { value: summary.denied, label: "Denied", tone: "denied" },
      { value: summary.prompt, label: "Awaiting decision", tone: "prompt" },
      { value: summary.needsReview, label: "Needs review", tone: "review" }
    ]);

    els.scanAssessment.textContent = rules.buildScanAssessment(summary, category.id);
    els.scanReport.hidden = false;
  }

  async function runScan() {
    if (state.scanning) {
      return;
    }

    hideAlert(els.scanError);
    state.categoryId = els.siteCategory.value || rules.DEFAULT_CATEGORY_ID;

    var tabId = await getInspectableTabId(els.scanError, els.scanErrorText, "permission");
    if (tabId === null) {
      return;
    }

    state.results = null;
    els.scanReport.hidden = true;
    els.scanEmpty.hidden = false;
    state.scanning = true;
    setButtonBusy(els.scanButton, els.scanSpinner, els.scanButtonLabel, true, "Checking…", "Check permissions");

    try {
      var results = await api.scripting.executeScript({
        target: { tabId: tabId },
        func: readPagePermissions
      });
      var raw = results && results.length > 0 ? results[0].result : null;
      if (!Array.isArray(raw)) {
        throw new Error("EMPTY_RESULT");
      }

      state.results = raw;
      renderScanReport();
      els.scanEmpty.hidden = true;
      scrollToNode(els.scanReport);
    } catch (error) {
      state.results = null;
      els.scanReport.hidden = true;
      els.scanEmpty.hidden = false;
      showAlert(els.scanError, els.scanErrorText, explainPageAccessError(error));
    } finally {
      state.scanning = false;
      setButtonBusy(els.scanButton, els.scanSpinner, els.scanButtonLabel, false, "Checking…", "Check permissions");
    }
  }

  /* ======================================================================
   * TRACKERS TAB
   * ==================================================================== */

  /*
   * Runs inside the active tab. Collects hostnames from the page's resource
   * timings and iframe sources. Returns no page text, cookies or full paths.
   */
  function readPageTrackers() {
    var hosts = Object.create(null);
    var seenUrls = Object.create(null);
    var pageHost = location.hostname ? location.hostname.toLowerCase().replace(/\.$/, "") : "";
    var pageUrl = location.origin && location.origin !== "null" ? location.origin + "/" : "";

    function add(rawUrl) {
      if (!rawUrl) {
        return "";
      }
      try {
        var url = new URL(rawUrl, location.href);
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          return "";
        }
        var host = url.hostname.toLowerCase().replace(/\.$/, "");
        if (!host) {
          return "";
        }
        if (!hosts[host]) {
          hosts[host] = { host: host, requests: 0 };
        }
        hosts[host].requests += 1;
        return url.href;
      } catch (error) {
        return "";
      }
    }

    try {
      var entries = performance.getEntriesByType("resource") || [];
      for (var i = 0; i < entries.length; i++) {
        var countedUrl = add(entries[i].name);
        if (countedUrl) {
          seenUrls[countedUrl] = true;
        }
      }
    } catch (error) {
      // Performance API unavailable; iframe sources are still checked below.
    }

    try {
      var frames = document.querySelectorAll("iframe[src]");
      for (var j = 0; j < frames.length; j++) {
        var frameUrl = "";
        try {
          frameUrl = new URL(frames[j].src, location.href).href;
        } catch (error) {
          frameUrl = "";
        }
        // An iframe can appear in both lists; count it only once.
        if (frameUrl && !seenUrls[frameUrl]) {
          add(frames[j].src);
          seenUrls[frameUrl] = true;
        }
      }
    } catch (error) {
      // Ignore DOM access problems.
    }

    var resources = Object.keys(hosts)
      .map(function (host) {
        return hosts[host];
      })
      .sort(function (a, b) {
        return b.requests - a.requests || a.host.localeCompare(b.host);
      })
      .slice(0, 100);

    return { pageHost: pageHost, pageUrl: pageUrl, resources: resources };
  }

  function sendRuntimeMessage(message) {
    if (!api || !api.runtime || typeof api.runtime.sendMessage !== "function") {
      return Promise.reject(new Error("Runtime messaging is not available"));
    }
    // Both browser.runtime.sendMessage (Firefox) and chrome.runtime.sendMessage
    // (Chrome MV3) return a Promise when no callback is passed.
    return api.runtime.sendMessage(message);
  }

  /*
   * Chrome grants the two reputation hosts at install (they are required host
   * permissions), so this resolves without a prompt. Firefox MV3 treats host
   * permissions as user-granted, so this asks once when a tracker scan starts.
   * If the user declines, the scan still runs and reputation shows a limited
   * or unavailable result instead of breaking.
   */
  async function ensureReputationAccess() {
    if (!api || !api.permissions || typeof api.permissions.request !== "function") {
      return false;
    }
    try {
      return await api.permissions.request({
        origins: ["https://openphish.com/*", "https://rdap.org/*"]
      });
    } catch (error) {
      return false;
    }
  }

  async function loadReputation(domain, requestId) {
    var raw;
    try {
      var response = await sendRuntimeMessage({ type: "PD_CHECK_REPUTATION", host: domain });
      if (!response || !response.ok || !response.result) {
        throw new Error("Reputation lookup failed");
      }
      raw = response.result;
    } catch (error) {
      raw = { openphish: "unavailable", domainAgeDays: null };
    }

    // A newer tracker scan may have started while we were waiting.
    if (requestId !== state.reputationRequestId) {
      return;
    }

    state.reputation = trackers.classifyReputation(raw);
    renderTrackerReport();
  }

  function resetCookieState(notice) {
    state.cookiesChecked = false;
    state.cookieNamesByDomain = {};
    state.firstPartyCookieCount = 0;
    state.cookieNotice = notice || "";
  }

  function buildTrackerSummary() {
    var cookieCounts = {};
    Object.keys(state.cookieNamesByDomain).forEach(function (domain) {
      cookieCounts[domain] = state.cookieNamesByDomain[domain].length;
    });

    return trackers.summarizeTrackers({
      items: state.tracker.items,
      totalDomains: state.tracker.totalDomains,
      truncated: state.tracker.truncated,
      cookiesChecked: state.cookiesChecked,
      cookieCounts: cookieCounts,
      firstPartyCookieCount: state.firstPartyCookieCount
    });
  }

  function renderReputation() {
    var reputation = state.reputation || trackers.loadingReputation();
    els.reputationCard.dataset.state = reputation.tone || reputation.state || "loading";
    els.reputationDomain.textContent = state.tracker.baseDomain;
    els.reputationBadge.textContent = reputation.label;
    els.reputationSummary.textContent = reputation.summary;
    els.reputationMeta.textContent =
      reputation.openphishLabel +
      " · " +
      reputation.ageChip +
      (reputation.registrationYear ? " · since " + reputation.registrationYear : "");
  }

  function renderTrackerDomains() {
    els.trackerDomainList.replaceChildren();

    state.tracker.items.forEach(function (item) {
      var known = item.known;
      var card = el("div", "permission-card tracker-card tone-" + (known ? "known" : "foreign"));
      card.dataset.domain = item.domain;
      card.dataset.knownTracker = known ? "true" : "false";
      card.title = "Loaded from: " + item.hosts.join(", ");

      var iconWrap = el("span", "permission-icon");
      iconWrap.appendChild(iconUse(known ? "alert" : "trackers"));

      var main = el("span", "permission-main");
      main.appendChild(el("span", "permission-name", item.domain));

      var requestsText = item.requests + (item.requests === 1 ? " request" : " requests");
      main.appendChild(
        el("span", "permission-tagline", known ? item.name + " · " + requestsText : requestsText)
      );

      if (state.cookiesChecked) {
        var names = state.cookieNamesByDomain[item.domain] || [];
        var cookieLine = el("span", "tracker-cookie-line" + (names.length > 0 ? " is-found" : ""));
        cookieLine.appendChild(iconUse("cookie"));
        var text = "No cookies found";
        if (names.length > 0) {
          var more = names.length > 3 ? " +" + (names.length - 3) + " more" : "";
          text = names.length + (names.length === 1 ? " cookie: " : " cookies: ") + names.slice(0, 3).join(", ") + more;
        }
        cookieLine.appendChild(document.createTextNode(text));
        main.appendChild(cookieLine);
      }

      var side = el("span", "permission-side");
      var tag = el("span", "tracker-tag " + (known ? "tracker-tag-known" : "tracker-tag-foreign"));
      tag.appendChild(iconUse(known ? "alert" : "trackers"));
      tag.appendChild(document.createTextNode(known ? "Known tracker" : "Third party"));
      side.appendChild(tag);

      card.appendChild(iconWrap);
      card.appendChild(main);
      card.appendChild(side);
      els.trackerDomainList.appendChild(card);
    });
  }

  function renderCookiePanel(summary) {
    var checking = state.cookieChecking;
    var idleLabel = state.cookiesChecked ? "Refresh" : "Check cookies";
    setButtonBusy(els.cookieButton, els.cookieSpinner, els.cookieButtonLabel, checking, "Reading…", idleLabel);

    els.cookieSummaryText.className = "";
    if (checking) {
      els.cookieSummaryText.textContent = "Waiting for the browser…";
    } else if (state.cookieNotice) {
      els.cookieSummaryText.className = "is-warn";
      els.cookieSummaryText.textContent = state.cookieNotice;
    } else if (state.cookiesChecked) {
      els.cookieSummaryText.className = "is-good";
      els.cookieSummaryText.textContent =
        summary.firstPartyCookies +
        " first-party · " +
        summary.thirdPartyCookies +
        " third-party " +
        (summary.thirdPartyCookies === 1 ? "cookie" : "cookies") +
        " across " +
        summary.domainsWithCookies +
        " " +
        (summary.domainsWithCookies === 1 ? "domain" : "domains") +
        ".";
    } else {
      els.cookieSummaryText.textContent = "Not checked.";
    }

    els.cookieNote.textContent = "Names and counts only. Cookie values are discarded.";
  }

  function renderTrackerReport() {
    if (!state.tracker) {
      return;
    }

    var tracker = state.tracker;
    var summary = buildTrackerSummary();

    els.trackerChip.textContent = tracker.truncated
      ? "Top " + tracker.items.length + " of " + tracker.totalDomains
      : tracker.totalDomains + (tracker.totalDomains === 1 ? " domain" : " domains");

    renderReputation();
    renderTrackerDomains();
    els.trackerZero.hidden = tracker.items.length > 0;
    els.trackerDomainList.hidden = tracker.items.length === 0;
    renderCookiePanel(summary);

    renderSummary(els.trackerSummary, [
      {
        value: summary.domains,
        label: "Third-party domains",
        tone: summary.domains > 0 ? "review" : "clear"
      },
      {
        value: summary.knownTrackers,
        label: "Known trackers",
        tone: summary.knownTrackers > 0 ? "caution" : "clear"
      },
      {
        value: summary.cookiesChecked ? summary.thirdPartyCookies : "—",
        label: "Third-party cookies",
        tone: !summary.cookiesChecked ? "neutral" : summary.thirdPartyCookies > 0 ? "caution" : "clear"
      }
    ]);

    els.trackerAssessment.textContent = trackers.buildTrackerAssessment(summary, {
      items: tracker.items
    });

    els.trackerReport.hidden = false;
  }

  async function runTrackerScan() {
    if (state.trackerScanning) {
      return;
    }

    hideAlert(els.trackerError);

    // Any reputation reply still in flight belongs to an older scan.
    state.reputationRequestId += 1;
    var requestId = state.reputationRequestId;

    // Keep this before other awaits: Firefox needs the click gesture to show
    // its host-permission prompt. Chrome resolves immediately.
    await ensureReputationAccess();

    var tabId = await getInspectableTabId(els.trackerError, els.trackerErrorText, "tracker");
    if (tabId === null) {
      return;
    }

    state.tracker = null;
    state.reputation = null;
    state.cookieChecking = false;
    resetCookieState("");
    els.trackerReport.hidden = true;
    els.trackerEmpty.hidden = false;
    state.trackerScanning = true;
    setButtonBusy(els.trackerScanButton, els.trackerSpinner, els.trackerScanLabel, true, "Scanning…", "Scan third-party domains");

    try {
      var results = await api.scripting.executeScript({
        target: { tabId: tabId },
        func: readPageTrackers
      });
      var raw = results && results.length > 0 ? results[0].result : null;
      if (!raw || !Array.isArray(raw.resources) || !raw.pageHost) {
        throw new Error("EMPTY_RESULT");
      }

      var grouped = trackers.groupThirdPartyDomains(raw.pageHost, raw.resources);
      var baseDomain = trackers.getRegistrableDomain(raw.pageHost);

      state.tracker = {
        pageHost: raw.pageHost,
        pageUrl: raw.pageUrl,
        baseDomain: baseDomain,
        items: grouped.items,
        totalDomains: grouped.totalDomains,
        truncated: grouped.truncated
      };
      state.reputation = trackers.loadingReputation();

      els.trackerEmpty.hidden = true;
      renderTrackerReport();
      scrollToNode(els.trackerReport);

      // The reputation card updates itself when the worker answers.
      loadReputation(baseDomain, requestId);
    } catch (error) {
      state.tracker = null;
      state.reputation = null;
      els.trackerReport.hidden = true;
      els.trackerEmpty.hidden = false;
      showAlert(els.trackerError, els.trackerErrorText, explainPageAccessError(error));
    } finally {
      state.trackerScanning = false;
      setButtonBusy(els.trackerScanButton, els.trackerSpinner, els.trackerScanLabel, false, "Scanning…", "Scan third-party domains");
    }
  }

  /*
   * Return the unique cookie names stored for one or more URLs.
   * Only name and domain are read; cookie values are never kept.
   */
  async function getUniqueCookieNames(urls) {
    var seen = Object.create(null);
    var names = [];

    for (var i = 0; i < urls.length; i++) {
      try {
        var cookies = await api.cookies.getAll({ url: urls[i] });
        (cookies || []).forEach(function (cookie) {
          var name = String(cookie && cookie.name ? cookie.name : "").slice(0, 80);
          var key = name + "|" + String(cookie && cookie.domain ? cookie.domain : "");
          if (name && !seen[key]) {
            seen[key] = true;
            names.push(name);
          }
        });
      } catch (error) {
        // Skip URLs Chrome cannot read; other URLs still count.
      }
    }
    return names;
  }

  async function runCookieCheck() {
    if (!state.tracker || state.cookieChecking) {
      return;
    }

    var origins = trackers.buildCookieOrigins(state.tracker.pageUrl, state.tracker.items);

    state.cookieChecking = true;
    state.cookieNotice = "";
    renderTrackerReport();

    // Ask for permission FIRST: Chrome only shows the prompt during the click.
    var granted = false;
    var requestFailed = false;
    if (!api || !api.permissions || typeof api.permissions.request !== "function" || origins.length === 0) {
      requestFailed = true;
    } else {
      try {
        granted = await api.permissions.request({ permissions: ["cookies"], origins: origins });
      } catch (error) {
        requestFailed = true;
      }
    }

    if (!granted) {
      state.cookieChecking = false;
      resetCookieState(
        requestFailed
          ? "The browser could not request cookie access, so no cookies were read."
          : "Permission was not granted, so no cookies were read."
      );
      renderTrackerReport();
      return;
    }

    if (!api.cookies || typeof api.cookies.getAll !== "function") {
      state.cookieChecking = false;
      resetCookieState("This browser did not expose the cookies API, so no cookies were read.");
      renderTrackerReport();
      return;
    }

    try {
      var namesByDomain = {};
      var pageNames = await getUniqueCookieNames([state.tracker.pageUrl]);

      for (var i = 0; i < state.tracker.items.length; i++) {
        var item = state.tracker.items[i];
        var urls = ["https://" + item.domain + "/"];
        item.hosts.forEach(function (host) {
          var hostUrl = "https://" + host + "/";
          if (urls.indexOf(hostUrl) === -1) {
            urls.push(hostUrl);
          }
        });
        namesByDomain[item.domain] = await getUniqueCookieNames(urls);
      }

      state.firstPartyCookieCount = pageNames.length;
      state.cookieNamesByDomain = namesByDomain;
      state.cookiesChecked = true;
      state.cookieNotice = "";
    } catch (error) {
      resetCookieState("The cookie check could not be completed.");
    }

    state.cookieChecking = false;
    renderTrackerReport();
  }

  /* ======================================================================
   * PERMISSION DETAILS DIALOG
   * ==================================================================== */

  function openDetail(permissionId, context) {
    var permission = rules.PERMISSIONS[permissionId];
    if (!permission) {
      return;
    }

    var explanation = rules.explainVerdict(permissionId, context.categoryId || rules.DEFAULT_CATEGORY_ID);
    var hasState = Boolean(context.state && rules.STATUS_META[context.state]);

    state.lastFocused = document.activeElement;

    els.detailIcon.replaceChildren(iconUse(permission.icon));
    els.detailTitle.textContent = permission.name;
    els.detailTagline.textContent = permission.tagline;

    els.detailBadges.replaceChildren();
    if (hasState) {
      els.detailBadges.appendChild(statusPill(context.state));
    }
    els.detailBadges.appendChild(verdictBadge(explanation.verdict));

    els.detailAllows.textContent = permission.allows;
    els.detailWhy.textContent = permission.why;
    els.detailConsider.replaceChildren();
    permission.consider.forEach(function (tip) {
      els.detailConsider.appendChild(el("li", "", tip));
    });

    els.detailVerdictReason.textContent = explanation.reason;
    els.detailVerdictDisclaimer.textContent = explanation.disclaimer;
    els.detailStatusNote.textContent = hasState
      ? rules.STATUS_META[context.state].description +
        " A status shows the browser's current setting for this site. It does not show whether the site has asked for or used the permission."
      : "No browser permission state was available for this permission.";

    els.detailModal.hidden = false;
    document.body.classList.add("modal-open");
    els.detailClose.focus();
  }

  function closeDetail() {
    if (els.detailModal.hidden) {
      return;
    }
    els.detailModal.hidden = true;
    document.body.classList.remove("modal-open");
    if (state.lastFocused && document.contains(state.lastFocused)) {
      state.lastFocused.focus();
    }
    state.lastFocused = null;
  }

  function handleModalKeydown(event) {
    if (els.detailModal.hidden) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeDetail();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }

    // a[href], not [href]: SVG <use href="..."> is not keyboard-focusable.
    var focusable = els.detailModal.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    if (focusable.length === 0) {
      return;
    }

    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || !els.detailModal.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /* ======================================================================
   * TABS, EVENTS AND START-UP
   * ==================================================================== */

  function switchTab(tabName, moveFocus) {
    els.tabButtons.forEach(function (button) {
      var active = button.dataset.tab === tabName;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
      if (active && moveFocus) {
        button.focus();
      }
    });
    Object.keys(els.panels).forEach(function (name) {
      els.panels[name].hidden = name !== tabName;
    });
  }

  function handleTabKeydown(event) {
    var current = els.tabButtons.indexOf(event.currentTarget);
    var next = null;
    if (event.key === "ArrowRight") {
      next = (current + 1) % els.tabButtons.length;
    } else if (event.key === "ArrowLeft") {
      next = (current - 1 + els.tabButtons.length) % els.tabButtons.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = els.tabButtons.length - 1;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    switchTab(els.tabButtons[next].dataset.tab, true);
  }

  function bindEvents() {
    els.tabButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        switchTab(button.dataset.tab, false);
      });
      button.addEventListener("keydown", handleTabKeydown);
    });

    els.scanButton.addEventListener("click", runScan);
    els.siteCategory.addEventListener("change", function () {
      state.categoryId = els.siteCategory.value || rules.DEFAULT_CATEGORY_ID;
      if (Array.isArray(state.results)) {
        renderScanReport();
      }
    });

    els.trackerScanButton.addEventListener("click", runTrackerScan);
    els.cookieButton.addEventListener("click", runCookieCheck);

    els.detailClose.addEventListener("click", closeDetail);
    els.detailModal.addEventListener("click", function (event) {
      if (event.target === els.detailModal) {
        closeDetail();
      }
    });
    els.detailModal.addEventListener("keydown", handleModalKeydown);
  }

  function init() {
    els.siteCategory.replaceChildren();
    rules.CATEGORIES.forEach(function (category) {
      var option = document.createElement("option");
      option.value = category.id;
      option.textContent = category.label;
      els.siteCategory.appendChild(option);
    });
    els.siteCategory.value = rules.DEFAULT_CATEGORY_ID;
    state.categoryId = els.siteCategory.value;

    renderTabInfo();
    bindEvents();
    loadActiveTab();
  }

  init();
})();
