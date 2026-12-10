// The three pages the OAuth flow sends a person to. They are plain HTML with a
// few lines of script, so there is no front-end build. The script calls Better
// Auth's own endpoints on this same origin and forwards the signed `oauth_query`
// that Better Auth put in the page address, which is how it knows which
// authorization request the person is finishing.
//
// Anything that came from outside (client names, company names) is put on the
// page with textContent, never as HTML, so it cannot inject script.

const STYLE = `
  body{font:16px/1.5 system-ui,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;color:#1a1a1a}
  h1{font-size:1.4rem} label{display:block;margin:.8rem 0 .2rem}
  input[type=text],input[type=email],input[type=password]{width:100%;padding:.5rem;box-sizing:border-box}
  button{margin:1rem .5rem 0 0;padding:.5rem 1rem;font:inherit;cursor:pointer}
  .error{color:#b00020;min-height:1.5rem} .muted{color:#555;font-size:.9rem}
  ul.plain{list-style:none;padding:0} li{margin:.3rem 0} a,.link{color:#0b57d0;cursor:pointer;background:none;border:0;padding:0;font:inherit}
`;

// Shared by every page: picks the signed parameters out of the address, sends
// JSON to Better Auth and follows the redirect it returns.
const COMMON = `
  const params = new URLSearchParams(location.search);
  function signedQuery() {
    if (!params.has('sig')) return undefined;
    const names = new Set(params.getAll('ba_param'));
    const out = new URLSearchParams();
    for (const [k, v] of params) if (k === 'sig' || k === 'ba_param' || names.has(k)) out.append(k, v);
    return out.toString();
  }
  const $ = (id) => document.getElementById(id);
  async function api(path, body) {
    const res = await fetch('/api/auth' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error_description || data.error || 'Something went wrong.');
    return data;
  }
  // The address comes from our own server, but never navigate to a scheme that
  // runs code. Custom app schemes (claude://...) and https are what clients use.
  function go(data) {
    if (!data || !data.url) return;
    const target = new URL(data.url, location.origin);
    if (/^(javascript|data|vbscript|file|blob):$/i.test(target.protocol)) throw new Error('Refusing to open that address.');
    location.href = target.href;
  }
`;

function page(title: string, body: string, script: string): Response {
  // A fresh random value per response: only the script and style tags that carry
  // it may run, so injected markup could not execute even if one slipped in.
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style nonce="${nonce}">${STYLE}</style></head><body>${body}<script nonce="${nonce}">${COMMON}${script}</script></body></html>`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Pages hold sign-in forms: never let another site frame them, and keep
      // the OAuth query out of Referer headers.
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        `style-src 'nonce-${nonce}'`,
        "connect-src 'self'", // the pages only talk to this server
        "form-action 'self'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
      ].join("; "),
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
      "cache-control": "no-store",
    },
  });
}

export function signInPage(): Response {
  return page(
    "Sign in to Stockroom",
    `<h1>Stockroom</h1>
<p class="muted" id="intro">Sign in to connect your assistant.</p>
<form id="f">
  <div id="nameRow" hidden><label for="name">Your name</label><input id="name" type="text" autocomplete="name"></div>
  <label for="email">Email</label><input id="email" type="email" required autocomplete="email">
  <label for="password">Password</label><input id="password" type="password" required minlength="8" autocomplete="current-password">
  <p class="error" id="err" role="alert"></p>
  <button id="submit" type="submit">Sign in</button>
  <button id="toggle" class="link" type="button">Create an account</button>
</form>`,
    `
  let signUp = false;
  $('toggle').onclick = () => {
    signUp = !signUp;
    $('nameRow').hidden = !signUp;
    $('submit').textContent = signUp ? 'Create account' : 'Sign in';
    $('toggle').textContent = signUp ? 'I already have an account' : 'Create an account';
  };
  $('f').onsubmit = async (e) => {
    e.preventDefault();
    $('err').textContent = '';
    const email = $('email').value, password = $('password').value;
    const oauth_query = signedQuery();
    try {
      const data = signUp
        ? await api('/sign-up/email', { name: $('name').value || email.split('@')[0], email, password, oauth_query })
        : await api('/sign-in/email', { email, password, oauth_query });
      if (data.url) go(data); else $('intro').textContent = 'Signed in. You can close this page.';
    } catch (err) { $('err').textContent = err.message; }
  };`,
  );
}

export function selectCompanyPage(): Response {
  return page(
    "Choose a company",
    `<h1>Choose a company</h1>
<p class="muted">This connection will only see this company's data. To use another company later, connect again.</p>
<form id="f"><ul id="list" class="plain"></ul>
<p class="error" id="err" role="alert"></p><button type="submit">Continue</button></form>`,
    `
  (async () => {
    try {
      const [orgs, session] = await Promise.all([api('/organization/list'), api('/get-session')]);
      const active = session && session.session && session.session.activeOrganizationId;
      for (const o of orgs) {
        const li = document.createElement('li'), label = document.createElement('label');
        const r = document.createElement('input');
        r.type = 'radio'; r.name = 'org'; r.value = o.id; r.checked = o.id === active;
        label.append(r, ' ', o.name); li.append(label); $('list').append(li);
      }
    } catch (err) { $('err').textContent = err.message; }
  })();
  $('f').onsubmit = async (e) => {
    e.preventDefault();
    const chosen = document.querySelector('input[name=org]:checked');
    if (!chosen) { $('err').textContent = 'Pick a company.'; return; }
    try {
      await api('/organization/set-active', { organizationId: chosen.value });
      go(await api('/oauth2/continue', { postLogin: true, oauth_query: signedQuery() }));
    } catch (err) { $('err').textContent = err.message; }
  };`,
  );
}

export function consentPage(): Response {
  return page(
    "Allow access",
    `<h1>Allow access?</h1>
<p><strong id="client">An application</strong> wants to use Stockroom as you, in <strong id="org">your company</strong>.</p>
<p class="muted" id="where" hidden>After you allow, you will be sent to <strong id="host"></strong>. Only continue if you trust that address.</p>
<p class="muted">It is asking to:</p><ul id="scopes"></ul>
<p class="error" id="err" role="alert"></p>
<button id="allow" type="button">Allow</button><button id="deny" type="button">Deny</button>`,
    `
  const LABELS = {
    openid: 'Know who you are', profile: 'See your name', email: 'See your email address',
    offline_access: 'Stay connected until you disconnect it',
    'notes:read': 'Read your notes', 'notes:write': 'Create and delete your notes',
  };
  try {
    const back = new URL(params.get('redirect_uri') || '');
    $('host').textContent = back.protocol === 'http:' || back.protocol === 'https:' ? back.host : back.protocol + '//';
    $('where').hidden = false;
  } catch (err) { /* no redirect address shown */ }
  for (const s of (params.get('scope') || '').split(' ').filter(Boolean)) {
    const li = document.createElement('li'); li.textContent = LABELS[s] || s; $('scopes').append(li);
  }
  (async () => {
    try {
      const id = params.get('client_id');
      if (id) { const c = await api('/oauth2/public-client?client_id=' + encodeURIComponent(id)); $('client').textContent = c.client_name || id; }
      const [orgs, session] = await Promise.all([api('/organization/list'), api('/get-session')]);
      const active = session && session.session && session.session.activeOrganizationId;
      const o = orgs.find((x) => x.id === active); if (o) $('org').textContent = o.name;
    } catch (err) { /* the names are a courtesy; the buttons still work */ }
  })();
  async function answer(accept) {
    try { go(await api('/oauth2/consent', { accept, oauth_query: signedQuery() })); }
    catch (err) { $('err').textContent = err.message; }
  }
  $('allow').onclick = () => answer(true);
  $('deny').onclick = () => answer(false);`,
  );
}
