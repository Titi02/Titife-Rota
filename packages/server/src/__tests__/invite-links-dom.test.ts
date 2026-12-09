import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {
  createLinksRouter,
  renderInvitePageHtml,
  REDIRECT_SCRIPT,
  CANONICAL_INVITE_TOKEN_REGEX,
} from '../routes/links.js';

interface MockElement {
  tagName: string;
  id: string;
  className: string;
  disabled?: boolean;
  textContent: string;
  href?: string;
  attributes: Record<string, string>;
  parentNode: MockParentNode | null;
  onclick: ((e?: any) => void) | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  click(e?: any): boolean;
}

interface MockParentNode {
  children: MockElement[];
  replaceChild(newChild: MockElement, oldChild: MockElement): MockElement;
}

function createControlledDom(initialHtml: string, initialHash = '') {
  const elementsById = new Map<string, MockElement>();

  const mainParent: MockParentNode = {
    children: [],
    replaceChild(newChild: MockElement, oldChild: MockElement) {
      const idx = this.children.indexOf(oldChild);
      if (idx >= 0) {
        this.children[idx] = newChild;
      } else {
        this.children.push(newChild);
      }
      newChild.parentNode = this;
      oldChild.parentNode = null;
      elementsById.set(newChild.id, newChild);
      return oldChild;
    },
  };

  // Extract initial status-msg and open-rota-btn from server HTML
  const statusMatch = initialHtml.match(/<p id="status-msg">([^<]*)<\/p>/);
  const initialStatusText = statusMatch ? statusMatch[1] : '';

  const isButton = initialHtml.includes('<button id="open-rota-btn"');
  const isLink = initialHtml.includes('<a id="open-rota-btn"');

  const btnElement: MockElement = {
    tagName: isButton ? 'BUTTON' : isLink ? 'A' : 'DIV',
    id: 'open-rota-btn',
    className: isButton ? 'btn btn-disabled' : 'btn',
    disabled: isButton,
    textContent: 'Open Rota',
    href: undefined,
    attributes: {},
    parentNode: mainParent,
    onclick: null,
    getAttribute(name: string) {
      return this.attributes[name] ?? null;
    },
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
      if (name === 'href') this.href = value;
      if (name === 'class') this.className = value;
      if (name === 'disabled') this.disabled = true;
    },
    removeAttribute(name: string) {
      delete this.attributes[name];
      if (name === 'href') this.href = undefined;
      if (name === 'disabled') this.disabled = false;
    },
    click(e?: any) {
      if (this.disabled || this.getAttribute('aria-disabled') === 'true') {
        return false;
      }
      if (this.onclick) {
        this.onclick(e);
      }
      return true;
    },
  };

  if (isButton) {
    btnElement.setAttribute('disabled', '');
    btnElement.setAttribute('aria-disabled', 'true');
    btnElement.disabled = true;
  }

  // Check data-invite-token attribute in HTML if present
  const dataTokenMatch = initialHtml.match(/data-invite-token="([^"]+)"/);
  if (dataTokenMatch) {
    btnElement.setAttribute('data-invite-token', dataTokenMatch[1]);
  }

  const hrefMatch = initialHtml.match(/href="([^"]+)"/);
  if (hrefMatch) {
    btnElement.setAttribute('href', hrefMatch[1]);
    btnElement.href = hrefMatch[1];
  }

  const statusElement: MockElement = {
    tagName: 'P',
    id: 'status-msg',
    className: '',
    textContent: initialStatusText,
    attributes: {},
    parentNode: mainParent,
    onclick: null,
    getAttribute(name: string) {
      return this.attributes[name] ?? null;
    },
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
    },
    removeAttribute(name: string) {
      delete this.attributes[name];
    },
    click() {
      return true;
    },
  };

  elementsById.set('open-rota-btn', btnElement);
  elementsById.set('status-msg', statusElement);
  mainParent.children.push(statusElement, btnElement);

  const hashChangeListeners: Array<() => void> = [];
  const domContentLoadedListeners: Array<() => void> = [];

  let currentHash = initialHash;
  const replacedUrls: string[] = [];
  let navigatedHref: string | null = null;

  const mockWindow = {
    location: {
      get hash() {
        return currentHash;
      },
      set hash(val: string) {
        currentHash = val;
        for (const listener of hashChangeListeners) {
          listener();
        }
      },
      replace: vi.fn((url: string) => {
        replacedUrls.push(url);
      }),
      get href() {
        return navigatedHref || 'http://localhost:3000/i' + currentHash;
      },
      set href(val: string) {
        navigatedHref = val;
      },
    },
    addEventListener: vi.fn((event: string, listener: () => void) => {
      if (event === 'hashchange') {
        hashChangeListeners.push(listener);
      }
    }),
  };

  const mockDocument = {
    readyState: 'complete',
    getElementById: vi.fn((id: string) => elementsById.get(id) || null),
    createElement: vi.fn((tagName: string) => {
      const el: MockElement = {
        tagName: tagName.toUpperCase(),
        id: '',
        className: '',
        disabled: tagName.toLowerCase() === 'button',
        textContent: '',
        href: undefined,
        attributes: {},
        parentNode: null,
        onclick: null,
        getAttribute(name: string) {
          return this.attributes[name] ?? null;
        },
        setAttribute(name: string, value: string) {
          this.attributes[name] = value;
          if (name === 'href') this.href = value;
          if (name === 'class') this.className = value;
          if (name === 'disabled') this.disabled = true;
        },
        removeAttribute(name: string) {
          delete this.attributes[name];
          if (name === 'href') this.href = undefined;
          if (name === 'disabled') this.disabled = false;
        },
        click(e?: any) {
          if (this.disabled || this.getAttribute('aria-disabled') === 'true') {
            return false;
          }
          if (this.onclick) {
            this.onclick(e);
          }
          return true;
        },
      };
      return el;
    }),
    addEventListener: vi.fn((event: string, listener: () => void) => {
      if (event === 'DOMContentLoaded') {
        domContentLoadedListeners.push(listener);
      }
    }),
  };

  function executeRedirectScript(scriptSource: string = REDIRECT_SCRIPT, locationOverrides?: { protocol?: string; hostname?: string }) {
    const mockLocation = Object.assign(mockWindow.location, {
      protocol: locationOverrides?.protocol ?? 'http:',
      hostname: locationOverrides?.hostname ?? 'localhost',
    });
    mockWindow.location = mockLocation;
    const context = {
      window: mockWindow,
      document: mockDocument,
      encodeURIComponent,
    };
    vm.createContext(context);
    vm.runInContext(scriptSource, context);
  }

  return {
    mockWindow,
    mockDocument,
    getButton: () => elementsById.get('open-rota-btn')!,
    getStatusMsg: () => elementsById.get('status-msg')!,
    executeRedirectScript,
    replacedUrls,
    getNavigatedHref: () => navigatedHref,
  };
}

describe('BUG-040 — Landing Page Controlled DOM & Script Behavior', () => {
  const teamUUID = '7aa45f80-e841-4122-b8e9-14e37deb3e84';
  const rawSecret43 = crypto.randomBytes(32).toString('base64url');
  const validCompositeToken = `${teamUUID}.${rawSecret43}`;

  it('validates canonical composite tokens against CANONICAL_INVITE_TOKEN_REGEX', () => {
    expect(CANONICAL_INVITE_TOKEN_REGEX.test(validCompositeToken)).toBe(true);
    expect(CANONICAL_INVITE_TOKEN_REGEX.test('short')).toBe(false);
    expect(CANONICAL_INVITE_TOKEN_REGEX.test(`${teamUUID}.tooShortSecret`)).toBe(false);
    expect(CANONICAL_INVITE_TOKEN_REGEX.test('not-a-uuid.dGhpcy1pcy1hLTQzLWNoYXItc2VjcmV0LWZvci10ZXN0')).toBe(false);
    expect(CANONICAL_INVITE_TOKEN_REGEX.test(`${teamUUID}.${rawSecret43}extra`)).toBe(false);
  });

  it('renders initial server HTML in a genuinely disabled state with zero rota://open references', () => {
    const html = renderInvitePageHtml(null);

    expect(html).toContain('<button id="open-rota-btn" class="btn btn-disabled" type="button" disabled aria-disabled="true">Open Rota</button>');
    expect(html).not.toContain('rota://open');
    expect(html).not.toContain('javascript:void(0)');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('Checking your invitation link...');
  });

  it('fails closed safely when script loading is delayed or fails entirely', () => {
    const html = renderInvitePageHtml(null);
    const dom = createControlledDom(html, `#${validCompositeToken}`);

    // Script has NOT executed (simulating network timeout / CDN failure)
    const btn = dom.getButton();
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.href).toBeUndefined();

    // Premature touch / click / keyboard activation fails completely
    const clickResult = btn.click();
    expect(clickResult).toBe(false);
    expect(dom.getNavigatedHref()).toBeNull();
    expect(dom.replacedUrls).toHaveLength(0);
  });

  it('remains disabled and displays clear recovery guidance when URL fragment is missing or empty', () => {
    const html = renderInvitePageHtml(null);
    const dom = createControlledDom(html, '');

    dom.executeRedirectScript();

    const btn = dom.getButton();
    const status = dom.getStatusMsg();

    expect(btn.tagName).toBe('BUTTON');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.href).toBeUndefined();
    expect(status.textContent).toContain('No invitation code detected');
    expect(status.textContent).toContain('ensure the link was not truncated');

    // Touch/click remains completely blocked
    expect(btn.click()).toBe(false);
    expect(dom.replacedUrls).toHaveLength(0);
  });

  it('remains disabled and displays invalid link guidance when fragment is malformed or truncated', () => {
    const html = renderInvitePageHtml(null);
    // Fragment has truncated secret (only 12 chars instead of 43)
    const dom = createControlledDom(html, `#${teamUUID}.short_secret`);

    dom.executeRedirectScript();

    const btn = dom.getButton();
    const status = dom.getStatusMsg();

    expect(btn.tagName).toBe('BUTTON');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(status.textContent).toContain('This invitation link is invalid or incomplete');
    expect(status.textContent).toContain('Ask your team Owner to share a fresh link');

    expect(btn.click()).toBe(false);
    expect(dom.replacedUrls).toHaveLength(0);
  });

  it('enables Open Rota link and attempts deep-link launch when a valid canonical composite token is present', () => {
    const html = renderInvitePageHtml(null);
    const dom = createControlledDom(html, `#${validCompositeToken}`);

    dom.executeRedirectScript();

    const btn = dom.getButton();
    const status = dom.getStatusMsg();

    // Replaced with accessible <a> link
    expect(btn.tagName).toBe('A');
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBeNull();
    expect(btn.href).toBe(`rota://invite/${encodeURIComponent(validCompositeToken)}`);
    expect(status.textContent).toContain('Tap Open Rota if the app does not launch automatically');

    // Automatic redirect attempted
    expect(dom.replacedUrls).toContain(`rota://invite/${encodeURIComponent(validCompositeToken)}`);
  });

  it('handles token= prefix in hash cleanly', () => {
    const html = renderInvitePageHtml(null);
    const dom = createControlledDom(html, `#token=${validCompositeToken}`);

    dom.executeRedirectScript();

    const btn = dom.getButton();
    expect(btn.tagName).toBe('A');
    expect(btn.href).toBe(`rota://invite/${encodeURIComponent(validCompositeToken)}`);
  });

  it('handles dynamic fragment changes via hashchange without stale token reuse', () => {
    const html = renderInvitePageHtml(null);
    const dom = createControlledDom(html, `#${validCompositeToken}`);

    dom.executeRedirectScript();

    let btn = dom.getButton();
    expect(btn.tagName).toBe('A');
    expect(btn.href).toBe(`rota://invite/${encodeURIComponent(validCompositeToken)}`);

    // User navigates back or fragment is wiped
    dom.mockWindow.location.hash = '';

    btn = dom.getButton();
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.href).toBeUndefined();
    expect(dom.getStatusMsg().textContent).toContain('No invitation code detected');

    // User pastes another valid token
    const secondSecret43 = crypto.randomBytes(32).toString('base64url');
    const secondToken = `${teamUUID}.${secondSecret43}`;
    dom.mockWindow.location.hash = `#${secondToken}`;

    btn = dom.getButton();
    expect(btn.tagName).toBe('A');
    expect(btn.href).toBe(`rota://invite/${encodeURIComponent(secondToken)}`);
  });
});

describe('Public invitation HTTP routes integrity', () => {
  const app = express();
  app.use('/i', createLinksRouter());

  it('GET /i returns 200 with hardened headers, disabled button, and no rota://open', async () => {
    const res = await request(app).get('/i');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['content-security-policy']).toContain("script-src-attr 'none'");
    expect(res.text).toContain('<button id="open-rota-btn" class="btn btn-disabled" type="button" disabled aria-disabled="true">Open Rota</button>');
    expect(res.text).not.toContain('rota://open');
    expect(res.text).not.toContain('javascript:void(0)');
  });

  it('GET /i with nodeEnv=production retains upgrade-insecure-requests in CSP', async () => {
    const prodApp = express();
    prodApp.use('/i', createLinksRouter({ nodeEnv: 'production' }));

    const res = await request(prodApp).get('/i');
    expect(res.status).toBe(200);
    expect(res.headers['content-security-policy']).toContain('upgrade-insecure-requests');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['content-security-policy']).toContain("script-src-attr 'none'");
  });

  it('GET /i/redirect.js returns script with CANONICAL_TOKEN_RE and zero rota://open references', async () => {
    const res = await request(app).get('/i/redirect.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/javascript');
    expect(res.text).toContain('CANONICAL_TOKEN_RE');
    expect(res.text).toContain('rota://invite/');
    expect(res.text).not.toContain('rota://open');
    expect(res.text).not.toContain('innerHTML');
  });

  it('GET /i/:token preserves legacy path compatibility with href="rota://invite/:token"', async () => {
    const sampleToken = `${crypto.randomUUID()}.legacy_test_token_12345`;
    const res = await request(app).get(`/i/${sampleToken}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain(`href="rota://invite/${sampleToken}"`);
  });

  it('GET /i/:token rejects malformed token with 400', async () => {
    const res = await request(app).get('/i/!bad@token#');
    expect(res.status).toBe(400);
    expect(res.text).toContain('Invalid invitation link');
  });

  it('BUG-040: /i/redirect.js emits pure canonical rota://invite/<token> with zero __expo_url injection across development and production', async () => {
    const sampleToken = `7aa45f80-e841-4122-b8e9-14e37deb3e84.${crypto.randomBytes(32).toString('base64url')}`;
    const expectedCanonical = `rota://invite/${encodeURIComponent(sampleToken)}`;

    for (const env of ['development', 'production'] as const) {
      const envApp = express();
      envApp.use('/i', createLinksRouter({ nodeEnv: env }));
      const res = await request(envApp).get('/i/redirect.js');
      expect(res.status).toBe(200);
      expect(res.text).not.toContain('__expo_url');

      const dom = createControlledDom(renderInvitePageHtml(null), `#${sampleToken}`);
      dom.executeRedirectScript(res.text, {
        protocol: env === 'development' ? 'http:' : 'https:',
        hostname: env === 'development' ? '192.168.100.19' : 'rota.app',
      });

      expect(dom.getButton().tagName).toBe('A');
      expect(dom.getButton().href).toBe(expectedCanonical);
      expect(dom.replacedUrls).toContain(expectedCanonical);
      expect(dom.getButton().href).not.toContain('__expo_url');
    }
  });
});
