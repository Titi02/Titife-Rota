import express, { Request, Response } from 'express';

const INVITE_TOKEN_REGEX = /^[A-Za-z0-9._-]{6,256}$/;

function setSecurityHeaders(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

function renderInvitePageHtml(token: string | null): string {
  const safeHref = token ? `rota://invite/${token}` : 'rota://open';
  const dataAttr = token ? ` data-invite-token="${token}"` : '';
  const initialStatus = token
    ? 'Opening the Rota app...'
    : 'Checking your invitation link...';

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
    <a id="open-rota-btn" class="btn" href="${safeHref}"${dataAttr}>Open Rota</a>
    <p class="install">
      Don't have Rota installed yet? Install the Rota app on Android or iOS, then tap Open Rota or ask your team Owner to resend your invite.
    </p>
  </main>
  <script src="/i/redirect.js" defer></script>
</body>
</html>`;
}

function renderInvalidInviteHtml(): string {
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

const REDIRECT_SCRIPT = `(function () {
  var TOKEN_RE = /^[A-Za-z0-9._-]{6,256}$/;
  var btn = document.getElementById('open-rota-btn');
  var statusEl = document.getElementById('status-msg');
  if (!btn) return;

  var rawHash = window.location.hash ? window.location.hash.slice(1) : '';
  if (rawHash.indexOf('token=') === 0) {
    rawHash = rawHash.slice(6);
  }

  var token = '';
  if (rawHash) {
    if (!TOKEN_RE.test(rawHash)) {
      if (statusEl) {
        statusEl.textContent = 'This invitation link is invalid or incomplete.';
      }
      btn.setAttribute('href', 'rota://open');
      return;
    }
    token = rawHash;
  } else {
    var attrToken = btn.getAttribute('data-invite-token') || '';
    if (TOKEN_RE.test(attrToken)) {
      token = attrToken;
    }
  }

  if (!token) {
    if (statusEl) {
      statusEl.textContent = 'Tap Open Rota below or open this invitation from your invite email or link.';
    }
    return;
  }

  var deepLink = 'rota://invite/' + token;
  btn.setAttribute('href', deepLink);
  if (statusEl) {
    statusEl.textContent = 'Tap Open Rota if the app does not launch automatically.';
  }
  try {
    window.location.replace(deepLink);
  } catch (_err) {
    // Fallback to the Open Rota button
  }
})();
`;

export function createLinksRouter(): express.Router {
  const router = express.Router();

  // Must be registered before /:token so /i/redirect.js is never treated as a token
  router.get('/redirect.js', (_req: Request, res: Response) => {
    setSecurityHeaders(res);
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    return res.status(200).send(REDIRECT_SCRIPT);
  });

  // Fragment-based redirect page: /i#<token> keeps raw token out of server logs
  router.get('/', (_req: Request, res: Response) => {
    setSecurityHeaders(res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(renderInvitePageHtml(null));
  });

  // Path-based redirect fallback: /i/<token>
  router.get('/:token', (req: Request, res: Response) => {
    setSecurityHeaders(res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const rawToken = typeof req.params.token === 'string' ? req.params.token : '';
    if (!INVITE_TOKEN_REGEX.test(rawToken)) {
      return res.status(400).send(renderInvalidInviteHtml());
    }
    return res.status(200).send(renderInvitePageHtml(rawToken));
  });

  router.use((_req: Request, res: Response) => {
    setSecurityHeaders(res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(400).send(renderInvalidInviteHtml());
  });

  return router;
}

export const defaultLinksRouter = createLinksRouter();
