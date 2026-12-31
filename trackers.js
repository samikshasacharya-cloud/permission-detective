/*
 * Permission Detective - third-party tracker and reputation logic
 * ------------------------------------------------------------------
 * Pure data and pure functions, like rules.js: no DOM, no Chrome API calls.
 * popup.js uses it to group third-party domains and summarise cookies, and
 * background.js loads it with importScripts() to reuse the domain helpers.
 *
 * Honest scope of this file:
 *   - "Third-party" uses a simplified registrable-domain heuristic with a
 *     small list of common multi-part suffixes. It is NOT the full Public
 *     Suffix List, so a few unusual domains can be grouped incorrectly.
 *   - TRACKER_SIGNATURES is a small, static, non-exhaustive list of well-known
 *     analytics/advertising domains. "Known tracker" means "on this sample
 *     list", not "proven to track you". "Not listed" does not mean safe.
 *   - Reputation uses OpenPhish's public phishing feed plus RDAP registration
 *     data. Neither source is a complete reputation database.
 */
(function (root, factory) {
  "use strict";

  // Browser popup / service worker: globalThis.TrackerDetective
  // Node tests: require("./trackers.js")
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.TrackerDetective = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var MAX_THIRD_PARTY_DOMAINS = 20;

  /*
   * Common two-label public suffixes plus a few private suffixes where each
   * subdomain is really a separate site (github.io, vercel.app, ...).
   * Kept deliberately small so a beginner can read it. For anything unusual,
   * the helper below falls back to the last two labels.
   */
  var MULTI_PART_SUFFIXES = [
    "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
    "co.jp", "ne.jp", "or.jp", "ac.jp", "go.jp",
    "com.au", "net.au", "org.au", "edu.au", "gov.au",
    "co.nz", "net.nz", "org.nz", "co.in", "net.in", "org.in",
    "com.br", "com.cn", "com.mx", "com.sg", "com.hk", "com.tw",
    "com.tr", "com.ar", "com.co", "com.pe", "com.ua", "com.my",
    "com.ph", "com.vn", "com.pk", "com.eg", "com.sa", "com.ng",
    "co.za", "co.kr", "co.id", "co.il", "co.th", "co.ke",
    // Private suffixes: each subdomain is a distinct registrable site.
    "github.io", "netlify.app", "vercel.app", "pages.dev", "workers.dev",
    "web.app", "firebaseapp.com", "blogspot.com", "appspot.com",
    "herokuapp.com", "azurewebsites.net", "cloudfront.net"
  ];

  /*
   * A small sample of well-known analytics, advertising and tag-management
   * domains. Keyed by registrable domain. This is intentionally NOT a full
   * blocklist: real tracker lists are thousands of entries and change daily.
   * Adding entries here is easy and is a good first contribution.
   */
  var TRACKER_SIGNATURES = {
    "google-analytics.com": { name: "Google Analytics", category: "Analytics" },
    "googletagmanager.com": { name: "Google Tag Manager", category: "Tag manager" },
    "doubleclick.net": { name: "Google DoubleClick", category: "Advertising" },
    "googlesyndication.com": { name: "Google Ads", category: "Advertising" },
    "googleadservices.com": { name: "Google Ads", category: "Advertising" },
    "facebook.net": { name: "Meta Pixel / plugins", category: "Advertising & social" },
    "hotjar.com": { name: "Hotjar", category: "Session analytics" },
    "clarity.ms": { name: "Microsoft Clarity", category: "Session analytics" },
    "scorecardresearch.com": { name: "Comscore", category: "Analytics" },
    "quantserve.com": { name: "Quantcast", category: "Analytics & advertising" },
    "adnxs.com": { name: "Xandr / AppNexus", category: "Advertising" },
    "criteo.com": { name: "Criteo", category: "Advertising" },
    "taboola.com": { name: "Taboola", category: "Content ads" },
    "outbrain.com": { name: "Outbrain", category: "Content ads" },
    "amazon-adsystem.com": { name: "Amazon Ads", category: "Advertising" },
    "pubmatic.com": { name: "PubMatic", category: "Advertising" },
    "rubiconproject.com": { name: "Magnite", category: "Advertising" },
    "openx.net": { name: "OpenX", category: "Advertising" },
    "casalemedia.com": { name: "Index Exchange", category: "Advertising" },
    "adsrvr.org": { name: "The Trade Desk", category: "Advertising" },
    "demdex.net": { name: "Adobe Audience Manager", category: "Analytics & advertising" },
    "omtrdc.net": { name: "Adobe Analytics", category: "Analytics" },
    "segment.io": { name: "Twilio Segment", category: "Customer data" },
    "segment.com": { name: "Twilio Segment", category: "Customer data" },
    "mixpanel.com": { name: "Mixpanel", category: "Product analytics" },
    "amplitude.com": { name: "Amplitude", category: "Product analytics" },
    "fullstory.com": { name: "FullStory", category: "Session analytics" },
    "newrelic.com": { name: "New Relic", category: "Monitoring" },
    "nr-data.net": { name: "New Relic", category: "Monitoring" },
    "cloudflareinsights.com": { name: "Cloudflare Insights", category: "Analytics" },
    "addthis.com": { name: "AddThis", category: "Social sharing" },
    "sharethis.com": { name: "ShareThis", category: "Social sharing" },
    "tealiumiq.com": { name: "Tealium", category: "Tag manager" },
    "ensighten.com": { name: "Ensighten", category: "Tag manager" },
    "ads-twitter.com": { name: "X / Twitter Ads", category: "Advertising" }
  };

  function cleanHost(value) {
    return String(value || "").trim().toLowerCase().replace(/\.$/, "");
  }

  function isIpHost(host) {
    // IPv4 or bracketed IPv6. URL.hostname returns IPv6 in brackets in Chrome.
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.charAt(0) === "[";
  }

  /**
   * Simplified "registrable domain" (roughly eTLD+1):
   *   www.shop.example.co.uk -> example.co.uk
   *   static.bbc.co.uk       -> bbc.co.uk
   *   a.b.example.com        -> example.com
   *   foo.github.io          -> foo.github.io (each GitHub Pages site differs)
   *   127.0.0.1 / localhost  -> unchanged
   */
  function getRegistrableDomain(host) {
    var cleaned = cleanHost(host);
    if (!cleaned) {
      return "";
    }
    if (isIpHost(cleaned) || cleaned.indexOf(".") === -1) {
      return cleaned;
    }

    var parts = cleaned.split(".");
    if (parts.length <= 2) {
      return cleaned;
    }

    var lastTwo = parts[parts.length - 2] + "." + parts[parts.length - 1];
    if (MULTI_PART_SUFFIXES.indexOf(lastTwo) !== -1 && parts.length >= 3) {
      return parts[parts.length - 3] + "." + lastTwo;
    }
    return lastTwo;
  }

  function isThirdParty(pageHost, resourceHost) {
    var pageBase = getRegistrableDomain(pageHost);
    var resourceBase = getRegistrableDomain(resourceHost);
    return Boolean(pageBase && resourceBase && pageBase !== resourceBase);
  }

  function getTrackerInfo(host) {
    var base = getRegistrableDomain(host);
    var signature = TRACKER_SIGNATURES[base];
    if (!signature) {
      return { known: false, name: "", category: "" };
    }
    return { known: true, name: signature.name, category: signature.category };
  }

  /**
   * Group resource hosts into third-party registrable domains.
   *
   * @param {string} pageHost - hostname of the page being inspected
   * @param {Array} resources - [{host: "www.google-analytics.com", requests: 2}, ...]
   * @returns {{items: Array, totalDomains: number, shown: number, truncated: boolean}}
   */
  function groupThirdPartyDomains(pageHost, resources) {
    var pageBase = getRegistrableDomain(pageHost);
    var groups = Object.create(null);

    if (Array.isArray(resources)) {
      resources.forEach(function (entry) {
        if (!entry || typeof entry !== "object") {
          return;
        }
        var host = cleanHost(entry.host);
        if (!host || host.indexOf(" ") !== -1) {
          return;
        }
        var base = getRegistrableDomain(host);
        if (!base || base === pageBase) {
          return; // first-party (or unusable)
        }

        var requests = Number(entry.requests);
        if (!isFinite(requests) || requests < 1) {
          requests = 1;
        }
        requests = Math.floor(requests);

        if (!groups[base]) {
          groups[base] = { domain: base, requests: 0, hosts: [] };
        }
        groups[base].requests += requests;
        if (groups[base].hosts.indexOf(host) === -1) {
          groups[base].hosts.push(host);
        }
      });
    }

    var items = Object.keys(groups).map(function (base) {
      var group = groups[base];
      var tracker = getTrackerInfo(base);
      group.hosts.sort();
      group.known = tracker.known;
      group.name = tracker.name;
      group.category = tracker.category;
      return group;
    });

    // Known trackers first, then busiest domains; alphabetical tie-breaker.
    items.sort(function (a, b) {
      if (a.known !== b.known) {
        return a.known ? -1 : 1;
      }
      if (b.requests !== a.requests) {
        return b.requests - a.requests;
      }
      return a.domain.localeCompare(b.domain);
    });

    return {
      items: items.slice(0, MAX_THIRD_PARTY_DOMAINS),
      totalDomains: items.length,
      shown: Math.min(items.length, MAX_THIRD_PARTY_DOMAINS),
      truncated: items.length > MAX_THIRD_PARTY_DOMAINS
    };
  }

  /**
   * Chrome match pattern covering a domain and its subdomains, in both HTTP
   * and HTTPS, for the optional cookie-access request.
   */
  function cookieOriginForDomain(host) {
    var base = getRegistrableDomain(host);
    if (!base) {
      return "";
    }
    // Wildcard subdomains do not work for IP addresses or single-label hosts.
    if (isIpHost(base) || base.indexOf(".") === -1) {
      return "*://" + base + "/*";
    }
    return "*://*." + base + "/*";
  }

  /**
   * Build the unique origin patterns needed to read cookies for the page and
   * every third-party domain found. Used only for chrome.permissions.request.
   */
  function buildCookieOrigins(pageUrl, items) {
    var origins = [];
    var seen = Object.create(null);

    function add(host) {
      var origin = cookieOriginForDomain(host);
      if (origin && !seen[origin]) {
        seen[origin] = true;
        origins.push(origin);
      }
    }

    try {
      var url = new URL(pageUrl);
      if (url.protocol === "http:" || url.protocol === "https:") {
        add(url.hostname);
      }
    } catch (error) {
      // Ignore an unparseable page URL; third-party origins are still added.
    }

    if (Array.isArray(items)) {
      items.forEach(function (item) {
        if (item && item.domain) {
          add(item.domain);
        }
      });
    }

    return origins;
  }

  /* ----------------------------------------------------------------------
   * DOMAIN REPUTATION
   * -------------------------------------------------------------------- */

  function formatDomainAge(days) {
    if (typeof days !== "number" || !isFinite(days) || days < 0) {
      return "Age unavailable";
    }
    days = Math.floor(days);
    if (days === 0) {
      return "Registered today";
    }
    if (days < 30) {
      return days + (days === 1 ? " day old" : " days old");
    }
    if (days < 365) {
      var months = Math.max(1, Math.floor(days / 30.4375));
      return "About " + months + (months === 1 ? " month old" : " months old");
    }
    var years = Math.max(1, Math.floor(days / 365.25));
    return "About " + years + (years === 1 ? " year old" : " years old");
  }

  /**
   * Turn raw facts from background.js into an educational reputation card.
   *
   * raw = {
   *   openphish: "listed" | "not-listed" | "unavailable",
   *   domainAgeDays: number | null,
   *   registrationDate: ISO string | null
   * }
   */
  function classifyReputation(raw) {
    raw = raw || {};

    var openphish =
      raw.openphish === "listed" || raw.openphish === "not-listed" || raw.openphish === "unavailable"
        ? raw.openphish
        : "unavailable";
    var ageDays =
      typeof raw.domainAgeDays === "number" && isFinite(raw.domainAgeDays) && raw.domainAgeDays >= 0
        ? Math.floor(raw.domainAgeDays)
        : null;

    var ageText = formatDomainAge(ageDays);
    var ageChip = ageDays === null ? "Age: unavailable" : "Age: " + ageText.toLowerCase();
    var openphishLabel =
      openphish === "listed"
        ? "OpenPhish: listed"
        : openphish === "not-listed"
          ? "OpenPhish: not listed"
          : "OpenPhish: unavailable";

    var registrationYear = null;
    if (raw.registrationDate) {
      var parsed = new Date(raw.registrationDate);
      if (!isNaN(parsed.getTime())) {
        registrationYear = parsed.getUTCFullYear();
      }
    }

    var state;
    var label;
    var tone;
    var summary;

    if (openphish === "listed") {
      state = "danger";
      label = "Listed in OpenPhish feed";
      tone = "danger";
      summary =
        "This domain appears in OpenPhish's public phishing feed. Treat the site with high caution and avoid entering passwords or payment details.";
    } else if (ageDays !== null && ageDays < 30) {
      state = "caution";
      label = "Newly registered domain";
      tone = "caution";
      summary =
        "The domain is " +
        ageText.toLowerCase() +
        "." +
        (openphish === "not-listed"
          ? " It is not in OpenPhish's current public feed, but new domains are often used in scams."
          : " New domains are often used in scams. The OpenPhish feed could not be read.");
    } else if (openphish === "not-listed" && ageDays !== null) {
      state = "clear";
      label = "No warning found";
      tone = "clear";
      summary =
        "The domain is not in OpenPhish's current public feed and is " +
        ageText.toLowerCase() +
        ". No warning is not a guarantee of safety.";
    } else if (openphish === "not-listed") {
      state = "limited";
      label = "Not listed; age unavailable";
      tone = "limited";
      summary =
        "The domain is not in OpenPhish's current public feed. Its registration age could not be read from RDAP, so this is a limited result.";
    } else if (ageDays !== null) {
      state = "limited";
      label = "Feed unavailable";
      tone = "limited";
      summary =
        "OpenPhish's public feed could not be read, so the phishing-list check is missing. RDAP reports the domain is " +
        ageText.toLowerCase() +
        ". Try again later.";
    } else {
      state = "unavailable";
      label = "Reputation unavailable";
      tone = "unavailable";
      summary =
        "Neither OpenPhish's public feed nor RDAP could be reached. This says nothing about the site's safety — try again later.";
    }

    return {
      state: state,
      label: label,
      tone: tone,
      summary: summary,
      openphish: openphish,
      openphishLabel: openphishLabel,
      ageDays: ageDays,
      ageText: ageText,
      ageChip: ageChip,
      registrationYear: registrationYear
    };
  }

  function loadingReputation() {
    return {
      state: "loading",
      label: "Checking…",
      tone: "loading",
      summary: "Looking up the domain in OpenPhish's public feed and RDAP…",
      openphish: "unavailable",
      openphishLabel: "OpenPhish: checking…",
      ageDays: null,
      ageText: "Age unavailable",
      ageChip: "Age: checking…",
      registrationYear: null
    };
  }

  /* ----------------------------------------------------------------------
   * TRACKER SUMMARY + ASSESSMENT
   * -------------------------------------------------------------------- */

  /**
   * input = {
   *   items, totalDomains, truncated,
   *   cookiesChecked, cookieCounts: { "domain": count }, firstPartyCookieCount
   * }
   */
  function summarizeTrackers(input) {
    input = input || {};
    var items = Array.isArray(input.items) ? input.items : [];
    var totalDomains =
      typeof input.totalDomains === "number" ? input.totalDomains : items.length;
    var knownTrackers = 0;

    items.forEach(function (item) {
      if (item && item.known) {
        knownTrackers += 1;
      }
    });

    var cookiesChecked = Boolean(input.cookiesChecked);
    var thirdPartyCookies = null;
    var domainsWithCookies = 0;

    if (cookiesChecked) {
      thirdPartyCookies = 0;
      var counts = input.cookieCounts || {};
      items.forEach(function (item) {
        var count = Number(counts[item.domain]) || 0;
        thirdPartyCookies += count;
        if (count > 0) {
          domainsWithCookies += 1;
        }
      });
    }

    return {
      domains: totalDomains,
      shownDomains: items.length,
      truncated: Boolean(input.truncated),
      knownTrackers: knownTrackers,
      cookiesChecked: cookiesChecked,
      thirdPartyCookies: thirdPartyCookies,
      domainsWithCookies: domainsWithCookies,
      firstPartyCookies: cookiesChecked ? Number(input.firstPartyCookieCount) || 0 : null
    };
  }

  /**
   * Short "Detective's take" for the tracker report.
   * Reputation has its own card, so it is not repeated here.
   */
  function buildTrackerAssessment(summary, input) {
    input = input || {};
    var items = Array.isArray(input.items) ? input.items : [];
    var parts = [];

    if (summary.domains === 0) {
      parts.push("No third-party domains were visible. Blocked or background requests can still be missed.");
    } else {
      parts.push(
        "This page loaded " +
          summary.domains +
          " third-party " +
          (summary.domains === 1 ? "domain" : "domains") +
          (summary.truncated ? " (top " + summary.shownDomains + " listed)" : "") +
          "."
      );

      if (summary.knownTrackers > 0) {
        var names = items
          .filter(function (item) {
            return item && item.known;
          })
          .map(function (item) {
            return item.name;
          });
        parts.push(
          summary.knownTrackers +
            (summary.knownTrackers === 1 ? " is" : " are") +
            " on the small tracker sample list: " +
            names.join(", ") +
            "."
        );
      } else {
        parts.push("None is on the small tracker sample list, which does not mean they are safe.");
      }
    }

    if (!summary.cookiesChecked) {
      parts.push("Cookies have not been checked.");
    } else if (summary.thirdPartyCookies > 0) {
      parts.push(
        summary.thirdPartyCookies +
          " third-party " +
          (summary.thirdPartyCookies === 1 ? "cookie was" : "cookies were") +
          " found across " +
          summary.domainsWithCookies +
          " " +
          (summary.domainsWithCookies === 1 ? "domain" : "domains") +
          " (" +
          summary.firstPartyCookies +
          " first-party). Counts do not prove tracking."
      );
    } else {
      parts.push("No third-party cookies were found; your browser's cookie blocking means this is not conclusive.");
    }

    parts.push("These are observations from one scan, not proof of tracking.");
    return parts.join(" ");
  }

  return {
    MAX_THIRD_PARTY_DOMAINS: MAX_THIRD_PARTY_DOMAINS,
    MULTI_PART_SUFFIXES: MULTI_PART_SUFFIXES,
    TRACKER_SIGNATURES: TRACKER_SIGNATURES,
    getRegistrableDomain: getRegistrableDomain,
    isThirdParty: isThirdParty,
    getTrackerInfo: getTrackerInfo,
    groupThirdPartyDomains: groupThirdPartyDomains,
    cookieOriginForDomain: cookieOriginForDomain,
    buildCookieOrigins: buildCookieOrigins,
    formatDomainAge: formatDomainAge,
    classifyReputation: classifyReputation,
    loadingReputation: loadingReputation,
    summarizeTrackers: summarizeTrackers,
    buildTrackerAssessment: buildTrackerAssessment
  };
});
