const fs = require('fs');
const vm = require('vm');

function makeEl(id) {
    const classes = new Set();
    return {
        id,
        style: {},
        dataset: {},
        innerHTML: '',
        textContent: '',
        value: '',
        disabled: false,
        onclick: null,
        onsubmit: null,
        classList: {
            add(...names) { names.forEach((name) => classes.add(name)); },
            remove(...names) { names.forEach((name) => classes.delete(name)); },
            contains(name) { return classes.has(name); },
            toggle(name, force) {
                const next = force === undefined ? !classes.has(name) : !!force;
                if (next) classes.add(name); else classes.delete(name);
                return next;
            },
        },
        addEventListener() {},
        focus() {},
        querySelectorAll() { return []; },
    };
}

const els = {};
const documentStub = {
    getElementById(id) { if (!els[id]) els[id] = makeEl(id); return els[id]; },
    addEventListener() {},
    querySelectorAll() { return []; },
    body: makeEl('body'),
};
const windowStub = {
    location: { port: '4000', href: 'http://localhost:4000/' },
    addEventListener() {},
    querySelectorAll() { return []; },
    Church2API: undefined,
};

global.window = windowStub;
global.document = documentStub;
global.localStorage = { getItem: () => null, setItem() {} };
global.navigator = { serviceWorker: { getRegistrations: () => Promise.resolve([]), register: () => Promise.resolve() } };
global.console = console;

const src = fs.readFileSync('frontend/app.js', 'utf8');
vm.runInThisContext(src, { filename: 'frontend/app.js' });

// Fire window.onload: it exposes window.ChurchApp before init() runs, and init
// failures are caught inside the handler, so this mirrors a real page load.
if (typeof windowStub.onload === 'function') windowStub.onload();

const App = windowStub.ChurchApp;
if (!App) { console.error('FAIL: ChurchApp not exposed'); process.exit(1); }
App.handleMfaRequest = () => {};
App.apiEnabled = () => false;

function render(step, ctx) {
    const auth = documentStub.getElementById('auth-screen');
    App.showAuthScreen(step, ctx || {});
    return auth.innerHTML;
}

const checks = [];
function expect(name, cond) { checks.push([name, !!cond]); }

let html = render('credentials');
expect('login has auth-shell', html.includes('class="auth-shell"'));
expect('login has brand hero', html.includes('class="auth-hero"'));
expect('login has brand eyebrow', html.includes('auth-eyebrow'));
expect('login has form panel', html.includes('class="auth-panel"'));
expect('login has theme switch', html.includes('auth-theme-btn'));
expect('login form present', html.includes('id="login-form"'));
expect('login has title', html.includes('class="auth-title"'));
expect('login console label', html.includes('Ministry Console'));
expect('login has register link', html.includes('id="login-register"'));
expect('login has Google sign-in', html.includes('id="auth-google"'));

html = render('register');
expect('register form present', html.includes('id="register-form"'));
expect('register back link', html.includes('id="register-back"'));
expect('register campus select', html.includes('id="reg-branch"'));

html = render('mfa', { email: 'a@b.c', methods: ['email'] });
expect('mfa form present', html.includes('id="mfa-form"'));
expect('mfa code input', html.includes('id="mfa-code"'));
expect('mfa back link', html.includes('id="mfa-back"'));
expect('mfa resend link', html.includes('id="mfa-resend"'));

let pass = 0, fail = 0;
for (const [name, ok] of checks) {
    if (ok) { pass++; console.log('PASS: ' + name); }
    else { fail++; console.log('FAIL: ' + name); }
}
console.log(`\nRender smoke test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
