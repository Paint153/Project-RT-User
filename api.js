/*
 * Data layer for the customer app: window.customerApi.
 *
 * APP_CONFIG.CUSTOMER_MOCK = true  -> data lives in localStorage and the status
 *                                     advances with time (see logic.js).
 * APP_CONFIG.CUSTOMER_MOCK = false -> calls the backend under API_BASE_URL.
 *
 * Both modes return the same shapes:
 *   vehicle     { id, brand, model, color, plateLetters, plateNumber, province }
 *   photo       { id, type, note, fileName, url? }
 *   listItem    { id, status, plate, brand, model, submittedAt }
 *   inspection  { id, status, plate, brand, model, color, province, submittedAt,
 *                 staffMessage, timeline: [{ status, at, message }], photos: [photo],
 *                 result: null | { summary, completedAt, findings: [{ area, damage, note }] } }
 */
(function () {
    "use strict";

    const logic = window.CustomerLogic;
    const auth = window.customerAuth;
    const config = window.APP_CONFIG || {};
    const MOCK_KEY = "customer.mock.db";
    const MOCK_INFO_MESSAGE = "รูปบริเวณที่ต้องการตรวจยังไม่ชัดเจน กรุณาถ่ายเพิ่มจากระยะใกล้ในที่ที่มีแสงเพียงพอ (ข้อความตัวอย่างจากโหมดทดลอง)";
    const MOCK_DONE_MESSAGE = "ตรวจสอบเสร็จสิ้นแล้ว (ข้อความตัวอย่างจากโหมดทดลอง)";

    function isMock() {
        return Boolean(config.CUSTOMER_MOCK);
    }

    // ---- real backend -----------------------------------------------------
    async function request(path, options, fallback) {
        let response;
        try {
            response = await auth.apiFetch(auth.apiBase + path, options);
        } catch (error) {
            throw new Error("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบว่า API เปิดอยู่");
        }
        let body = null;
        try {
            body = await response.json();
        } catch (error) {
            body = null;
        }
        if (response.status === 401) throw new Error("เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง");
        if (!response.ok) throw new Error(logic.getErrorMessage(body, fallback + " (" + response.status + ")"));
        return body;
    }

    function jsonPost(path, payload, fallback) {
        return request(path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        }, fallback);
    }

    const real = {
        createVehicle: (vehicle) => jsonPost("/api/customer/vehicles", vehicle, "บันทึกข้อมูลรถไม่สำเร็จ"),
        createInspection: (vehicleId) => jsonPost("/api/customer/inspections", { vehicleId }, "สร้างงานตรวจไม่สำเร็จ"),
        uploadPhoto(id, photo) {
            const form = new FormData();
            form.append("type", photo.type);
            form.append("note", photo.note || "");
            form.append("file", photo.file);
            return request("/api/customer/inspections/" + encodeURIComponent(id) + "/photos",
                { method: "POST", body: form }, "อัปโหลดรูปไม่สำเร็จ");
        },
        submitInspection: (id) => request("/api/customer/inspections/" + encodeURIComponent(id) + "/submit",
            { method: "POST" }, "ส่งตรวจไม่สำเร็จ"),
        listInspections: () => request("/api/customer/inspections", { method: "GET" }, "โหลดรายการไม่สำเร็จ"),
        getInspection: (id) => request("/api/customer/inspections/" + encodeURIComponent(id),
            { method: "GET" }, "โหลดรายละเอียดไม่สำเร็จ"),
    };

    // ---- mock (localStorage) ----------------------------------------------
    function loadDb() {
        try {
            const db = JSON.parse(window.localStorage.getItem(MOCK_KEY) || "null");
            if (db && Array.isArray(db.vehicles) && Array.isArray(db.inspections)) return db;
        } catch (error) {
            /* fall through to an empty database */
        }
        return { seq: 1, vehicles: [], inspections: [] };
    }

    function saveDb(db) {
        try {
            window.localStorage.setItem(MOCK_KEY, JSON.stringify(db));
        } catch (error) {
            throw new Error("บันทึกข้อมูลทดลองในเบราว์เซอร์ไม่ได้");
        }
    }

    function nextId(db, prefix) {
        db.seq += 1;
        return prefix + db.seq;
    }

    function pause() {
        return new Promise((resolve) => setTimeout(resolve, 120));
    }

    function mockTimeline(inspection, nowMs) {
        const timeline = [];
        inspection.rounds.forEach((round, index) => {
            const isLast = index === inspection.rounds.length - 1;
            logic.mockRoundEvents(round.startedAt, isLast ? nowMs : Infinity, round.wantsMoreInfo).forEach((event) => {
                if (event.status === "NEED_MORE_INFO") event.message = MOCK_INFO_MESSAGE;
                if (event.status === "COMPLETED") event.message = MOCK_DONE_MESSAGE;
                timeline.push(event);
            });
        });
        return timeline;
    }

    // Sample result so the history tab has something to show. One finding per AREA photo.
    function mockResult(inspection, completedAt) {
        const damages = ["รอยขีดข่วน", "รอยบุบ", "สีลอก"];
        const findings = inspection.photos
            .filter((photo) => photo.type === "AREA")
            .map((photo, index) => ({
                area: photo.note || photo.fileName,
                damage: damages[index % damages.length],
                note: "",
            }));
        return {
            summary: findings.length
                ? "พบจุดที่ควรตรวจสอบ " + findings.length + " จุด (ผลตัวอย่างจากโหมดทดลอง)"
                : "ไม่พบความเสียหายที่ต้องแจ้ง (ผลตัวอย่างจากโหมดทดลอง)",
            completedAt,
            findings,
        };
    }

    function mockView(db, inspection) {
        const vehicle = db.vehicles.find((item) => item.id === inspection.vehicleId) || {};
        const timeline = mockTimeline(inspection, Date.now());
        const last = timeline[timeline.length - 1];
        const status = last ? last.status : "DRAFT";
        const firstRound = inspection.rounds[0];
        const result = status === "COMPLETED" ? mockResult(inspection, last.at) : null;
        return {
            id: inspection.id,
            status,
            plate: logic.formatPlate(vehicle.plateLetters, vehicle.plateNumber),
            brand: vehicle.brand || "",
            model: vehicle.model || "",
            color: vehicle.color || "",
            province: vehicle.province || "",
            submittedAt: firstRound ? firstRound.startedAt : null,
            staffMessage: last && last.message ? last.message : "",
            timeline,
            result,
            photos: inspection.photos.map((photo) => Object.assign({}, photo)),
        };
    }

    function findInspection(db, id) {
        const inspection = db.inspections.find((item) => item.id === id);
        if (!inspection) throw new Error("ไม่พบงานตรวจนี้");
        return inspection;
    }

    const mock = {
        async createVehicle(vehicle) {
            await pause();
            const db = loadDb();
            const record = Object.assign({ id: nextId(db, "v") }, vehicle);
            db.vehicles.push(record);
            saveDb(db);
            return Object.assign({}, record);
        },
        async createInspection(vehicleId) {
            await pause();
            const db = loadDb();
            if (!db.vehicles.some((item) => item.id === vehicleId)) throw new Error("ไม่พบข้อมูลรถ");
            const record = { id: nextId(db, "i"), vehicleId, createdAt: Date.now(), rounds: [], photos: [] };
            db.inspections.push(record);
            saveDb(db);
            return mockView(db, record);
        },
        async uploadPhoto(id, photo) {
            await pause();
            const db = loadDb();
            const inspection = findInspection(db, id);
            const single = logic.PHOTO_TYPES.some((item) => item.type === photo.type && !item.multiple);
            if (single) inspection.photos = inspection.photos.filter((item) => item.type !== photo.type);
            const record = {
                id: nextId(db, "p"),
                type: photo.type,
                note: photo.note || "",
                fileName: photo.file && photo.file.name ? photo.file.name : "photo",
            };
            inspection.photos.push(record);
            saveDb(db);
            return Object.assign({}, record);
        },
        async submitInspection(id) {
            await pause();
            const db = loadDb();
            const inspection = findInspection(db, id);
            const view = mockView(db, inspection);
            if (view.status !== "DRAFT" && view.status !== "NEED_MORE_INFO") {
                throw new Error("งานตรวจนี้ส่งแล้ว ไม่สามารถส่งซ้ำได้");
            }
            if (!logic.canSubmit(inspection.photos)) throw new Error("กรุณาอัปโหลดรูปให้ครบ 4 มุมก่อนส่งตรวจ");
            // Only the very first submit in the whole mock database asks for more info.
            const firstEver = !db.inspections.some((item) => item.rounds.length > 0);
            inspection.rounds.push({ startedAt: Date.now(), wantsMoreInfo: firstEver });
            saveDb(db);
            return mockView(db, inspection);
        },
        async listInspections() {
            await pause();
            const db = loadDb();
            return db.inspections
                .map((item) => mockView(db, item))
                .filter((item) => item.status !== "DRAFT")
                .sort((a, b) => b.submittedAt - a.submittedAt)
                .map((item) => ({
                    id: item.id, status: item.status, plate: item.plate,
                    brand: item.brand, model: item.model, submittedAt: item.submittedAt,
                }));
        },
        async getInspection(id) {
            await pause();
            const db = loadDb();
            return mockView(db, findInspection(db, id));
        },
    };

    function pick(name) {
        return function () {
            return (isMock() ? mock : real)[name].apply(null, arguments);
        };
    }

    window.customerApi = {
        get isMock() { return isMock(); },
        createVehicle: pick("createVehicle"),
        createInspection: pick("createInspection"),
        uploadPhoto: pick("uploadPhoto"),
        submitInspection: pick("submitInspection"),
        listInspections: pick("listInspections"),
        getInspection: pick("getInspection"),
    };
})();
