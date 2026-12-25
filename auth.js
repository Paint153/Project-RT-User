/*
 * Customer sign-in for the customer web app.
 *
 * Unlike the staff app this file does NOT wrap window.fetch. Code that talks
 * to the API calls apiFetch(), which adds the customer token only to requests
 * for API_BASE_URL. The token lives in sessionStorage under customer.auth.*
 * (never fieldnote.auth.*, which belongs to staff).
 */
(function () {
    "use strict";

    const TOKEN_KEY = "customer.auth.token";
    const USER_KEY = "customer.auth.user";
    const config = window.APP_CONFIG || {};
    const apiBase = String(config.API_BASE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
    const mock = Boolean(config.CUSTOMER_MOCK);
    const signedOutListeners = [];

    let apiOrigin = "";
    try {
        apiOrigin = new URL(apiBase).origin;
    } catch (error) {
        apiOrigin = "";
    }

    // Always read window.fetch at call time (tests replace it); never overwrite it.
    function nativeFetch(input, init) {
        return window.fetch(input, init);
    }

    // ---- session storage ---------------------------------------------------
    function readStorage(key) {
        try {
            return window.sessionStorage.getItem(key);
        } catch (error) {
            return null;
        }
    }

    function writeStorage(key, value) {
        try {
            if (value === null) window.sessionStorage.removeItem(key);
            else window.sessionStorage.setItem(key, value);
        } catch (error) {
            /* storage unavailable: the user will be asked to sign in again */
        }
    }

    function getToken() {
        return readStorage(TOKEN_KEY);
    }

    function getUser() {
        try {
            return JSON.parse(readStorage(USER_KEY) || "null");
        } catch (error) {
            return null;
        }
    }

    function isSignedIn() {
        return Boolean(getToken());
    }

    function clearSession() {
        writeStorage(TOKEN_KEY, null);
        writeStorage(USER_KEY, null);
    }

    function saveSession(token, user) {
        writeStorage(TOKEN_KEY, token);
        writeStorage(USER_KEY, JSON.stringify(user));
    }

    function onSignedOut(listener) {
        signedOutListeners.push(listener);
    }

    function notifySignedOut(message) {
        signedOutListeners.forEach((listener) => {
            try {
                listener(message);
            } catch (error) {
                /* a broken listener must not block the others */
            }
        });
    }

    // ---- requests to the API -----------------------------------------------
    function resolveUrl(input) {
        try {
            return new URL(String(input), apiBase + "/");
        } catch (error) {
            return null;
        }
    }

    function isCredentialPath(pathname) {
        return pathname === "/api/customer/auth/login" || pathname === "/api/customer/auth/register";
    }

    async function apiFetch(input, init) {
        const url = resolveUrl(input);
        if (!url || !apiOrigin || url.origin !== apiOrigin) {
            // Not our API: send it as-is, with no token.
            return nativeFetch(input, init);
        }
        const options = Object.assign({}, init);
        const token = getToken();
        const headers = new Headers(options.headers);
        if (token && !headers.has("Authorization")) headers.set("Authorization", "Bearer " + token);
        options.headers = headers;
        const response = await nativeFetch(url.href, options);
        if (response.status === 401 && !isCredentialPath(url.pathname)) {
            clearSession();
            notifySignedOut(token
                ? "เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง"
                : "กรุณาเข้าสู่ระบบเพื่อดำเนินการต่อ");
        }
        return response;
    }

    // ---- sign in / register / out ------------------------------------------
    async function credentialRequest(path, payload, failureMessages) {
        if (mock) {
            const name = payload.name || String(payload.email || "").split("@")[0] || "ผู้ใช้ทดลอง";
            const user = { id: "mock-user", name, email: payload.email, role: "customer" };
            saveSession("mock-token", user);
            return { ok: true, user };
        }
        let response;
        try {
            response = await nativeFetch(apiBase + path, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
        } catch (error) {
            return { ok: false, message: "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบว่า API เปิดอยู่" };
        }
        let body = null;
        try {
            body = await response.json();
        } catch (error) {
            body = null;
        }
        if (response.status === 429) {
            const wait = Number(response.headers.get("Retry-After"));
            return {
                ok: false,
                message: Number.isFinite(wait) && wait > 0
                    ? "ลองมากเกินไป กรุณาลองใหม่ใน " + Math.ceil(wait) + " วินาที"
                    : "ลองมากเกินไป กรุณาลองใหม่ภายหลัง",
            };
        }
        if (failureMessages[response.status]) return { ok: false, message: failureMessages[response.status] };
        if (!response.ok || !body || !body.token || !body.user) {
            const detail = body && typeof body.detail === "string" ? body.detail : "";
            return { ok: false, message: detail || "ดำเนินการไม่สำเร็จ กรุณาลองอีกครั้ง" };
        }
        if (body.user.role !== "customer") {
            return { ok: false, message: "บัญชีนี้ไม่ใช่บัญชีลูกค้า" };
        }
        saveSession(body.token, body.user);
        return { ok: true, user: body.user };
    }

    function signIn(email, password) {
        return credentialRequest(
            "/api/customer/auth/login",
            { email: String(email || "").trim(), password: String(password || "") },
            { 401: "อีเมลหรือรหัสผ่านไม่ถูกต้อง" },
        );
    }

    function register(name, email, password) {
        return credentialRequest(
            "/api/customer/auth/register",
            { name: String(name || "").trim(), email: String(email || "").trim(), password: String(password || "") },
            { 409: "อีเมลนี้ถูกใช้สมัครแล้ว" },
        );
    }

    function signOut() {
        clearSession();
    }

    window.customerAuth = {
        TOKEN_KEY, USER_KEY, apiBase, isMock: mock,
        apiFetch, signIn, register, signOut, getToken, getUser, isSignedIn, onSignedOut,
    };
})();
