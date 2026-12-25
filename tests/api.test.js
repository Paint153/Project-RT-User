const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const read = (name) => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const API = "http://127.0.0.1:8000";

function createHarness({ mock, fetchImpl }) {
    const local = new Map();
    const calls = [];
    const window = {
        APP_CONFIG: { API_BASE_URL: API, CUSTOMER_MOCK: mock },
        localStorage: {
            getItem: (key) => (local.has(key) ? local.get(key) : null),
            setItem: (key, value) => local.set(key, String(value)),
        },
        sessionStorage: { getItem: () => "tok", setItem() {}, removeItem() {} },
        fetch: async (input, init) => {
            calls.push({ url: String(input), init: init || {} });
            return fetchImpl(String(input), init || {});
        },
    };
    const context = { window, Headers, URL, FormData, JSON, Date, Promise, Math, Infinity, Error, setTimeout };
    ["logic.js", "auth.js", "api.js"].forEach((name) => vm.runInNewContext(read(name), context));
    return { window, calls, api: window.customerApi };
}

const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const vehicle = {
    brand: "Toyota", model: "Vios", color: "ขาว", plateLetters: "1กก", plateNumber: "1234", province: "ภูเก็ต",
};
const file = { name: "a.jpg", type: "image/jpeg", size: 100 };

test("real mode calls the six customer endpoints with the token", async () => {
    const h = createHarness({ mock: false, fetchImpl: () => ok({ id: "9" }) });
    await h.api.createVehicle(vehicle);
    await h.api.createInspection("9");
    await h.api.uploadPhoto("9", { type: "FRONT", note: "n", file: new Blob(["x"]) });
    await h.api.submitInspection("9");
    await h.api.listInspections();
    await h.api.getInspection("9");
    assert.deepEqual(h.calls.map((c) => (c.init.method || "GET") + " " + c.url.replace(API, "")), [
        "POST /api/customer/vehicles",
        "POST /api/customer/inspections",
        "POST /api/customer/inspections/9/photos",
        "POST /api/customer/inspections/9/submit",
        "GET /api/customer/inspections",
        "GET /api/customer/inspections/9",
    ]);
    h.calls.forEach((c) => assert.equal(new Headers(c.init.headers).get("Authorization"), "Bearer tok"));
    const form = h.calls[2].init.body;
    assert.equal(form.get("type"), "FRONT");
    assert.equal(form.get("note"), "n");
    assert.ok(form.get("file"));
});

test("real mode turns an API error into a Thai-friendly Error", async () => {
    const h = createHarness({
        mock: false,
        fetchImpl: () => new Response(JSON.stringify({ detail: "ทะเบียนซ้ำ" }), { status: 422 }),
    });
    await assert.rejects(() => h.api.createVehicle(vehicle), /ทะเบียนซ้ำ/);
});

test("mock mode: draft, upload, submit, and the first job asks for more info", async () => {
    const h = createHarness({ mock: true, fetchImpl: () => { throw new Error("no network in mock mode"); } });
    const v = await h.api.createVehicle(vehicle);
    const draft = await h.api.createInspection(v.id);
    assert.equal(draft.status, "DRAFT");
    await assert.rejects(() => h.api.submitInspection(draft.id), /4 มุม/);
    for (const type of ["FRONT", "BACK", "LEFT", "RIGHT"]) {
        await h.api.uploadPhoto(draft.id, { type, note: "", file });
    }
    assert.equal((await h.api.listInspections()).length, 0, "drafts are not listed");
    const sent = await h.api.submitInspection(draft.id);
    assert.equal(sent.status, "PENDING_REVIEW");
    assert.equal(sent.plate, "1กก 1234");
    assert.equal(h.calls.length, 0);

    const realNow = Date.now;
    Date.now = () => realNow() + 100000;
    try {
        const later = await h.api.getInspection(draft.id);
        assert.equal(later.status, "NEED_MORE_INFO");
        assert.ok(later.staffMessage);
        assert.equal((await h.api.listInspections())[0].status, "NEED_MORE_INFO");
        await h.api.submitInspection(draft.id);
        const again = await h.api.getInspection(draft.id);
        assert.equal(again.status, "PENDING_REVIEW");
        assert.ok(again.timeline.length >= 5, "earlier round stays in the timeline");
    } finally {
        Date.now = realNow;
    }
});
