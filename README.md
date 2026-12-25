# Project RT User (หน้าเว็บลูกค้า)

หน้าเว็บสำหรับลูกค้าส่งรถเข้าตรวจ เป็นคู่กับเว็บ admin (`Project RT Web`) ใช้ HTML/CSS/JS ธรรมดา ไม่มี framework ไม่มี package.json และไม่อ้างอิงไฟล์ข้ามโฟลเดอร์

## วิธีรัน

```powershell
python server.py        # เปิด http://localhost:5500/
```

แก้ `config.js`:

| ค่า | ความหมาย |
|---|---|
| `API_BASE_URL` | ที่อยู่ backend (ค่าเริ่มต้น `http://127.0.0.1:8000`) |
| `CUSTOMER_MOCK` | `true` = ข้อมูลเก็บใน localStorage และสถานะเปลี่ยนตามเวลาจำลอง ข้ามการล็อกอินได้ / `false` = เรียก backend จริง และต้องล็อกอินก่อน |

โหมด mock: หลังส่งตรวจ สถานะจะเป็น รอการตรวจสอบ, 20 วินาทีต่อมา กำลังประมวลผล, 50 วินาที รอเจ้าหน้าที่ตรวจสอบ, 90 วินาที จบที่ "รอข้อมูลเพิ่มเติม" (เฉพาะงานแรกสุด เพื่อลองปุ่ม "ส่งข้อมูลเพิ่ม") งานอื่นและงานที่ส่งซ้ำจบที่ "ตรวจสอบเสร็จสิ้น" ปรับเวลาได้ที่ค่าคงที่ `MOCK_*` ใน `logic.js` ล้างข้อมูลทดลองโดยลบ key `customer.mock.db` ใน localStorage

## ทดสอบ

```powershell
node --test tests/
```

ต้องใช้ Node.js (ใช้ `node:test` ไม่ต้องติดตั้งแพ็กเกจ)

## โครงสร้าง

| ไฟล์ | หน้าที่ |
|---|---|
| `index.html` | shell ของหน้า และ `<section class="view">` ทุกหน้า |
| `config.js` | ค่าตั้งต้น |
| `styles.css` / `user.css` | สไตล์พื้นฐาน / stepper, timeline, badge, การ์ดรูป |
| `logic.js` | กติกาล้วน ๆ (validate รถ, กฎ 4 มุม, ตรวจไฟล์, แมปสถานะ) ทดสอบได้ |
| `auth.js` | login/สมัคร, `apiFetch()` (ไม่ครอบ `window.fetch`) |
| `api.js` | `customerApi` ชั้นข้อมูล mock/จริง |
| `app.js` | routing และ logic ของแต่ละหน้า |

Route: `#/new`, `#/photos/:id`, `#/status`, `#/status/:id`, `#/login`, `#/register`

**แก้รูปแบบทะเบียน:** ที่ต้นไฟล์ `logic.js` มี `PLATE_LETTERS_PATTERN` (ปัจจุบัน เลขนำหน้า 0-1 ตัว + พยัญชนะไทย 1-3 ตัว เช่น `กก`, `1กก`) และ `PLATE_NUMBER_PATTERN` (เลข 1-4 หลัก) แก้ที่สองบรรทัดนี้แล้วรัน test

Session เก็บใน sessionStorage ด้วย key `customer.auth.token` และ `customer.auth.user` (ไม่ใช้ `fieldnote.auth.*` ของ staff)

## Endpoint ที่ backend ต้องเพิ่ม

ทุก endpoint ใต้ `/api/customer/` ยกเว้น login/register ต้องมี `Authorization: Bearer <token>` และตอบ `401` เมื่อ token หมดอายุ ลูกค้าต้องเห็นและแก้ไขได้เฉพาะงานของตัวเอง ต้องเปิด CORS ให้ origin `http://localhost:5500` (รวม header `Authorization`)
ข้อความ error ส่งเป็น `{"detail": "..."}` (string หรือ list แบบ FastAPI) หน้าเว็บจะแสดงข้อความนี้ให้ผู้ใช้โดยตรง จึงควรเป็นภาษาไทย

### การยืนยันตัวตน

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/customer/auth/login` | `{ "email", "password" }` | `{ "token", "user": { "id", "name", "email", "role": "customer" } }` ; `401` รหัสผิด, `429` + `Retry-After` เมื่อลองถี่เกินไป |
| POST | `/api/customer/auth/register` | `{ "name", "email", "password" }` (รหัสผ่าน 8 ตัวขึ้นไป) | แบบเดียวกับ login (สมัครแล้วล็อกอินเลย) ; `409` อีเมลซ้ำ |

หน้าเว็บจะไม่เก็บ token ถ้า `user.role` ไม่ใช่ `"customer"`

### งานตรวจ

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/customer/vehicles` | JSON `{ brand, model, color, plateLetters, plateNumber, province }` | `{ "id", ...ข้อมูลรถ }` |
| POST | `/api/customer/inspections` | JSON `{ "vehicleId" }` | `{ "id", "status": "DRAFT", ... }` สร้างฉบับร่าง |
| POST | `/api/customer/inspections/:id/photos` | multipart: `type` (`FRONT`/`BACK`/`LEFT`/`RIGHT`/`AREA`), `note`, `file` | `{ "id", "type", "note", "fileName" }` |
| POST | `/api/customer/inspections/:id/submit` | - | งานตรวจ (ดูรูปแบบด้านล่าง) ; ควรตอบ `4xx` ถ้ารูปไม่ครบ 4 มุม หรือสถานะไม่ใช่ `DRAFT`/`NEED_MORE_INFO` |
| GET | `/api/customer/inspections` | - | list ของงานที่ส่งแล้ว |
| GET | `/api/customer/inspections/:id` | - | งานตรวจ 1 รายการ |

ข้อกำหนดของ `photos`: รับ jpg/png/heic ไม่เกิน 10 MB ตรวจซ้ำฝั่ง server ประเภท `FRONT`/`BACK`/`LEFT`/`RIGHT` มีได้ 1 รูปต่องาน ส่งใหม่ให้แทนที่รูปเดิม `AREA` มีได้หลายรูป (หน้าเว็บจำกัด 10)

รายการ (`GET /inspections`) แต่ละรายการ:
```json
{ "id": "...", "status": "PENDING_REVIEW", "plate": "1กก 1234", "brand": "Toyota", "model": "Vios", "submittedAt": "2025-01-31T10:00:00Z" }
```
หน้าเว็บกรองรายการที่ `status` เป็น `DRAFT` ออกเอง แต่ควรไม่ส่งมาตั้งแต่ต้น

รายละเอียด (`GET /inspections/:id`) และผลของ `submit`:
```json
{
  "id": "...", "status": "NEED_MORE_INFO",
  "plate": "1กก 1234", "brand": "Toyota", "model": "Vios", "color": "ขาว", "province": "ภูเก็ต",
  "submittedAt": "2025-01-31T10:00:00Z",
  "staffMessage": "ข้อความจากเจ้าหน้าที่",
  "timeline": [ { "status": "PENDING_REVIEW", "at": "2025-01-31T10:00:00Z", "message": "" } ],
  "photos": [ { "id": "...", "type": "FRONT", "note": "", "fileName": "a.jpg" } ]
}
```
- `status`: `DRAFT`, `PENDING_REVIEW`, `PROCESSING`, `AWAITING_STAFF`, `NEED_MORE_INFO`, `COMPLETED`
- เมื่อ `NEED_MORE_INFO` ลูกค้าอัปโหลดรูปเพิ่มที่ `/photos` ของงานเดิม แล้วเรียก `/submit` อีกครั้ง backend ต้องเริ่มรอบตรวจใหม่และเก็บ timeline เดิมไว้
- `staffMessage` คือข้อความล่าสุดจากเจ้าหน้าที่ (ว่างได้)

## ข้อจำกัดที่ทราบ

- ยังไม่มี endpoint แก้ไขข้อมูลรถของฉบับร่าง ถ้าผู้ใช้กลับไปแก้ข้อมูลรถแล้วกดถัดไป หน้าเว็บจะสร้างรถและฉบับร่างใหม่ (ฉบับร่างเก่ายังค้างอยู่ฝั่ง backend)
- ไม่มีหน้ารายการฉบับร่างสำหรับกลับมาทำต่อ
- HEIC บางเบราว์เซอร์แสดงตัวอย่างไม่ได้ แต่ยังส่งได้
