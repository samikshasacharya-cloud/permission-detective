/*
 * Permission Detective - rulebook and reasoning
 * ------------------------------------------------------------
 * This file contains NO browser calls and NO DOM code. It is plain data and
 * pure functions, which makes the "brain" of the extension easy to read and
 * easy to test. popup.js uses it; the browser loads it as a normal script and
 * the Node tests load it with require().
 *
 * To customise the detective's judgement, edit PERMISSIONS or CATEGORIES below.
 * A permission that is not listed as "expected" or "questionable" for a
 * category is automatically treated as "unusual".
 */
(function (root, factory) {
  "use strict";

  // UMD-style export: works in the browser (window.PermissionDetectiveRules)
  // and in Node.js (require("./rules.js")) with the same file.
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PermissionDetectiveRules = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // The four permissions this first version knows how to check and explain.
  // The order here is the order shown in the popup.
  var PERMISSION_IDS = ["location", "camera", "microphone", "notifications"];

  /*
   * Plain-language explanations for each permission.
   * "allows"   = what the permission gives the website access to
   * "why"      = honest examples of why a site might need it
   * "consider" = practical questions/advice before granting it
   */
  var PERMISSIONS = {
    location: {
      id: "location",
      name: "Location",
      icon: "location",
      tagline: "Where your device is",
      allows:
        "Lets the website ask your browser for your device's approximate location. Depending on your device, that estimate can come from GPS, Wi-Fi networks, mobile networks or Bluetooth beacons.",
      why:
        "Maps and directions need it to show where you are. Weather sites, nearby-search features and fitness trackers may also use it to give local results.",
      consider: [
        "Grant it only while you are using something that clearly needs your location.",
        "If your browser offers \"Allow this time\", choose that for one-off tasks such as checking a map.",
        "Websites can still estimate a rough area from your IP address without this permission.",
        "Your location can reveal where you live, work or study when combined with other information."
      ]
    },
    camera: {
      id: "camera",
      name: "Camera",
      icon: "camera",
      tagline: "What your camera sees",
      allows:
        "Lets the website ask your browser to open your camera and show what it sees. It could be used for a live video call, taking a photo or scanning a QR code.",
      why:
        "Video meetings need it. Social apps use it for photos and video, and some shopping or utility sites use it to scan barcodes or QR codes.",
      consider: [
        "Use the camera indicator light as a check: if it turns on unexpectedly, find out which tab is using it.",
        "Stop a video call or close the tab when you are finished.",
        "Cover the lens when you are not using it, especially on shared or work devices.",
        "A photo or video can contain more personal detail than you first notice, such as documents or your room."
      ]
    },
    microphone: {
      id: "microphone",
      name: "Microphone",
      icon: "microphone",
      tagline: "Sound around your device",
      allows:
        "Lets the website ask your browser to record sound from your device's microphone. This includes your voice and any background noise.",
      why:
        "Calls, voice messages, voice search and some games use it. It lets you speak in a meeting without typing.",
      consider: [
        "Grant it only when you are ready to speak or record.",
        "Calls and voice chat can capture conversations happening near you, not only your voice.",
        "Mute yourself when you are not speaking in a call.",
        "Look for the microphone indicator in the tab or address bar to see when it is in use."
      ]
    },
    notifications: {
      id: "notifications",
      name: "Notifications",
      icon: "notifications",
      tagline: "Alerts outside the tab",
      allows:
        "Lets the website send pop-up alerts to your computer through your browser, even when its tab is in the background or closed.",
      why:
        "Messaging, email, calendars and some news or shopping sites use alerts for new messages, reminders, order updates or breaking news.",
      consider: [
        "Allow alerts only for sites you really want interrupting you.",
        "Notifications can imitate system warnings or urgent security messages, so do not trust them just because they pop up.",
        "You can change or remove this permission later in your browser's site settings.",
        "A site does not need notifications to work. Declining usually only means you will not get alerts."
      ]
    }
  };

  /*
   * Status labels come from Chrome's Permissions API plus two cases that the
   * API itself does not return: "unsupported" and "unavailable".
   */
  var STATUS_META = {
    granted: {
      label: "Granted",
      description: "Your browser currently allows this site to use this permission."
    },
    denied: {
      label: "Denied",
      description:
        "Your browser currently blocks this site from using this permission. The site cannot ask again unless you change the setting."
    },
    prompt: {
      label: "Not decided yet",
      description:
        "Your browser has no saved allow or deny decision for this site. It should ask you before the permission is used."
    },
    unsupported: {
      label: "Unsupported",
      description:
        "This browser does not support checking this permission through the Permissions API."
    },
    unavailable: {
      label: "Unavailable",
      description:
        "The check could not be completed for this permission. It may be blocked by the browser or the page."
    }
  };

  // Educational verdict meanings for the permission scan.
  var VERDICTS = {
    EXPECTED: {
      label: "Expected",
      display: "EXPECTED",
      icon: "check",
      meaning: "This permission can reasonably fit the website's purpose."
    },
    QUESTIONABLE: {
      label: "Questionable",
      display: "QUESTIONABLE",
      icon: "question",
      meaning: "The user should consider whether the website really needs it."
    },
    UNUSUAL: {
      label: "Unusual",
      display: "UNUSUAL",
      icon: "alert",
      meaning: "This permission deserves closer attention."
    }
  };

  /*
   * The transparent, editable rulebook.
   * ------------------------------------------------------------
   * Each category lists which of the four permissions are:
   *   expected     -> fits the category's normal purpose
   *   questionable -> might be useful, but the user should think about it
   *   (anything else) -> unusual
   *
   * These are deliberately simple, explainable rules for a first version.
   * They are guidance based on the category the USER selected, not a scan of
   * the website's code or behaviour.
   *
   * Add or edit categories here; both dropdowns in the popup are built from
   * this list automatically. Every permission must appear at most once per
   * category (the tests check this).
   */
  var CATEGORIES = [
    {
      id: "video-meetings",
      label: "Video meetings & calls",
      examples: "Google Meet, Zoom, Teams",
      expected: ["camera", "microphone"],
      questionable: ["notifications"]
    },
    {
      id: "maps-navigation",
      label: "Maps & navigation",
      examples: "Google Maps, Waze, transit apps",
      expected: ["location"],
      questionable: ["notifications"]
    },
    {
      id: "social-media",
      label: "Social networking",
      examples: "Instagram, X, Facebook",
      expected: ["camera", "notifications"],
      questionable: ["location", "microphone"]
    },
    {
      id: "shopping",
      label: "Shopping & marketplaces",
      examples: "Amazon, eBay, Etsy",
      expected: [],
      questionable: ["location", "camera", "notifications"]
    },
    {
      id: "news",
      label: "News & reading",
      examples: "news sites, blogs, magazines",
      expected: [],
      questionable: ["notifications"]
    },
    {
      id: "learning",
      label: "Learning & documents",
      examples: "Classroom, Coursera, online docs",
      expected: ["notifications"],
      questionable: ["camera", "microphone"]
    },
    {
      id: "productivity",
      label: "Productivity & office",
      examples: "Slack, Notion, project tools",
      expected: ["notifications"],
      questionable: ["camera", "microphone"]
    },
    {
      id: "gaming",
      label: "Games & entertainment",
      examples: "browser games, voice chat",
      expected: ["microphone"],
      questionable: ["notifications"]
    },
    {
      id: "health-fitness",
      label: "Health & fitness",
      examples: "workout trackers, symptom checkers",
      expected: ["location", "notifications"],
      questionable: ["camera"]
    },
    {
      id: "finance",
      label: "Banking & finance",
      examples: "online banking, payment pages",
      expected: ["notifications"],
      questionable: ["camera", "location"]
    },
    {
      id: "tools-utilities",
      label: "Tools & utilities",
      examples: "converters, calculators, QR tools",
      expected: [],
      questionable: ["location", "camera", "notifications"]
    },
    {
      id: "not-sure",
      label: "Not sure / other",
      examples: "when the purpose is unclear",
      expected: [],
      questionable: ["location", "camera", "microphone", "notifications"]
    }
  ];

  // The category used when nothing else is chosen. With this category, every
  // permission is "questionable" because the site's purpose is unknown.
  var DEFAULT_CATEGORY_ID = "not-sure";

  /**
   * Find a category by id. Falls back to "Not sure / other" so a bad id can
   * never crash the popup.
   */
  function getCategory(categoryId) {
    var fallback = null;
    for (var i = 0; i < CATEGORIES.length; i++) {
      if (CATEGORIES[i].id === DEFAULT_CATEGORY_ID) {
        fallback = CATEGORIES[i];
      }
      if (CATEGORIES[i].id === categoryId) {
        return CATEGORIES[i];
      }
    }
    return fallback;
  }

  /**
   * Return EXPECTED, QUESTIONABLE or UNUSUAL for one permission in one
   * category. Rules are applied in this order:
   *   1. listed in expected      -> EXPECTED
   *   2. listed in questionable  -> QUESTIONABLE
   *   3. everything else         -> UNUSUAL
   */
  function getVerdict(permissionId, categoryId) {
    if (!PERMISSIONS[permissionId]) {
      return null;
    }
    var category = getCategory(categoryId);
    if (category.expected.indexOf(permissionId) !== -1) {
      return "EXPECTED";
    }
    if (category.questionable.indexOf(permissionId) !== -1) {
      return "QUESTIONABLE";
    }
    return "UNUSUAL";
  }

  /**
   * Explain why a permission received its verdict. Used in the detail panel.
   */
  function explainVerdict(permissionId, categoryId) {
    var permission = PERMISSIONS[permissionId];
    var category = getCategory(categoryId);
    var verdict = getVerdict(permissionId, categoryId);
    var categoryName = category.label.toLowerCase();
    var reason;

    if (!permission || !verdict) {
      return {
        verdict: null,
        label: "Unknown",
        tone: "unknown",
        reason: "The rulebook has no entry for this permission.",
        disclaimer: "A verdict is guidance based on the category you chose, not proof of malicious activity."
      };
    }

    if (verdict === "EXPECTED") {
      reason =
        permission.name +
        " is rated Expected for " +
        categoryName +
        " because it can reasonably fit what these sites normally do.";
    } else if (verdict === "QUESTIONABLE") {
      reason =
        permission.name +
        " is rated Questionable for " +
        categoryName +
        ": some of these sites may use it, but it is not essential to the category's core purpose.";
    } else if (verdict === "UNUSUAL") {
      reason =
        permission.name +
        " is rated Unusual for " +
        categoryName +
        ": it is not normally needed for this kind of site. Ask what the site wants it for before granting it.";
    } else {
      reason = "The rulebook has no entry for this permission.";
    }

    return {
      verdict: verdict,
      label: VERDICTS[verdict].label,
      tone: VERDICTS[verdict].tone || verdict.toLowerCase(),
      reason: reason,
      disclaimer: "A verdict is guidance based on the category you chose, not proof of malicious activity."
    };
  }

  /**
   * Turn raw check results into a complete, safe summary for one category.
   *
   * @param {Array} results - objects like { id: "location", state: "granted" }
   * @param {string} categoryId - the category the user confirmed
   * @returns {object} items plus counts used by the report cards
   */
  function summarize(results, categoryId) {
    var category = getCategory(categoryId);
    var byId = {};
    var validStates = Object.keys(STATUS_META);

    if (Array.isArray(results)) {
      results.forEach(function (entry) {
        if (entry && typeof entry.id === "string") {
          byId[entry.id] = entry;
        }
      });
    }

    // Always produce all four items in a fixed order. A missing or malformed
    // result becomes "unavailable" instead of breaking the report.
    var items = PERMISSION_IDS.map(function (id) {
      var raw = byId[id];
      var state =
        raw && validStates.indexOf(raw.state) !== -1 ? raw.state : "unavailable";
      return {
        id: id,
        name: PERMISSIONS[id].name,
        state: state,
        verdict: getVerdict(id, category.id)
      };
    });

    var summary = {
      categoryId: category.id,
      categoryLabel: category.label,
      total: items.length,
      granted: 0,
      denied: 0,
      prompt: 0,
      unsupported: 0,
      unavailable: 0,
      expected: 0,
      questionable: 0,
      unusual: 0,
      needsReview: 0,
      checkable: 0,
      grantedNeedsReview: [],
      reviewItems: [],
      items: items
    };

    items.forEach(function (item) {
      summary[item.state] += 1;
      var verdictKey = item.verdict.toLowerCase();
      if (verdictKey === "expected" || verdictKey === "questionable" || verdictKey === "unusual") {
        summary[verdictKey] += 1;
      }
      if (item.verdict === "QUESTIONABLE" || item.verdict === "UNUSUAL") {
        summary.needsReview += 1;
        summary.reviewItems.push(item);
        if (item.state === "granted") {
          summary.grantedNeedsReview.push(item);
        }
      }
    });

    // A permission has a usable browser state if Chrome answered with one of
    // granted / denied / prompt. Unsupported and unavailable are left out of
    // the "checked" count but still appear in the report.
    summary.checkable = summary.granted + summary.denied + summary.prompt;

    return summary;
  }

  /**
   * Plain-English overall paragraph for a website scan.
   */
  function buildScanAssessment(summary, categoryId) {
    var category = getCategory(categoryId);
    var categoryName = category.label.toLowerCase();
    var parts = [];

    if (summary.checkable === 0) {
      return (
        "The browser did not report a permission state for any of the four checks on this page. " +
        "This can happen in some browsers or restricted pages."
      );
    }

    if (summary.needsReview === 0) {
      parts.push(
        "For " +
          categoryName +
          ", all " +
          summary.total +
          " rulebook permissions are rated Expected. None stands out as unrelated to this kind of site."
      );
    } else {
      var named = summary.reviewItems
        .map(function (item) {
          return item.name + " (" + VERDICTS[item.verdict].label + ")";
        })
        .join(", ");
      parts.push(
        "For " +
          categoryName +
          ", " +
          summary.needsReview +
          " of " +
          summary.total +
          " rulebook permissions " +
          (summary.needsReview === 1 ? "is" : "are") +
          " rated Questionable or Unusual: " +
          named +
          "."
      );
    }

    if (summary.grantedNeedsReview.length > 0) {
      var names = summary.grantedNeedsReview
        .map(function (item) {
          return item.name;
        })
        .join(" and ");
      parts.push(
        names +
          (summary.grantedNeedsReview.length === 1 ? " is" : " are") +
          " currently granted, so " +
          (summary.grantedNeedsReview.length === 1 ? "it deserves" : "they deserve") +
          " the closest look."
      );
    } else if (summary.granted > 0) {
      parts.push(
        summary.granted +
          (summary.granted === 1 ? " permission is" : " permissions are") +
          " currently granted. Being granted only means the browser allows it, not that the site uses it responsibly."
      );
    } else {
      parts.push(
        "None of these permissions is currently granted, so the browser should ask before a site can use one."
      );
    }

    var notChecked = summary.unsupported + summary.unavailable;
    if (notChecked > 0) {
      parts.push(
        "The browser did not provide a usable state for " +
          notChecked +
          (notChecked === 1 ? " permission" : " permissions") +
          ", so " +
          (notChecked === 1 ? "its current status is" : "their current statuses are") +
          " unknown."
      );
    }

    parts.push("Verdicts are guidance based on the category you chose, not proof of malicious activity.");
    return parts.join(" ");
  }

  return {
    PERMISSION_IDS: PERMISSION_IDS,
    PERMISSIONS: PERMISSIONS,
    STATUS_META: STATUS_META,
    VERDICTS: VERDICTS,
    CATEGORIES: CATEGORIES,
    DEFAULT_CATEGORY_ID: DEFAULT_CATEGORY_ID,
    getCategory: getCategory,
    getVerdict: getVerdict,
    explainVerdict: explainVerdict,
    summarize: summarize,
    buildScanAssessment: buildScanAssessment
  };
});
