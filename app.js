/*
 * Customer app: hash routing and the logic of every page.
 * Text from users or the API is always written with textContent / createElement,
 * never innerHTML.
 */
(function () {
    "use strict";

    const L = window.CustomerLogic;
    const auth = window.customerAuth;
    const api = window.customerApi;

    const VIEWS = ["viewLogin", "viewRegister", "viewNew", "viewPhotos", "viewStatus", "viewDetail"];
    const STEPS = ["ข้อมูลรถ", "อัปโหลดรูป", "ยืนยันและส่ง"];
    const PICKER_ACCEPT = "image/jpeg,image/png,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif";

    const state = {
        routeToken: 0,
        pendingHash: "",
        draft: null, // { key, inspectionId } of the vehicle already saved as a draft
        photos: null, // { id, existing: [], pending: [], errors: {}, busy: false }
        pollTimer: null,
        pollFn: null,
        pendingKey: 0,
    };

    const $ = (id) => document.getElementById(id);

    // ---- small DOM helpers -------------------------------------------------
    function el(tag, options, children) {
        const node = document.createElement(tag);
        const opts = options || {};
        if (opts.className) node.className = opts.className;
        if (opts.text != null) node.textContent = opts.text;
        if (opts.attrs) Object.keys(opts.attrs).forEach((name) => node.setAttribute(name, opts.attrs[name]));
        if (opts.on) Object.keys(opts.on).forEach((name) => node.addEventListener(name, opts.on[name]));
        (children || []).forEach((child) => { if (child) node.appendChild(child); });
        return node;
    }

    function clearNode(node) {
        while (node.firstChild) node.removeChild(node.firstChild);
    }

    function setText(id, text) {
        $(id).textContent = text || "";
    }

    function badge(code) {
        const info = L.statusInfo(code);
        return el("span", { className: info.className, text: info.label });
    }

    // Show errors under fields. map: { key: inputId }. Focus the first invalid field.
    function showFieldErrors(map, errors) {
        let first = null;
        Object.keys(map).forEach((key) => {
            const input = $(map[key]);
            const message = errors[key] || "";
            setText("err-" + map[key], message);
            if (message) {
                input.setAttribute("aria-invalid", "true");
                if (!first) first = input;
            } else {
                input.removeAttribute("aria-invalid");
            }
        });
        if (first) first.focus();
        return Boolean(first);
    }

    function setBusy(button, busy, busyText, idleText) {
        button.disabled = busy;
        button.textContent = busy ? busyText : idleText;
    }

    // ---- account area / notice --------------------------------------------
    function renderAccount() {
        const box = $("account");
        clearNode(box);
        if (auth.isSignedIn()) {
            const user = auth.getUser();
            box.appendChild(el("span", { text: (user && user.name) || "ลูกค้า" }));
            box.appendChild(el("button", {
                className: "secondary",
                text: "ออกจากระบบ",
                attrs: { type: "button" },
                on: { click: () => { auth.signOut(); renderAccount(); window.location.hash = "#/login"; } },
            }));
        } else if (api.isMock) {
            box.appendChild(el("a", { text: "เข้าสู่ระบบ", attrs: { href: "#/login" } }));
            box.appendChild(el("a", { text: "สมัครสมาชิก", attrs: { href: "#/register" } }));
        }
    }

    function renderNotice() {
        const notice = $("notice");
        notice.hidden = !api.isMock;
        notice.textContent = api.isMock
            ? "โหมดทดลอง: ข้อมูลเก็บในเบราว์เซอร์นี้เท่านั้น และสถานะเปลี่ยนตามเวลาจำลอง"
            : "";
    }

    // ---- stepper ----------------------------------------------------------
    function renderStepper(current) {
        const list = $("stepper");
        list.hidden = !current;
        clearNode(list);
        if (!current) return;
        STEPS.forEach((label, index) => {
            const number = index + 1;
            const item = el("li", {
                className: number < current ? "is-done" : "",
            }, [
                el("span", { className: "step-dot", text: number < current ? "✓" : String(number), attrs: { "aria-hidden": "true" } }),
                el("span", { text: label }),
            ]);
            if (number === current) item.setAttribute("aria-current", "step");
            list.appendChild(item);
        });
    }

    // ---- polling (every 20 s, paused while the tab is hidden) --------------
    function stopPolling() {
        if (state.pollTimer) clearInterval(state.pollTimer);
        state.pollTimer = null;
        state.pollFn = null;
    }

    function startPolling(fn) {
        stopPolling();
        state.pollFn = fn;
        if (!document.hidden) state.pollTimer = setInterval(fn, L.POLL_INTERVAL_MS);
    }

    document.addEventListener("visibilitychange", () => {
        if (!state.pollFn) return;
        if (document.hidden) {
            if (state.pollTimer) clearInterval(state.pollTimer);
            state.pollTimer = null;
        } else {
            state.pollFn();
            state.pollTimer = setInterval(state.pollFn, L.POLL_INTERVAL_MS);
        }
    });

    // ---- routing ----------------------------------------------------------
    function parseRoute(hash) {
        let parts;
        try {
            parts = String(hash || "").replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
        } catch (error) {
            return null;
        }
        if (parts.length === 0) return { name: "new" };
        if (parts.length === 1 && ["new", "status", "login", "register"].indexOf(parts[0]) !== -1) return { name: parts[0] };
        if (parts.length === 2 && parts[0] === "photos") return { name: "photos", id: parts[1] };
        if (parts.length === 2 && parts[0] === "status") return { name: "detail", id: parts[1] };
        return null;
    }

    function showView(id) {
        VIEWS.forEach((viewId) => { $(viewId).hidden = viewId !== id; });
    }

    function markNav(name) {
        document.querySelectorAll("[data-nav]").forEach((link) => {
            const active = link.getAttribute("data-nav") === name;
            if (active) link.setAttribute("aria-current", "page");
            else link.removeAttribute("aria-current");
        });
    }

    function focusHeading(id) {
        const heading = $(id);
        if (heading) heading.focus();
    }

    function releasePhotos() {
        if (!state.photos) return;
        state.photos.pending.forEach((item) => { if (item.url) URL.revokeObjectURL(item.url); });
        state.photos = null;
    }

    function route() {
        const hash = window.location.hash;
        const current = parseRoute(hash);
        if (!current) {
            window.location.hash = "#/new";
            return;
        }
        const isAuthPage = current.name === "login" || current.name === "register";
        if (!api.isMock && !auth.isSignedIn() && !isAuthPage) {
            state.pendingHash = hash;
            window.location.hash = "#/login";
            return;
        }
        state.routeToken += 1;
        stopPolling();
        if (current.name !== "photos") releasePhotos();
        renderAccount();
        renderNotice();
        renderStepper(0);
        markNav(current.name === "detail" ? "status" : current.name === "photos" ? "new" : current.name);

        if (current.name === "login") { showView("viewLogin"); focusHeading("loginTitle"); }
        else if (current.name === "register") { showView("viewRegister"); focusHeading("registerTitle"); }
        else if (current.name === "new") { showView("viewNew"); renderStepper(1); focusHeading("newTitle"); }
        else if (current.name === "photos") { showView("viewPhotos"); openPhotos(current.id); }
        else if (current.name === "status") { showView("viewStatus"); openStatusList(); }
        else { showView("viewDetail"); openDetail(current.id); }
    }

    // ---- login / register -------------------------------------------------
    const LOGIN_FIELDS = { email: "loginEmail", password: "loginPassword" };
    const REGISTER_FIELDS = { name: "registerName", email: "registerEmail", password: "registerPassword", confirmPassword: "registerConfirm" };

    function afterSignIn() {
        const target = state.pendingHash && state.pendingHash !== "#/login" ? state.pendingHash : "#/new";
        state.pendingHash = "";
        window.location.hash = target;
        if (window.location.hash === target) route();
    }

    $("loginForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        setText("loginError", "");
        const values = { email: $("loginEmail").value, password: $("loginPassword").value };
        if (showFieldErrors(LOGIN_FIELDS, L.validateLogin(values))) return;
        const button = $("loginSubmit");
        setBusy(button, true, "กำลังเข้าสู่ระบบ...", "เข้าสู่ระบบ");
        const result = await auth.signIn(values.email, values.password);
        setBusy(button, false, "", "เข้าสู่ระบบ");
        if (!result.ok) { setText("loginError", result.message); return; }
        $("loginForm").reset();
        setText("loginNotice", "");
        afterSignIn();
    });

    $("registerForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        setText("registerError", "");
        const values = {
            name: $("registerName").value,
            email: $("registerEmail").value,
            password: $("registerPassword").value,
            confirmPassword: $("registerConfirm").value,
        };
        if (showFieldErrors(REGISTER_FIELDS, L.validateRegister(values))) return;
        const button = $("registerSubmit");
        setBusy(button, true, "กำลังสมัคร...", "สมัครสมาชิก");
        const result = await auth.register(values.name, values.email, values.password);
        setBusy(button, false, "", "สมัครสมาชิก");
        if (!result.ok) { setText("registerError", result.message); return; }
        $("registerForm").reset();
        afterSignIn();
    });

    auth.onSignedOut((message) => {
        renderAccount();
        setText("loginNotice", message);
        state.pendingHash = window.location.hash.indexOf("#/login") === 0 ? "" : window.location.hash;
        if (window.location.hash === "#/login") route();
        else window.location.hash = "#/login";
    });

    // ---- 1.1.1 vehicle form -----------------------------------------------
    const VEHICLE_FIELDS = {
        brand: "brand", model: "model", color: "color",
        plateLetters: "plateLetters", plateNumber: "plateNumber", province: "province",
    };

    function fillSelect(select, placeholder, options) {
        clearNode(select);
        select.appendChild(el("option", { text: placeholder, attrs: { value: "" } }));
        options.forEach((name) => select.appendChild(el("option", { text: name, attrs: { value: name } })));
    }

    function fillModels() {
        const models = L.modelsFor($("brand").value);
        fillSelect($("model"), $("brand").value ? "เลือกรุ่น" : "เลือกยี่ห้อก่อน", models);
        $("model").disabled = models.length === 0;
    }

    function readVehicle() {
        return {
            brand: $("brand").value,
            model: $("model").value,
            color: $("color").value.trim(),
            plateLetters: L.cleanPlateLetters($("plateLetters").value),
            plateNumber: $("plateNumber").value.trim(),
            province: $("province").value,
        };
    }

    fillSelect($("brand"), "เลือกยี่ห้อ", Object.keys(L.BRANDS));
    fillSelect($("province"), "เลือกจังหวัด", L.PROVINCES);
    fillModels();
    $("brand").addEventListener("change", fillModels);

    $("vehicleForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        setText("vehicleError", "");
        const values = readVehicle();
        if (showFieldErrors(VEHICLE_FIELDS, L.validateVehicle(values))) return;
        const key = JSON.stringify(values);
        if (state.draft && state.draft.key === key) {
            window.location.hash = "#/photos/" + encodeURIComponent(state.draft.inspectionId);
            return;
        }
        const button = $("vehicleSubmit");
        const idle = "บันทึกฉบับร่างและถัดไป";
        setBusy(button, true, "กำลังบันทึก...", idle);
        try {
            const vehicle = await api.createVehicle(values);
            const inspection = await api.createInspection(vehicle.id);
            state.draft = { key, inspectionId: inspection.id };
            window.location.hash = "#/photos/" + encodeURIComponent(inspection.id);
        } catch (error) {
            setText("vehicleError", error.message);
        } finally {
            setBusy(button, false, "", idle);
        }
    });

    // ---- 1.1.2 photo upload -------------------------------------------------
    async function openPhotos(id) {
        const token = state.routeToken;
        releasePhotos();
        state.photos = { id, existing: [], pending: [], errors: {}, busy: false, ready: false };
        setText("submitError", "");
        setText("photosVehicle", "กำลังโหลด...");
        $("photosInfo").hidden = true;
        clearNode($("photoGrid"));
        renderStepper(2);
        updateSubmitState();
        focusHeading("photosTitle");
        try {
            const inspection = await api.getInspection(id);
            if (token !== state.routeToken) return;
            if (inspection.status !== "DRAFT" && inspection.status !== "NEED_MORE_INFO") {
                window.location.hash = "#/status/" + encodeURIComponent(id);
                return;
            }
            state.photos.existing = inspection.photos || [];
            state.photos.ready = true;
            setText("photosVehicle", [inspection.plate, inspection.brand, inspection.model].filter(Boolean).join(" · "));
            if (inspection.status === "NEED_MORE_INFO") {
                $("photosInfo").hidden = false;
                $("photosInfo").textContent = "ส่งข้อมูลเพิ่มสำหรับงานเดิม"
                    + (inspection.staffMessage ? ": " + inspection.staffMessage : "");
            }
            renderPhotos();
        } catch (error) {
            if (token !== state.routeToken) return;
            setText("photosVehicle", "");
            setText("submitError", error.message);
        }
    }

    function allPhotos() {
        return state.photos ? state.photos.existing.concat(state.photos.pending) : [];
    }

    function updateSubmitState() {
        const button = $("submitInspection");
        const photos = state.photos;
        const ok = Boolean(photos && photos.ready && !photos.busy && L.canSubmit(allPhotos()));
        button.disabled = !ok;
        const missing = photos && photos.ready ? L.missingAngles(allPhotos()) : [];
        $("confirmSummary").textContent = !photos || !photos.ready
            ? ""
            : missing.length
                ? "ยังขาดรูป: " + missing.map((item) => item.label).join(", ")
                : "รูปครบ 4 มุมหลักแล้ว กด \"ส่งตรวจ\" เพื่อส่งงาน";
        renderStepper(photos && photos.ready && missing.length === 0 ? 3 : 2);
    }

    function addFiles(def, fileList) {
        const photos = state.photos;
        const problems = [];
        const valid = [];
        Array.from(fileList).forEach((file) => {
            const result = L.validateFile(file);
            if (result.ok) valid.push(file);
            else problems.push(result.message);
        });
        if (def.multiple) {
            const used = photos.existing.concat(photos.pending).filter((item) => item.type === def.type).length;
            const room = Math.max(0, L.MAX_AREA_PHOTOS - used);
            if (valid.length > room) {
                problems.push("เพิ่มรูปบริเวณที่ตรวจได้สูงสุด " + L.MAX_AREA_PHOTOS + " รูป");
                valid.length = room;
            }
        } else if (valid.length > 1) {
            valid.length = 1;
        }
        if (!def.multiple && valid.length) removePending(def.type, null);
        valid.forEach((file) => {
            let url = "";
            try { url = URL.createObjectURL(file); } catch (error) { url = ""; }
            state.pendingKey += 1;
            photos.pending.push({ key: state.pendingKey, type: def.type, note: "", file, url });
        });
        photos.errors[def.type] = problems;
        renderPhotos(def.type);
    }

    function removePending(type, key) {
        const photos = state.photos;
        photos.pending = photos.pending.filter((item) => {
            const hit = item.type === type && (key === null || item.key === key);
            if (hit && item.url) URL.revokeObjectURL(item.url);
            return !hit;
        });
    }

    function pickerInput(def, camera) {
        const attrs = { type: "file", tabindex: "-1", "aria-hidden": "true", accept: camera ? "image/*" : PICKER_ACCEPT };
        if (camera) attrs.capture = "environment";
        if (def.multiple && !camera) attrs.multiple = "multiple";
        const input = el("input", { attrs, className: "visually-hidden" });
        input.hidden = true;
        input.addEventListener("change", () => {
            if (input.files && input.files.length) addFiles(def, input.files);
        });
        return input;
    }

    function previewNode(item) {
        const box = el("div", { className: "preview" });
        if (item.url) {
            const img = el("img", { attrs: { alt: "ตัวอย่างรูป " + item.file.name, src: item.url } });
            img.addEventListener("error", () => {
                box.removeChild(img);
                box.textContent = "ไม่สามารถแสดงตัวอย่างไฟล์นี้ได้ (ยังส่งได้ตามปกติ)";
            });
            box.appendChild(img);
        } else {
            box.textContent = "ไม่มีตัวอย่าง";
        }
        return box;
    }

    function pendingItem(def, item) {
        const children = [
            previewNode(item),
            el("p", { className: "meta", text: item.file.name + " · " + (item.file.size / 1048576).toFixed(1) + " MB · รอส่ง" }),
        ];
        if (def.multiple) {
            const noteId = "note-" + item.key;
            const note = el("input", { attrs: { id: noteId, type: "text", maxlength: "200", autocomplete: "off" } });
            note.value = item.note;
            note.addEventListener("input", () => { item.note = note.value; });
            children.push(el("div", { className: "field note" }, [
                el("label", { text: "หมายเหตุของรูปนี้ (ไม่บังคับ)", attrs: { for: noteId } }),
                note,
            ]));
        }
        children.push(el("div", { className: "item-actions" }, [
            el("button", {
                className: "secondary danger",
                text: "ลบรูป",
                attrs: { type: "button", "aria-label": "ลบรูป " + item.file.name },
                on: { click: () => { removePending(def.type, item.key); state.photos.errors[def.type] = []; renderPhotos(def.type); } },
            }),
        ]));
        return el("div", { className: "photo-item" }, children);
    }

    function sentItem(item) {
        return el("div", { className: "photo-item is-sent" }, [
            el("p", { className: "meta", text: (item.fileName || "รูปที่ส่งแล้ว") + " · ส่งแล้ว" }),
            item.note ? el("p", { className: "meta", text: "หมายเหตุ: " + item.note }) : null,
        ]);
    }

    function buildCard(def) {
        const photos = state.photos;
        const pending = photos.pending.filter((item) => item.type === def.type);
        const sent = photos.existing.filter((item) => item.type === def.type);
        const hasPhoto = pending.length + sent.length > 0;
        const camera = pickerInput(def, true);
        const gallery = pickerInput(def, false);
        const titleId = "card-title-" + def.type;
        const card = el("article", {
            className: "photo-card" + (def.multiple ? " wide" : "") + (def.required && !hasPhoto ? " is-missing" : ""),
            attrs: { "aria-labelledby": titleId, "data-type": def.type },
        });
        const title = el("h3", { attrs: { id: titleId, tabindex: "-1" } }, [
            el("span", { text: def.label + " (" + def.type + ") " }),
            def.required ? el("span", { className: "required", text: "จำเป็น" }) : null,
        ]);
        card.appendChild(title);
        card.appendChild(el("p", { className: "hint", text: def.hint }));
        sent.forEach((item) => card.appendChild(sentItem(item)));
        pending.forEach((item) => card.appendChild(pendingItem(def, item)));
        const problems = photos.errors[def.type] || [];
        if (problems.length) {
            card.appendChild(el("div", { className: "form-error", attrs: { role: "alert" } },
                problems.map((message) => el("p", { text: message }))));
        }
        const replacing = !def.multiple && hasPhoto;
        card.appendChild(el("div", { className: "photo-actions" }, [
            el("button", {
                className: "secondary",
                text: replacing ? "ถ่ายรูปใหม่" : "ถ่ายรูป",
                attrs: { type: "button", "aria-label": (replacing ? "ถ่ายรูปใหม่" : "ถ่ายรูป") + def.label },
                on: { click: () => camera.click() },
            }),
            el("button", {
                className: "secondary",
                text: replacing ? "เปลี่ยนรูป" : def.multiple ? "เพิ่มรูป" : "เลือกรูป",
                attrs: { type: "button", "aria-label": (replacing ? "เปลี่ยนรูป" : def.multiple ? "เพิ่มรูป" : "เลือกรูป") + def.label },
                on: { click: () => gallery.click() },
            }),
            camera,
            gallery,
        ]));
        return card;
    }

    function renderPhotos(focusType) {
        const grid = $("photoGrid");
        clearNode(grid);
        if (!state.photos || !state.photos.ready) return;
        L.PHOTO_TYPES.forEach((def) => grid.appendChild(buildCard(def)));
        updateSubmitState();
        if (focusType) {
            const title = grid.querySelector('[data-type="' + focusType + '"] h3');
            if (title) title.focus();
        }
    }

    $("submitInspection").addEventListener("click", async () => {
        const photos = state.photos;
        if (!photos || !L.canSubmit(allPhotos())) return;
        const token = state.routeToken;
        const button = $("submitInspection");
        setText("submitError", "");
        photos.busy = true;
        setBusy(button, true, "กำลังส่ง...", "ส่งตรวจ");
        try {
            for (const item of photos.pending.slice()) {
                const saved = await api.uploadPhoto(photos.id, { type: item.type, note: item.note, file: item.file });
                const def = L.PHOTO_TYPES.find((entry) => entry.type === item.type);
                if (!def.multiple) photos.existing = photos.existing.filter((entry) => entry.type !== item.type);
                photos.existing.push({ id: saved && saved.id, type: item.type, note: item.note, fileName: item.file.name });
                removePending(item.type, item.key);
            }
            await api.submitInspection(photos.id);
            state.draft = null;
            window.location.hash = "#/status/" + encodeURIComponent(photos.id);
        } catch (error) {
            if (token === state.routeToken) setText("submitError", error.message);
        } finally {
            photos.busy = false;
            if (token === state.routeToken) {
                setBusy(button, false, "", "ส่งตรวจ");
                renderPhotos();
            }
        }
    });

    // ---- 1.1.3 status list ------------------------------------------------------
    async function loadList(token) {
        try {
            const items = await api.listInspections();
            if (token !== state.routeToken) return;
            setText("statusError", "");
            const list = $("jobList");
            clearNode(list);
            items.forEach((item) => {
                list.appendChild(el("li", {}, [
                    el("a", {
                        className: "job-link",
                        attrs: { href: "#/status/" + encodeURIComponent(item.id) },
                    }, [
                        el("span", { className: "job-top" }, [
                            el("span", { className: "job-plate", text: item.plate || "-" }),
                            badge(item.status),
                        ]),
                        el("span", { className: "job-meta", text: [item.brand, item.model].filter(Boolean).join(" ") }),
                        el("span", { className: "job-meta", text: "ส่งเมื่อ " + L.formatDateTime(item.submittedAt) }),
                    ]),
                ]));
            });
            $("jobEmpty").hidden = items.length > 0;
        } catch (error) {
            if (token === state.routeToken) setText("statusError", error.message);
        }
    }

    function openStatusList() {
        const token = state.routeToken;
        focusHeading("statusTitle");
        loadList(token);
        startPolling(() => loadList(token));
    }

    // ---- 1.1.3 detail -----------------------------------------------------------
    function renderDetail(inspection, id) {
        setText("detailVehicle", [inspection.plate, inspection.province, inspection.brand, inspection.model, inspection.color]
            .filter(Boolean).join(" · "));
        setText("detailSubmitted", "ส่งเมื่อ " + L.formatDateTime(inspection.submittedAt));
        const badgeBox = $("detailBadge");
        clearNode(badgeBox);
        badgeBox.appendChild(badge(inspection.status));

        const needInfo = inspection.status === "NEED_MORE_INFO";
        const box = $("staffMessage");
        box.hidden = !(needInfo || inspection.staffMessage);
        box.className = "staff-message" + (needInfo ? "" : " is-plain");
        setText("staffMessageText", inspection.staffMessage || (needInfo ? "เจ้าหน้าที่ต้องการข้อมูลเพิ่มเติม" : ""));
        const more = $("moreInfoButton");
        more.hidden = !needInfo;
        more.setAttribute("href", "#/photos/" + encodeURIComponent(id));

        const timeline = $("timeline");
        clearNode(timeline);
        const events = inspection.timeline && inspection.timeline.length
            ? inspection.timeline
            : [{ status: inspection.status, at: inspection.submittedAt, message: "" }];
        events.forEach((event, index) => {
            const item = el("li", { className: index === events.length - 1 ? "is-current" : "" }, [
                el("div", { className: "when", text: L.formatDateTime(event.at) }),
                el("div", { className: "what", text: L.statusInfo(event.status).label }),
                event.message ? el("p", { className: "says", text: event.message }) : null,
            ]);
            if (index === events.length - 1) item.setAttribute("aria-current", "true");
            timeline.appendChild(item);
        });
    }

    async function loadDetail(id, token) {
        try {
            const inspection = await api.getInspection(id);
            if (token !== state.routeToken) return;
            setText("detailError", "");
            renderDetail(inspection, id);
        } catch (error) {
            if (token === state.routeToken) setText("detailError", error.message);
        }
    }

    function openDetail(id) {
        const token = state.routeToken;
        focusHeading("detailTitle");
        loadDetail(id, token);
        startPolling(() => loadDetail(id, token));
    }

    // ---- start ------------------------------------------------------------------
    window.addEventListener("hashchange", route);
    route();
})();
