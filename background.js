/*
 * Permission Detective - background service worker
 * ------------------------------------------------------------------
 * This is the ONLY part of the extension that talks to the internet, and it
 * exists for one job: the "Check reputation" feature.
 *
 * It contacts two free, keyless sources:
 *   1. OpenPhish public feed (https://openphish.com/feed.txt)
 *      - a public list of current phishing URLs. The feed is downloaded and
 *        matched locally: the visited domain is NOT sent to OpenPhish.
 *   2. RDAP.org (https://rdap.org/domain/<domain>)
 *      - free registration-data lookup that redirects to the domain's registry.
 *      - the registrable domain name IS sent to rdap.org for this lookup.
 *
 * The worker never receives cookies, page content, permission states or full
 * URLs. It caches the parsed OpenPhish domain set in memory for 10 minutes;
 * nothing is written to storage.
 *
 * Why a service worker? Cross-origin fetches to these services need the host
 * permissions in manifest.json. A background service worker can make them
 * without CORS problems and without exposing API calls inside the popup.
 */
"use strict";

// Cross-browser API namespace:
//   Chrome  -> background.service_worker loads only this file, so we use
//              importScripts("trackers.js").
//   Firefox -> manifest background.scripts loads trackers.js first, so the
//              global already exists and importScripts is not available.
if (typeof TrackerDetective === "undefined" && typeof importScripts === "function") {
  importScripts("trackers.js");
}

var TrackerRules = globalThis.TrackerDetective;
var api = (typeof browser !== "undefined" && browser) || (typeof chrome !== "undefined" && chrome) || null;

var OPENPHISH_FEED_URL = "https://openphish.com/feed.txt";
var RDAP_ENDPOINT = "https://rdap.org/domain/";
var FEED_TTL_MS = 10 * 60 * 1000; // reuse the parsed feed for 10 minutes
var FETCH_TIMEOUT_MS = 9000;
var FEED_FETCH_TIMEOUT_MS = 6000;

// In-memory only: a service worker can be stopped by Chrome at any time, in
// which case this simply resets.
var feedCache = {
  domains: null,
  fetchedAt: 0
};

function fetchWithTimeout(url, options, timeoutMs) {
  var controller = new AbortController();
  var timer = setTimeout(function () {
    controller.abort();
  }, timeoutMs || FETCH_TIMEOUT_MS);

  var finalOptions = Object.assign({}, options || {}, {
    signal: controller.signal,
    cache: "no-store"
  });

  return fetch(url, finalOptions).then(
    function (response) {
      clearTimeout(timer);
      return response;
    },
    function (error) {
      clearTimeout(timer);
      throw error;
    }
  );
}

/**
 * Download the public OpenPhish feed and turn every URL into a registrable
 * domain. Returns a Set of domains. The visited domain is never sent here.
 */
function parseOpenPhishDomains(text) {
  var domains = new Set();
  String(text || "")
    .split(/\r?\n/)
    .forEach(function (line) {
      var value = line.trim();
      if (!value || value.charAt(0) === "#" || value.indexOf("://") === -1) {
        return;
      }
      try {
        var host = new URL(value).hostname;
        var base = TrackerRules.getRegistrableDomain(host);
        if (base) {
          domains.add(base);
        }
      } catch (error) {
        // Ignore malformed lines in the feed.
      }
    });
  return domains;
}

function fetchOpenPhishText() {
  return fetchWithTimeout(OPENPHISH_FEED_URL, { method: "GET" }, FEED_FETCH_TIMEOUT_MS).then(function (response) {
    if (!response.ok) {
      throw new Error("OpenPhish feed returned HTTP " + response.status);
    }
    return response.text();
  });
}

function loadOpenPhishDomains() {
  var now = Date.now();
  if (feedCache.domains && now - feedCache.fetchedAt < FEED_TTL_MS) {
    return Promise.resolve(feedCache.domains);
  }

  // The first fetch after the worker starts can be slow while the network
  // stack warms up, so try once more before giving up. The second attempt is
  // usually fast because the connection is already warm.
  return fetchOpenPhishText()
    .catch(function () {
      return new Promise(function (resolve) {
        setTimeout(resolve, 250);
      }).then(fetchOpenPhishText);
    })
    .then(function (text) {
      var domains = parseOpenPhishDomains(text);
      if (domains.size === 0) {
        throw new Error("OpenPhish feed was empty");
      }
      feedCache.domains = domains;
      feedCache.fetchedAt = Date.now();
      return domains;
    });
}

/**
 * Ask RDAP for the domain's registration event.
 * Resolves to { ageDays: number|null, registrationDate: string|null }.
 * Any failure becomes null: missing age is not an error for the whole check.
 */
function fetchRegistrationData(registrableDomain) {
  var empty = { ageDays: null, registrationDate: null };

  // RDAP is for domain names. IP addresses and single-label hosts such as
  // "localhost" have no registration record to read.
  if (
    !registrableDomain ||
    registrableDomain.indexOf(".") === -1 ||
    registrableDomain.charAt(0) === "[" ||
    !/^[a-z0-9.-]+$/.test(registrableDomain)
  ) {
    return Promise.resolve(empty);
  }

  return fetchWithTimeout(RDAP_ENDPOINT + encodeURIComponent(registrableDomain), {
    method: "GET",
    headers: { Accept: "application/rdap+json" }
  }).then(function (response) {
    if (!response.ok) {
      return null;
    }
    return response.json();
  }).then(function (data) {
    if (!data || !Array.isArray(data.events)) {
      return empty;
    }

    var registration = null;
    for (var i = 0; i < data.events.length; i++) {
      var event = data.events[i];
      if (event && event.eventAction === "registration" && event.eventDate) {
        registration = event;
        break;
      }
    }
    if (!registration) {
      return empty;
    }

    var registeredAt = Date.parse(registration.eventDate);
    if (!isFinite(registeredAt)) {
      return empty;
    }

    var ageDays = Math.max(0, Math.floor((Date.now() - registeredAt) / 86400000));
    return {
      ageDays: ageDays,
      registrationDate: new Date(registeredAt).toISOString()
    };
  }).catch(function () {
    return empty;
  });
}

/**
 * Run both reputation checks in parallel. If one source fails, the other
 * source's answer is still returned and the popup shows a "limited" result.
 */
function checkReputation(message) {
  var host = String(message && message.host ? message.host : "")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
  var registrableDomain = TrackerRules.getRegistrableDomain(host);

  if (!registrableDomain || !/^[a-z0-9.:\[\]-]+$/.test(registrableDomain)) {
    return Promise.reject(new Error("Invalid domain"));
  }

  var feedCheck = loadOpenPhishDomains()
    .then(function (domains) {
      return domains.has(registrableDomain) ? "listed" : "not-listed";
    })
    .catch(function () {
      return "unavailable";
    });

  var registrationCheck = fetchRegistrationData(registrableDomain);

  return Promise.all([feedCheck, registrationCheck]).then(function (results) {
    return {
      host: host,
      registrableDomain: registrableDomain,
      openphish: results[0],
      domainAgeDays: results[1].ageDays,
      registrationDate: results[1].registrationDate,
      checkedAt: Date.now(),
      sources: {
        phishingFeed: "OpenPhish public feed",
        registration: "RDAP.org"
      }
    };
  });
}

// Popup -> worker messages. The sendResponse + "return true" pattern works in
// both Chrome service workers and Firefox event pages.
api.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  if (!message || message.type !== "PD_CHECK_REPUTATION") {
    return false;
  }

  checkReputation(message).then(
    function (result) {
      sendResponse({ ok: true, result: result });
    },
    function () {
      sendResponse({ ok: false, error: "REPUTATION_CHECK_FAILED" });
    }
  );

  // Return true so Chrome keeps the message channel open for the async reply.
  return true;
});
