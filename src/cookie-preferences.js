const GOOGLE_ANALYTICS_ID = "G-3J56X9V708";
const PREFERENCE_COOKIE = "fused_analytics_preferences";
const LEGACY_COOKIE = "fused_analytics_consent";
const PREFERENCE_SECONDS = 31_536_000;
const MAX_FORM_BYTES = 32_768;
const MAX_RETURN_LENGTH = 8_192;
const PRIVATE_ROUTE = /^\/(?:admin|shipping|customer-service|social|streamers|traders|coin-review)(?:\/|$)/;

const preferenceStyles = `
<style>
  .fused-cookie-footer {padding:.75rem 1rem;text-align:center;font:1rem/1.45 system-ui,sans-serif}
  .fused-cookie-preferences {display:inline-block;color:#ecf8fb;background:#07131a;border:1px solid #568392;border-radius:.65rem}
  .fused-cookie-preferences[open] {position:fixed;z-index:2147483647;inset-inline-end:max(.75rem,env(safe-area-inset-right));inset-block-end:max(.75rem,env(safe-area-inset-bottom));inline-size:min(27rem,calc(100vw - 1.5rem));max-block-size:calc(100dvh - 1.5rem);overflow:auto;box-sizing:border-box;text-align:start;box-shadow:0 .5rem 2rem #0008}
  .fused-cookie-preferences summary {padding:.65rem 1rem;min-block-size:44px;box-sizing:border-box;cursor:pointer}
  .fused-cookie-content {padding:0 1rem 1rem}
  .fused-cookie-content p {margin:.25rem 0 .75rem;color:#ecf8fb}
  .fused-cookie-content a {color:#83deff;text-decoration:underline}
  .fused-cookie-content form {display:flex;flex-wrap:wrap;gap:.5rem;margin:0}
  .fused-cookie-content button {min-block-size:44px;padding:.55rem .75rem;border:1px solid #83deff;border-radius:.35rem;background:transparent;color:#ecf8fb;font:inherit;cursor:pointer}
  .fused-cookie-content button:hover {background:#18323e}
  .fused-cookie-preferences :focus-visible {outline:2px solid #83deff;outline-offset:-3px}
</style>`;

function isPublicPage(request) {
  return !PRIVATE_ROUTE.test(new URL(request.url).pathname);
}

function cookieEntries(request) {
  return (request.headers.get("Cookie") || "").split(";").map(entry => entry.trim());
}

function readPreference(request) {
  const entry = cookieEntries(request).find(value => value.startsWith(PREFERENCE_COOKIE + "="));
  const choice = entry?.slice(PREFERENCE_COOKIE.length + 1);
  return choice === "granted" || choice === "denied" ? choice : "";
}

export function analyticsAllowed(request) {
  return isPublicPage(request) && readPreference(request) === "granted";
}

function escapeAttribute(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function addCookiePreferences(rewriter, request, nonce) {
  if (!isPublicPage(request)) return;
  const preference = readPreference(request);
  const original = new URL(request.url);
  const destination = original.pathname + original.search;
  const returnTo = escapeAttribute(destination.length <= MAX_RETURN_LENGTH ? destination : "/");
  const status = preference === "granted" ? "<p>Analytics is on.</p>"
    : preference === "denied" ? "<p>Analytics is off.</p>" : "";

  rewriter.on("head", {
    element(head) {
      head.append(preferenceStyles, { html: true });
      if (!analyticsAllowed(request)) return;
      head.append(`<script nonce="${nonce}">
window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{analytics_storage:'granted',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
gtag('js',new Date());
gtag('config','${GOOGLE_ANALYTICS_ID}',{allow_google_signals:false,allow_ad_personalization_signals:false});
</script>
<script async src="https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ANALYTICS_ID}" nonce="${nonce}"></script>`, { html: true });
    },
  });
  rewriter.on("body", {
    element(body) {
      body.append(`
<aside class="fused-cookie-footer" aria-label="Privacy controls">
  <details id="fused-cookie-preferences" class="fused-cookie-preferences"${preference ? "" : " open"}>
    <summary>Cookie preferences</summary>
    <div class="fused-cookie-content">
      <p>Google Analytics measures site use. It stays off until you accept. <a href="/privacy/#cookies">Privacy policy</a></p>
      ${status}
      <form id="fused-cookie-form" action="/api/cookie-preferences" method="post">
        <input type="hidden" name="return_to" value="${returnTo}">
        <button type="submit" name="choice" value="granted">Accept analytics</button>
        <button type="submit" name="choice" value="denied">Decline analytics</button>
      </form>
    </div>
  </details>
</aside>
<script nonce="${nonce}">
const preferences = document.getElementById('fused-cookie-preferences');
document.querySelectorAll('a[href="#fused-cookie-preferences"]').forEach(link => link.addEventListener('click', () => {
  preferences.open = true;
  preferences.querySelector('summary')?.focus({ preventScroll: true });
}));
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
document.getElementById('fused-cookie-form')?.addEventListener('submit', function(event) {
  this.elements.return_to.value = location.pathname + location.search + location.hash;
  if (event.submitter?.value === 'denied') window['ga-disable-${GOOGLE_ANALYTICS_ID}'] = true;
});
</script>`, { html: true });
    },
  });
}

function formError(status, message) {
  return new Response(message, { status, headers: { "Cache-Control": "no-store" } });
}

async function readPreferencesForm(request) {
  const type = (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") {
    return formError(415, "Use the cookie preferences form to change your choice.");
  }
  if (!request.body) return formError(400, "Choose whether to accept analytics.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let formBytes = 0;
  let form = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    formBytes += value.byteLength;
    if (formBytes > MAX_FORM_BYTES) {
      await reader.cancel();
      return formError(413, "This preference request is too large.");
    }
    form += decoder.decode(value, { stream: true });
  }
  return new URLSearchParams(form + decoder.decode());
}

function safeDestination(value, requestUrl) {
  if (!value?.startsWith("/") || value.length > MAX_RETURN_LENGTH) return new URL("/", requestUrl);
  try {
    const destination = new URL(value, requestUrl);
    if (destination.origin === requestUrl.origin) return destination;
  } catch {
    // Fall back to the public homepage when the submitted URL is invalid.
  }
  return new URL("/", requestUrl);
}

function expireCookie(headers, name, requestUrl) {
  const expired = `${name}=; Path=/; Max-Age=0; Secure; SameSite=Lax`;
  headers.append("Set-Cookie", expired);
  if (requestUrl.hostname === "fuseddistribution.com") {
    // GA may use either a host cookie or a domain-scoped cookie.
    headers.append("Set-Cookie", expired + "; Domain=fuseddistribution.com");
  }
}

export async function saveCookiePreferences(request) {
  const data = await readPreferencesForm(request);
  if (data instanceof Response) return data;
  const choice = data.get("choice");
  if (choice !== "granted" && choice !== "denied") {
    return formError(400, "Choose whether to accept analytics.");
  }
  const url = new URL(request.url);
  const headers = new Headers({
    Location: safeDestination(data.get("return_to"), url).href,
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", `${PREFERENCE_COOKIE}=${choice}; Path=/; Max-Age=${PREFERENCE_SECONDS}; Secure; HttpOnly; SameSite=Lax`);
  const names = cookieEntries(request).map(entry => entry.split("=")[0]);
  if (names.includes(LEGACY_COOKIE)) expireCookie(headers, LEGACY_COOKIE, url);
  if (choice === "denied") {
    const analyticsCookies = new Set(names.filter(name => /^_ga(?:_[a-zA-Z0-9_-]{1,64})?$/.test(name)));
    for (const name of analyticsCookies) expireCookie(headers, name, url);
  }
  return new Response(null, { status: 303, headers });
}
