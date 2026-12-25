const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "logic.js"), "utf8");
const sandbox = {};
sandbox.window = sandbox;
vm.runInNewContext(source, sandbox);
const L = sandbox.CustomerLogic;

// Values from the vm context have another realm's prototypes; compare plain copies.
const plain = (value) => JSON.parse(JSON.stringify(value));

const MB = 1024 * 1024;
const validVehicle = {
    brand: "Toyota", model: "Vios", color: "ขาว",
    plateLetters: "กก", plateNumber: "1234", province: "กรุงเทพมหานคร",
};

// ---- vehicle form ----------------------------------------------------------
test("valid vehicle has no errors", () => {
    assert.deepEqual(plain(L.validateVehicle(validVehicle)), {});
});

test("empty vehicle reports a Thai error for every field", () => {
    const errors = plain(L.validateVehicle({}));
    assert.deepEqual(Object.keys(errors).sort(),
        ["brand", "color", "model", "plateLetters", "plateNumber", "province"]);
    assert.equal(errors.brand, "กรุณาเลือกยี่ห้อ");
    assert.equal(errors.plateNumber, "กรุณากรอกเลขทะเบียน");
});

test("model must belong to the chosen brand", () => {
    const errors = plain(L.validateVehicle({ ...validVehicle, model: "Civic" }));
    assert.equal(errors.model, "รุ่นที่เลือกไม่ตรงกับยี่ห้อ");
    assert.deepEqual(plain(L.modelsFor("Honda")).includes("Civic"), true);
    assert.deepEqual(plain(L.modelsFor("nope")), []);
});

test("plate letters accept 0-1 leading digit then 1-3 Thai consonants", () => {
    ["กก", "ขฆ", "1กก", "3ฒข", "กขค", "9กขค"].forEach((letters) => {
        const errors = plain(L.validateVehicle({ ...validVehicle, plateLetters: letters }));
        assert.equal(errors.plateLetters, undefined, letters);
    });
    ["", "12กก", "1", "กกกก", "ab", "1AB", "ก1ก", "กก!"].forEach((letters) => {
        const errors = plain(L.validateVehicle({ ...validVehicle, plateLetters: letters }));
        assert.ok(errors.plateLetters, letters);
    });
});

test("plate letters ignore spaces, so '1 กก' is accepted", () => {
    assert.equal(plain(L.validateVehicle({ ...validVehicle, plateLetters: "1 กก" })).plateLetters, undefined);
    assert.equal(L.formatPlate("1 กก", " 1234 "), "1กก 1234");
});

test("plate number accepts 1-4 digits only", () => {
    ["1", "12", "1234"].forEach((n) => {
        assert.equal(plain(L.validateVehicle({ ...validVehicle, plateNumber: n })).plateNumber, undefined, n);
    });
    ["", "12345", "12a", "-1", "1 2"].forEach((n) => {
        assert.ok(plain(L.validateVehicle({ ...validVehicle, plateNumber: n })).plateNumber, n);
    });
});

test("color is required and limited to 30 characters; province must be known", () => {
    assert.ok(L.validateVehicle({ ...validVehicle, color: "   " }).color);
    assert.ok(L.validateVehicle({ ...validVehicle, color: "ก".repeat(31) }).color);
    assert.ok(L.validateVehicle({ ...validVehicle, province: "Atlantis" }).province);
});

test("province list has the 77 Thai provinces without duplicates", () => {
    assert.equal(L.PROVINCES.length, 77);
    assert.equal(new Set(L.PROVINCES).size, 77);
});

// ---- the 4-angle rule ----------------------------------------------------------
test("submit needs all four main angles", () => {
    assert.equal(L.canSubmit([]), false);
    assert.equal(L.canSubmit([{ type: "FRONT" }, { type: "BACK" }, { type: "LEFT" }]), false);
    assert.equal(L.canSubmit([{ type: "FRONT" }, { type: "BACK" }, { type: "LEFT" }, { type: "AREA" }]), false);
    assert.equal(L.canSubmit([{ type: "FRONT" }, { type: "BACK" }, { type: "LEFT" }, { type: "RIGHT" }]), true);
});

test("AREA photos are optional and extra photos do not matter", () => {
    const four = ["FRONT", "BACK", "LEFT", "RIGHT"].map((type) => ({ type }));
    assert.equal(L.canSubmit(four.concat([{ type: "AREA" }, { type: "AREA" }])), true);
});

test("missingAngles lists what is left, in order", () => {
    const missing = plain(L.missingAngles([{ type: "BACK" }, { type: "AREA" }]));
    assert.deepEqual(missing.map((item) => item.type), ["FRONT", "LEFT", "RIGHT"]);
});

test("there are five photo cards and only AREA takes several photos", () => {
    assert.deepEqual(plain(L.PHOTO_TYPES.map((item) => item.type)), ["FRONT", "BACK", "LEFT", "RIGHT", "AREA"]);
    assert.deepEqual(plain(L.PHOTO_TYPES.filter((item) => item.multiple).map((item) => item.type)), ["AREA"]);
});

// ---- file type and size -------------------------------------------------------------
test("accepts jpg, png and heic up to 10 MB", () => {
    [
        { name: "a.jpg", type: "image/jpeg", size: 1000 },
        { name: "a.png", type: "image/png", size: 1000 },
        { name: "a.heic", type: "image/heic", size: 1000 },
        { name: "a.heif", type: "image/heif", size: 1000 },
        { name: "big.jpg", type: "image/jpeg", size: 10 * MB },
    ].forEach((file) => assert.equal(L.validateFile(file).ok, true, file.name));
});

test("accepts HEIC when the browser reports an empty type", () => {
    assert.equal(L.validateFile({ name: "IMG_1.HEIC", type: "", size: 5000 }).ok, true);
    assert.equal(L.validateFile({ name: "IMG_1.jpg", type: "application/octet-stream", size: 5000 }).ok, true);
});

test("rejects other types with a Thai message", () => {
    const gif = L.validateFile({ name: "a.gif", type: "image/gif", size: 1000 });
    assert.equal(gif.ok, false);
    assert.equal(gif.message, "a.gif: รองรับเฉพาะไฟล์ JPG, PNG หรือ HEIC เท่านั้น");
    assert.equal(L.validateFile({ name: "a.pdf", type: "application/pdf", size: 1000 }).ok, false);
    assert.equal(L.validateFile({ name: "a.exe", type: "", size: 1000 }).ok, false);
    assert.equal(L.validateFile({ name: "noext", type: "", size: 1000 }).ok, false);
});

test("rejects files over 10 MB and empty files", () => {
    const big = L.validateFile({ name: "big.jpg", type: "image/jpeg", size: 10 * MB + 1 });
    assert.equal(big.ok, false);
    assert.equal(big.message, "big.jpg: ไฟล์ใหญ่เกิน 10 MB");
    assert.equal(L.validateFile({ name: "e.jpg", type: "image/jpeg", size: 0 }).ok, false);
    assert.equal(L.validateFile(null).ok, false);
});

// ---- status mapping -----------------------------------------------------------------
test("status codes map to Thai text and colour", () => {
    const expected = {
        PENDING_REVIEW: ["รอการตรวจสอบ", "gray"],
        PROCESSING: ["กำลังประมวลผล", "blue"],
        AWAITING_STAFF: ["รอเจ้าหน้าที่ตรวจสอบ", "orange"],
        NEED_MORE_INFO: ["รอข้อมูลเพิ่มเติม", "yellow"],
        COMPLETED: ["ตรวจสอบเสร็จสิ้น", "green"],
    };
    Object.keys(expected).forEach((code) => {
        const info = L.statusInfo(code);
        assert.equal(info.label, expected[code][0], code);
        assert.equal(info.tone, expected[code][1], code);
        assert.equal(info.className, "badge badge--" + expected[code][1], code);
    });
});

test("unknown status falls back to gray, including inherited object keys", () => {
    ["WHAT", "", undefined, "constructor", "__proto__"].forEach((code) => {
        const info = L.statusInfo(code);
        assert.equal(info.label, "ไม่ทราบสถานะ");
        assert.equal(info.tone, "gray");
    });
});

test("mock status advances with time and can end in NEED_MORE_INFO or COMPLETED", () => {
    assert.equal(L.mockStatusAt(0, false), "PENDING_REVIEW");
    assert.equal(L.mockStatusAt(20000, false), "PROCESSING");
    assert.equal(L.mockStatusAt(50000, false), "AWAITING_STAFF");
    assert.equal(L.mockStatusAt(90000, true), "NEED_MORE_INFO");
    assert.equal(L.mockStatusAt(90000, false), "COMPLETED");
    const events = plain(L.mockRoundEvents(1000, 1000 + 60000, false));
    assert.deepEqual(events.map((event) => event.status), ["PENDING_REVIEW", "PROCESSING", "AWAITING_STAFF"]);
});

// ---- forms and errors ------------------------------------------------------------------
test("login and register validation", () => {
    assert.deepEqual(Object.keys(L.validateLogin({})).sort(), ["email", "password"]);
    assert.ok(L.validateLogin({ email: "x", password: "y" }).email);
    assert.deepEqual(plain(L.validateLogin({ email: "a@b.co", password: "x" })), {});
    const bad = L.validateRegister({ name: "", email: "a@b.co", password: "short", confirmPassword: "other" });
    assert.ok(bad.name && bad.password && bad.confirmPassword);
    const good = L.validateRegister({ name: "สมชาย", email: "a@b.co", password: "longenough", confirmPassword: "longenough" });
    assert.deepEqual(plain(good), {});
});

test("getErrorMessage handles string, list and missing detail", () => {
    assert.equal(L.getErrorMessage({ detail: "เกิดข้อผิดพลาด" }, "x"), "เกิดข้อผิดพลาด");
    assert.equal(L.getErrorMessage({ detail: [{ msg: "a" }, "b"] }, "x"), "a; b");
    assert.equal(L.getErrorMessage({}, "สำรอง"), "สำรอง");
    assert.equal(L.getErrorMessage(null, "สำรอง"), "สำรอง");
});
