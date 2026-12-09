import express, { Request, Response } from 'express';

// Canonical composite invite token format: <teamUUID>.<rawSecret43>
// teamUUID is a 36-char lowercase UUID, rawSecret is 32 base64url bytes (43 chars)
export const CANONICAL_INVITE_TOKEN_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/i;

// Legacy path-based token compatibility check (/i/:token)
const LEGACY_PATH_TOKEN_REGEX = /^[A-Za-z0-9._-]{6,256}$/;

export interface LinksRouterOptions {
  nodeEnv?: string;
}

function setSecurityHeaders(res: Response, nodeEnv?: string): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const env = nodeEnv ?? process.env.NODE_ENV;
  const isProduction = env === 'production';

  // Strict CSP matching Helmet defaults, with upgrade-insecure-requests scoped to production only
  // so local development/LAN HTTP testing on port 3000 does not fail on SSL protocol errors.
  const baseCsp =
    "default-src 'self';base-uri 'self';font-src 'self' https: data:;form-action 'self';frame-ancestors 'self';img-src 'self' data:;object-src 'none';script-src 'self';script-src-attr 'none';style-src 'self' https: 'unsafe-inline'";

  const csp = isProduction ? `${baseCsp};upgrade-insecure-requests` : baseCsp;
  res.setHeader('Content-Security-Policy', csp);
}

export function renderInvitePageHtml(token: string | null): string {
  // If a valid token is provided server-side (legacy path route /i/:token), render enabled link
  const isPreValidated = typeof token === 'string' && LEGACY_PATH_TOKEN_REGEX.test(token);
  const initialStatus = isPreValidated
    ? 'Opening the Rota app...'
    : 'Checking your invitation link...';

  const buttonMarkup = isPreValidated
    ? `<a id="open-rota-btn" class="btn" href="rota://invite/${token}" data-server-token="${token}">Open Rota</a>`
    : `<button id="open-rota-btn" class="btn btn-disabled" type="button" disabled aria-disabled="true">Open Rota</button>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>Open Rota Invitation</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background-color: #F8FAFC;
      color: #0F172A;
      margin: 0;
      padding: 24px;
      display: flex;
      min-height: 100vh;
      align-items: center;
      justify-content: center;
    }
    main {
      max-width: 420px;
      width: 100%;
      background: #FFFFFF;
      border: 1px solid #E2E8F0;
      border-radius: 16px;
      padding: 28px;
      box-sizing: border-box;
      text-align: center;
    }
    h1 {
      font-size: 20px;
      margin: 0 0 10px;
    }
    p {
      color: #475569;
      font-size: 14px;
      line-height: 1.5;
      margin: 0 0 20px;
    }
    .btn {
      display: inline-block;
      background-color: #4F46E5;
      color: #FFFFFF;
      text-decoration: none;
      font-weight: 600;
      font-size: 15px;
      padding: 12px 24px;
      border-radius: 10px;
      border: none;
      cursor: pointer;
      user-select: none;
      -webkit-tap-highlight-color: transparent;
    }
    .btn:disabled, .btn-disabled {
      opacity: 0.5;
      cursor: not-allowed;
      pointer-events: none;
    }
    .install {
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid #E2E8F0;
      font-size: 13px;
      color: #64748B;
      margin-bottom: 0;
    }
  </style>
</head>
<body>
  <main>
    <h1>Join your team on Rota</h1>
    <p id="status-msg">${initialStatus}</p>
    ${buttonMarkup}
    <p class="install">
      Don't have Rota installed yet? Install the Rota app on Android or iOS, then tap Open Rota or ask your team Owner to resend your invite.
    </p>
  </main>
  <script src="/i/redirect.js" defer></script>
</body>
</html>`;
}

export function renderInvalidInviteHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>Invalid Rota Invitation</title>
</head>
<body>
  <main>
    <h1>Invalid invitation link</h1>
    <p>This invitation link is malformed. Ask your team Owner to share a fresh link.</p>
  </main>
</body>
</html>`;
}

export const REDIRECT_SCRIPT = `(function () {
  var CANONICAL_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.[A-Za-z0-9_-]{43}$/i;
  var statusEl = document.getElementById('status-msg');
  var initialServerToken = (function () {
    var el = document.getElementById('open-rota-btn');
    return el ? (el.getAttribute('data-server-token') || '') : '';
  })();

  function getRawToken() {
    var rawHash = window.location.hash ? window.location.hash.slice(1) : '';
    if (rawHash) {
      if (rawHash.indexOf('token=') === 0) {
        rawHash = rawHash.slice(6);
      }
      return rawHash.trim();
    }
    // If a hash was present in the URL (e.g. empty #), do not fall back to server-rendered token
    var fullHref = window.location.href || '';
    if (fullHref.indexOf('#') >= 0) {
      return '';
    }
    return initialServerToken;
  }

  function renderDisabledButton(message) {
    var currentBtn = document.getElementById('open-rota-btn');
    if (!currentBtn) return;
    if (currentBtn.tagName.toLowerCase() !== 'button') {
      var btnEl = document.createElement('button');
      btnEl.id = 'open-rota-btn';
      btnEl.type = 'button';
      btnEl.className = 'btn btn-disabled';
      btnEl.disabled = true;
      btnEl.setAttribute('aria-disabled', 'true');
      btnEl.textContent = 'Open Rota';
      currentBtn.parentNode.replaceChild(btnEl, currentBtn);
    } else {
      currentBtn.disabled = true;
      currentBtn.setAttribute('aria-disabled', 'true');
      currentBtn.className = 'btn btn-disabled';
      currentBtn.removeAttribute('href');
    }
    if (statusEl && message) {
      statusEl.textContent = message;
    }
  }

  function renderEnabledLink(token) {
    var currentBtn = document.getElementById('open-rota-btn');
    if (!currentBtn) return;
    var deepLink = 'rota://invite/' + encodeURIComponent(token);
    if (currentBtn.tagName.toLowerCase() !== 'a') {
      var linkEl = document.createElement('a');
      linkEl.id = 'open-rota-btn';
      linkEl.className = 'btn';
      linkEl.href = deepLink;
      linkEl.textContent = 'Open Rota';
      currentBtn.parentNode.replaceChild(linkEl, currentBtn);
    } else {
      currentBtn.className = 'btn';
      currentBtn.removeAttribute('aria-disabled');
      currentBtn.href = deepLink;
    }
    if (statusEl) {
      statusEl.textContent = 'Tap Open Rota if the app does not launch automatically.';
    }
    try {
      window.location.replace(deepLink);
    } catch (_err) {
      // User can tap the Open Rota link directly
    }
  }

  function processInvitation() {
    var token = getRawToken();
    if (!token) {
      renderDisabledButton('No invitation code detected. Please open the full link from your invitation email or message (ensure the link was not truncated).');
      return;
    }
    if (!CANONICAL_TOKEN_RE.test(token)) {
      renderDisabledButton('This invitation link is invalid or incomplete. Ask your team Owner to share a fresh link.');
      return;
    }
    renderEnabledLink(token);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', processInvitation);
  } else {
    processInvitation();
  }

  window.addEventListener('hashchange', processInvitation);
})();
`;

export function createLinksRouter(options?: LinksRouterOptions): express.Router {
  const router = express.Router();
  const nodeEnv = options?.nodeEnv;

  // Must be registered before /:token so /i/redirect.js is never treated as a token
  router.get('/redirect.js', (_req: Request, res: Response) => {
    setSecurityHeaders(res, nodeEnv);
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    return res.status(200).send(REDIRECT_SCRIPT);
  });

  // Fragment-based redirect page: /i#<token> keeps raw token out of server logs
  router.get('/', (_req: Request, res: Response) => {
    setSecurityHeaders(res, nodeEnv);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(renderInvitePageHtml(null));
  });

  // Path-based redirect fallback: /i/:token
  router.get('/:token', (req: Request, res: Response) => {
    setSecurityHeaders(res, nodeEnv);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const rawToken = typeof req.params.token === 'string' ? req.params.token : '';
    if (!LEGACY_PATH_TOKEN_REGEX.test(rawToken)) {
      return res.status(400).send(renderInvalidInviteHtml());
    }
    return res.status(200).send(renderInvitePageHtml(rawToken));
  });

  router.use((_req: Request, res: Response) => {
    setSecurityHeaders(res, nodeEnv);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(400).send(renderInvalidInviteHtml());
  });

  return router;
}

export const defaultLinksRouter = createLinksRouter();

