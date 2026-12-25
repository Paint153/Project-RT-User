/*
 * Pure rules for the customer app: no DOM, no network.
 * Loaded before auth.js / api.js / app.js and covered by tests/logic.test.js.
 */
(function () {
    "use strict";

    // ---- Rules you may want to edit --------------------------------------
    // Plate "letters" box: 0-1 leading digit, then 1-3 Thai consonants.  e.g. กก, 1กก, 3ฒข
    const PLATE_LETTERS_PATTERN = /^[0-9]?[ก-ฮ]{1,3}$/;
    // Plate "number" box: 1-4 digits.  e.g. 1234
    const PLATE_NUMBER_PATTERN = /^[0-9]{1,4}$/;

    const MAX_FILE_SIZE = 10 * 1024 * 1024;
    const MAX_AREA_PHOTOS = 10;
    const ALLOWED_MIME = ["image/jpeg", "image/png", "image/heic", "image/heif"];
    const ALLOWED_EXTENSIONS = ["jpg", "jpeg", "png", "heic", "heif"];

    const PASSWORD_MIN_LENGTH = 8;
    const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    const POLL_INTERVAL_MS = 20000;
    // Mock only: seconds after submit at which the fake status changes.
    const MOCK_PROCESSING_AFTER_MS = 20000;
    const MOCK_AWAITING_AFTER_MS = 50000;
    const MOCK_FINAL_AFTER_MS = 90000;

    // ---- Reference data ---------------------------------------------------
    const BRANDS = {
        "Toyota": ["Yaris", "Vios", "Corolla Altis", "Camry", "Fortuner", "Hilux Revo"],
        "Honda": ["City", "Civic", "Accord", "Jazz", "HR-V", "CR-V"],
        "Isuzu": ["D-Max", "MU-X"],
        "Mazda": ["Mazda2", "Mazda3", "CX-3", "CX-5", "BT-50"],
        "Nissan": ["Almera", "Kicks", "Navara", "Terra"],
        "Mitsubishi": ["Attrage", "Mirage", "Xpander", "Pajero Sport", "Triton"],
        "Ford": ["Ranger", "Everest"],
        "MG": ["MG3", "MG5", "ZS", "HS"],
        "Suzuki": ["Swift", "Ciaz", "Ertiga"],
        "อื่น ๆ": ["อื่น ๆ"],
    };

    const PROVINCES = [
        "กรุงเทพมหานคร", "กระบี่", "กาญจนบุรี", "กาฬสินธุ์", "กำแพงเพชร", "ขอนแก่น", "จันทบุรี",
        "ฉะเชิงเทรา", "ชลบุรี", "ชัยนาท", "ชัยภูมิ", "ชุมพร", "เชียงราย", "เชียงใหม่", "ตรัง", "ตราด",
        "ตาก", "นครนายก", "นครปฐม", "นครพนม", "นครราชสีมา", "นครศรีธรรมราช", "นครสวรรค์", "นนทบุรี",
        "นราธิวาส", "น่าน", "บึงกาฬ", "บุรีรัมย์", "ปทุมธานี", "ประจวบคีรีขันธ์", "ปราจีนบุรี", "ปัตตานี",
        "พระนครศรีอยุธยา", "พะเยา", "พังงา", "พัทลุง", "พิจิตร", "พิษณุโลก", "เพชรบุรี", "เพชรบูรณ์",
        "แพร่", "ภูเก็ต", "มหาสารคาม", "มุกดาหาร", "แม่ฮ่องสอน", "ยโสธร", "ยะลา", "ร้อยเอ็ด", "ระนอง",
        "ระยอง", "ราชบุรี", "ลพบุรี", "ลำปาง", "ลำพูน", "เลย", "ศรีสะเกษ", "สกลนคร", "สงขลา", "สตูล",
        "สมุทรปราการ", "สมุทรสงคราม", "สมุทรสาคร", "สระแก้ว", "สระบุรี", "สิงห์บุรี", "สุโขทัย",
        "สุพรรณบุรี", "สุราษฎร์ธานี", "สุรินทร์", "หนองคาย", "หนองบัวลำภู", "อ่างทอง", "อำนาจเจริญ",
        "อุดรธานี", "อุตรดิตถ์", "อุทัยธานี", "อุบลราชธานี",
    ];

    const PHOTO_TYPES = [
        { type: "FRONT", label: "ด้านหน้า", hint: "ถ่ายให้เห็นรถทั้งคันจากด้านหน้า", required: true, multiple: false },
        { type: "BACK", label: "ด้านหลัง", hint: "ถ่ายให้เห็นรถทั้งคันจากด้านหลัง", required: true, multiple: false },
        { type: "LEFT", label: "ด้านซ้าย", hint: "ถ่ายให้เห็นรถทั้งคันจากด้านซ้าย", required: true, multiple: false },
        { type: "RIGHT", label: "ด้านขวา", hint: "ถ่ายให้เห็นรถทั้งคันจากด้านขวา", required: true, multiple: false },
        { type: "AREA", label: "บริเวณที่ต้องการให้ตรวจ", hint: "เพิ่มได้หลายรูป และใส่หมายเหตุต่อรูปได้", required: false, multiple: true },
    ];

    const STATUS_INFO = {
        PENDING_REVIEW: { label: "รอการตรวจสอบ", tone: "gray" },
        PROCESSING: { label: "กำลังประมวลผล", tone: "blue" },
        AWAITING_STAFF: { label: "รอเจ้าหน้าที่ตรวจสอบ", tone: "orange" },
        NEED_MORE_INFO: { label: "รอข้อมูลเพิ่มเติม", tone: "yellow" },
        COMPLETED: { label: "ตรวจสอบเสร็จสิ้น", tone: "green" },
    };

    // ---- Helpers ----------------------------------------------------------
    function clean(value) {
        return String(value == null ? "" : value).trim();
    }

    function cleanPlateLetters(value) {
        return clean(value).replace(/\s+/g, "");
    }

    function formatPlate(letters, number) {
        return cleanPlateLetters(letters) + " " + clean(number);
    }

    // ---- Vehicle form (1.1.1) --------------------------------------------
    function modelsFor(brand) {
        return Object.prototype.hasOwnProperty.call(BRANDS, brand) ? BRANDS[brand].slice() : [];
    }

    function validateVehicle(values) {
        const v = values || {};
        const errors = {};
        const brand = clean(v.brand);
        const model = clean(v.model);
        const color = clean(v.color);
        const letters = cleanPlateLetters(v.plateLetters);
        const number = clean(v.plateNumber);
        const province = clean(v.province);

        if (!brand) errors.brand = "กรุณาเลือกยี่ห้อ";
        else if (!Object.prototype.hasOwnProperty.call(BRANDS, brand)) errors.brand = "ยี่ห้อที่เลือกไม่ถูกต้อง";

        if (!model) errors.model = "กรุณาเลือกรุ่น";
        else if (!errors.brand && modelsFor(brand).indexOf(model) === -1) errors.model = "รุ่นที่เลือกไม่ตรงกับยี่ห้อ";

        if (!color) errors.color = "กรุณากรอกสีรถ";
        else if (color.length > 30) errors.color = "สีรถยาวเกินไป (ไม่เกิน 30 ตัวอักษร)";

        if (!letters) errors.plateLetters = "กรุณากรอกอักษรทะเบียน";
        else if (!PLATE_LETTERS_PATTERN.test(letters)) {
            errors.plateLetters = "อักษรทะเบียนไม่ถูกต้อง ใช้ตัวเลขนำหน้าได้ 0-1 ตัว ตามด้วยพยัญชนะไทย 1-3 ตัว เช่น กก หรือ 1กก";
        }

        if (!number) errors.plateNumber = "กรุณากรอกเลขทะเบียน";
        else if (!PLATE_NUMBER_PATTERN.test(number)) errors.plateNumber = "เลขทะเบียนต้องเป็นตัวเลข 1-4 หลัก";

        if (!province) errors.province = "กรุณาเลือกจังหวัด";
        else if (PROVINCES.indexOf(province) === -1) errors.province = "จังหวัดที่เลือกไม่ถูกต้อง";

        return errors;
    }

    // ---- Photos (1.1.2) ---------------------------------------------------
    function fileExtension(name) {
        const match = /\.([A-Za-z0-9]+)$/.exec(clean(name));
        return match ? match[1].toLowerCase() : "";
    }

    function validateFile(file) {
        if (!file) return { ok: false, message: "ไม่พบไฟล์" };
        const name = clean(file.name) || "ไฟล์";
        const type = clean(file.type).toLowerCase();
        const extensionOk = ALLOWED_EXTENSIONS.indexOf(fileExtension(file.name)) !== -1;
        // Some browsers report an empty type for HEIC, so fall back to the extension.
        const typeOk = ALLOWED_MIME.indexOf(type) !== -1
            || ((type === "" || type === "application/octet-stream") && extensionOk);
        if (!typeOk) {
            return { ok: false, message: name + ": รองรับเฉพาะไฟล์ JPG, PNG หรือ HEIC เท่านั้น" };
        }
        const size = Number(file.size);
        if (!Number.isFinite(size) || size <= 0) {
            return { ok: false, message: name + ": ไฟล์ว่างเปล่าหรืออ่านไม่ได้" };
        }
        if (size > MAX_FILE_SIZE) {
            return { ok: false, message: name + ": ไฟล์ใหญ่เกิน 10 MB" };
        }
        return { ok: true, message: "" };
    }

    function requiredTypes() {
        return PHOTO_TYPES.filter((item) => item.required).map((item) => item.type);
    }

    // photos: any list of objects with a `type` (already sent + waiting to send).
    function missingAngles(photos) {
        const have = new Set((photos || []).map((photo) => photo && photo.type));
        return PHOTO_TYPES.filter((item) => item.required && !have.has(item.type));
    }

    function canSubmit(photos) {
        return missingAngles(photos).length === 0;
    }

    // ---- Status (1.1.3) ---------------------------------------------------
    function statusInfo(code) {
        const known = Object.prototype.hasOwnProperty.call(STATUS_INFO, code) ? STATUS_INFO[code] : null;
        const info = known || { label: "ไม่ทราบสถานะ", tone: "gray" };
        return { code: clean(code), label: info.label, tone: info.tone, className: "badge badge--" + info.tone };
    }

    // Mock only: status and timeline for one submit round, derived from elapsed time.
    function mockStatusAt(elapsedMs, wantsMoreInfo) {
        if (elapsedMs < MOCK_PROCESSING_AFTER_MS) return "PENDING_REVIEW";
        if (elapsedMs < MOCK_AWAITING_AFTER_MS) return "PROCESSING";
        if (elapsedMs < MOCK_FINAL_AFTER_MS) return "AWAITING_STAFF";
        return wantsMoreInfo ? "NEED_MORE_INFO" : "COMPLETED";
    }

    function mockRoundEvents(startMs, nowMs, wantsMoreInfo) {
        const steps = [
            ["PENDING_REVIEW", 0],
            ["PROCESSING", MOCK_PROCESSING_AFTER_MS],
            ["AWAITING_STAFF", MOCK_AWAITING_AFTER_MS],
            [wantsMoreInfo ? "NEED_MORE_INFO" : "COMPLETED", MOCK_FINAL_AFTER_MS],
        ];
        const events = [];
        steps.forEach((step) => {
            if (nowMs - startMs >= step[1]) events.push({ status: step[0], at: startMs + step[1], message: "" });
        });
        return events;
    }

    // ---- Auth forms -------------------------------------------------------
    function validateLogin(values) {
        const v = values || {};
        const errors = {};
        if (!clean(v.email)) errors.email = "กรุณากรอกอีเมล";
        else if (!EMAIL_PATTERN.test(clean(v.email))) errors.email = "รูปแบบอีเมลไม่ถูกต้อง";
        if (!String(v.password || "")) errors.password = "กรุณากรอกรหัสผ่าน";
        return errors;
    }

    function validateRegister(values) {
        const v = values || {};
        const errors = validateLogin(v);
        if (!clean(v.name)) errors.name = "กรุณากรอกชื่อ-นามสกุล";
        else if (clean(v.name).length > 80) errors.name = "ชื่อยาวเกินไป (ไม่เกิน 80 ตัวอักษร)";
        if (!errors.password && String(v.password).length < PASSWORD_MIN_LENGTH) {
            errors.password = "รหัสผ่านต้องมีอย่างน้อย " + PASSWORD_MIN_LENGTH + " ตัวอักษร";
        }
        if (!String(v.confirmPassword || "")) errors.confirmPassword = "กรุณายืนยันรหัสผ่าน";
        else if (v.confirmPassword !== v.password) errors.confirmPassword = "รหัสผ่านทั้งสองช่องไม่ตรงกัน";
        return errors;
    }

    // ---- API errors -------------------------------------------------------
    function getErrorMessage(data, fallback) {
        if (!data || data.detail == null) return fallback;
        if (typeof data.detail === "string") return data.detail;
        if (Array.isArray(data.detail)) {
            return data.detail.map((item) => {
                if (typeof item === "string") return item;
                if (item && typeof item.msg === "string") return item.msg;
                return JSON.stringify(item);
            }).join("; ");
        }
        return JSON.stringify(data.detail);
    }

    function formatDateTime(value) {
        const date = new Date(value);
        if (!value || Number.isNaN(date.getTime())) return "-";
        return date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" });
    }

    window.CustomerLogic = {
        PLATE_LETTERS_PATTERN, PLATE_NUMBER_PATTERN, MAX_FILE_SIZE, MAX_AREA_PHOTOS, ALLOWED_MIME,
        POLL_INTERVAL_MS, BRANDS, PROVINCES, PHOTO_TYPES, STATUS_INFO,
        cleanPlateLetters, formatPlate, modelsFor, validateVehicle, validateFile, requiredTypes,
        missingAngles, canSubmit, statusInfo, mockStatusAt, mockRoundEvents,
        validateLogin, validateRegister, getErrorMessage, formatDateTime,
    };
})();
