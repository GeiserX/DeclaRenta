(function () {
  "use strict";

  if (window.__drOutboundTelemetryBound) {
    return;
  }
  window.__drOutboundTelemetryBound = true;

  var PROVIDERS = [
    { host: "cointracking.info", name: "cointracking" },
    { host: "coinledger.io", name: "coinledger" },
    { host: "koinly.io", name: "koinly" },
    { host: "hostinger.com", name: "hostinger" },
    { host: "hostinger.es", name: "hostinger" },
    { host: "buymeacoffee.com", name: "buymeacoffee" },
  ];

  function hasPathPrefix(pathname, prefix) {
    return pathname === prefix || pathname.indexOf(prefix + "/") === 0;
  }

  function resolveProvider(link, url) {
    var explicit = link.getAttribute("data-ref-provider");
    if (explicit) {
      return explicit;
    }
    var hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    for (var i = 0; i < PROVIDERS.length; i += 1) {
      var p = PROVIDERS[i];
      if (hostname === p.host || hostname.endsWith("." + p.host)) {
        return p.name;
      }
    }
    var pathname = url.pathname.toLowerCase();
    if (hostname === "geiserx.github.io" && hasPathPrefix(pathname, "/referrals")) {
      return "referrals-hub";
    }
    if (hostname === "github.com" && hasPathPrefix(pathname, "/sponsors/geiserx")) {
      return "github-sponsors";
    }
    return "";
  }

  function handleClick(event) {
    if (event.type === "auxclick" && event.button !== 1) {
      return;
    }
    var target = event.target;
    if (!target || typeof target.closest !== "function") {
      return;
    }
    var link = target.closest("a[href]");
    if (!link) {
      return;
    }

    var url;
    try {
      url = new URL(link.href, window.location.href);
    } catch (_err) {
      return;
    }

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return;
    }
    if (url.hostname === window.location.hostname) {
      return;
    }

    var provider = resolveProvider(link, url);
    if (!provider) {
      return;
    }

    var source = link.getAttribute("data-ref-source") || "docs-link";
    try {
      window.umami?.track("outbound-ref", {
        provider: provider,
        host: url.hostname,
        source: source,
        page: window.location.pathname,
      });
    } catch (_err) {
      // Never interfere with outbound navigation.
    }
  }

  document.addEventListener("click", handleClick, { passive: true });
  document.addEventListener("auxclick", handleClick, { passive: true });
})();
