const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "auth.js"), "utf8");
const API = "http://127.0.0.1:8000";

function createHarness({ token, user, mock = false, fetchImpl } = {}) {
    const storage = new Map();
    if (token) storage.set("customer.auth.token", token);
    if (user) storage.set("customer.auth.user", JSON.stringify(user));
    const calls = [];
    const window = {
        APP_CONFIG: { API_BASE_URL: API, CUSTOMER_MOCK: mock },
        sessionStorage: {
            getItem: (key) => (storage.has(key) ? storage.get(key) : null),
            setItem: (key, value) => storage.set(key, String(value)),
            removeItem: (key) => storage.delete(key),
        },
        fetch: async (input, init) => {
            calls.push({ url: String(input), init: init || {} });
            return fetchImpl ? fetchImpl(String(input), init || {}) : new Response("{}", { status: 200 });
        },
    };
    const originalFetch = window.fetch;
    vm.runInNewContext(source, { window, Headers, URL, JSON, Boolean, String, Number, Math, Promise });
    return { window, storage, calls, auth: window.customerAuth, originalFetch };
}

const auth = (h) => h.auth;
const headerOf = (call) => new Headers(call.init.headers).get("Authorization");
const json = (body, status = 200, headers = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

test("does not wrap window.fetch", () => {
    const h = createHarness();
    assert.equal(h.window.fetch, h.originalFetch);
});

test("apiFetch adds the customer token to API_BASE_URL requests", async () => {
    const h = createHarness({ token: "tok" });
    await auth(h).apiFetch(API + "/api/customer/inspections");
    assert.equal(headerOf(h.calls[0]), "Bearer tok");
});

test("apiFetch resolves relative paths against API_BASE_URL and adds the token", async () => {
    const h = createHarness({ token: "tok" });
    await auth(h).apiFetch("/api/customer/inspections");
    assert.equal(h.calls[0].url, API + "/api/customer/inspections");
    assert.equal(headerOf(h.calls[0]), "Bearer tok");
});

test("apiFetch sends no Authorization to any other origin", async () => {
    const h = createHarness({ token: "tok" });
    await auth(h).apiFetch("https://example.com/api/customer/inspections");
    await auth(h).apiFetch("http://127.0.0.1:9999/api/x");
    await auth(h).apiFetch("http://127.0.0.1:8000.evil.test/api/x");
    h.calls.forEach((call) => assert.equal(call.init.headers, undefined, call.url));
});

test("apiFetch keeps an Authorization header the caller set", async () => {
    const h = createHarness({ token: "tok" });
    await auth(h).apiFetch(API + "/api/x", { headers: { Authorization: "Bearer other" } });
    assert.equal(headerOf(h.calls[0]), "Bearer other");
});

test("a 401 clears the customer session and notifies listeners", async () => {
    const h = createHarness({ token: "tok", user: { name: "A" }, fetchImpl: () => json({}, 401) });
    const messages = [];
    auth(h).onSignedOut((message) => messages.push(message));
    const response = await auth(h).apiFetch(API + "/api/customer/inspections");
    assert.equal(response.status, 401);
    assert.equal(auth(h).getToken(), null);
    assert.equal(auth(h).getUser(), null);
    assert.equal(messages.length, 1);
    assert.match(messages[0], /เซสชันหมดอายุ/);
});

test("a 401 from the login endpoint does not trigger sign-out handling", async () => {
    const h = createHarness({ token: "tok", fetchImpl: () => json({}, 401) });
    let fired = false;
    auth(h).onSignedOut(() => { fired = true; });
    await auth(h).apiFetch(API + "/api/customer/auth/login", { method: "POST" });
    assert.equal(fired, false);
    assert.equal(auth(h).getToken(), "tok");
});

test("signIn stores customer.auth.* only and never fieldnote.auth.*", async () => {
    const h = createHarness({
        fetchImpl: () => json({ token: "abc", user: { id: 1, name: "สมชาย", role: "customer" } }),
    });
    const result = await auth(h).signIn(" a@b.co ", "pw");
    assert.equal(result.ok, true);
    assert.equal(h.calls[0].url, API + "/api/customer/auth/login");
    assert.deepEqual(JSON.parse(h.calls[0].init.body), { email: "a@b.co", password: "pw" });
    assert.deepEqual([...h.storage.keys()].sort(), ["customer.auth.token", "customer.auth.user"]);
    assert.equal(h.storage.get("customer.auth.token"), "abc");
});

test("signIn rejects a non-customer role and keeps nothing", async () => {
    const h = createHarness({ fetchImpl: () => json({ token: "abc", user: { role: "staff" } }) });
    const result = await auth(h).signIn("a@b.co", "pw");
    assert.equal(result.ok, false);
    assert.equal(h.storage.size, 0);
});

test("signIn maps 401, 429 and network failure to Thai messages", async () => {
    let h = createHarness({ fetchImpl: () => json({}, 401) });
    assert.equal((await auth(h).signIn("a@b.co", "x")).message, "อีเมลหรือรหัสผ่านไม่ถูกต้อง");
    h = createHarness({ fetchImpl: () => json({}, 429, { "Retry-After": "30" }) });
    assert.match((await auth(h).signIn("a@b.co", "x")).message, /30 วินาที/);
    h = createHarness({ fetchImpl: () => { throw new Error("down"); } });
    assert.match((await auth(h).signIn("a@b.co", "x")).message, /เชื่อมต่อเซิร์ฟเวอร์ไม่ได้/);
});

test("register posts to the customer endpoint and maps 409", async () => {
    let h = createHarness({
        fetchImpl: () => json({ token: "t", user: { id: 2, name: "N", role: "customer" } }, 201),
    });
    const ok = await auth(h).register("N", "n@x.co", "password1");
    assert.equal(ok.ok, true);
    assert.equal(h.calls[0].url, API + "/api/customer/auth/register");
    assert.deepEqual(JSON.parse(h.calls[0].init.body), { name: "N", email: "n@x.co", password: "password1" });
    h = createHarness({ fetchImpl: () => json({}, 409) });
    assert.equal((await auth(h).register("N", "n@x.co", "password1")).message, "อีเมลนี้ถูกใช้สมัครแล้ว");
});

test("mock mode signs in without any network call", async () => {
    const h = createHarness({ mock: true });
    const result = await auth(h).signIn("a@b.co", "pw");
    assert.equal(result.ok, true);
    assert.equal(h.calls.length, 0);
    assert.equal(auth(h).isSignedIn(), true);
    auth(h).signOut();
    assert.equal(auth(h).isSignedIn(), false);
});
