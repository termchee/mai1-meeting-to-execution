# รายงานผลทดสอบ Phase 1

สร้างจากผลรันจริงเมื่อ 2026-12-06T16:30:25.930Z (ไฟล์นี้สร้างด้วยสคริปต์จากผลลัพธ์ของ `npm test` และ `npm run e2e`)

## สรุป

| ชุดทดสอบ | คำสั่ง | ผ่าน | ไม่ผ่าน | ไม่ได้รัน |
|---|---|---|---|---|
| Unit / integration (node:test) | `npm test` | 41 | 0 | 0 |
| Browser E2E (Chromium จริง จอ 1280px และมือถือ 375px) | `npm run e2e` | 79 | 0 | 0 |

**อัปเดต 2026-12-07:** รันซ้ำทั้งสองชุดหลังเพิ่มตัวสกัด LLM (`src/llm.js`) ได้ `npm test` 40/40 และ `npm run e2e` 79/79 โดย E2E รันในโหมดออฟไลน์ (`MAI1_EXTRACTOR=mock`) รายละเอียดรายข้อของ E2E ด้านล่างมาจากการรันวันที่ 2026-12-06 ซึ่งชื่อข้อตรวจเหมือนเดิม ยกเว้นข้อป้ายหน้าแรกที่แก้ข้อความแล้ว

ข้อทดสอบที่เพิ่ม (`tests/llm.test.js`, ใช้ client จำลอง ไม่เรียก API จริง):

- LLM-01 คำขอที่ส่งให้โมเดล: transcript อยู่ในแท็กข้อมูล มี JSON schema ไม่ส่งรายชื่อพนักงาน
- LLM-02 ร่างที่ถูกต้องกลายเป็นข้อเสนอ โดยโค้ดเป็นผู้แปลงชื่อ วัน และขอบเขต ชื่อที่ไม่มีในระบบไม่ถูกตั้งเป็นเจ้าของ
- LLM-03 หลักฐานที่แต่งขึ้นถูกตัดทิ้ง ชื่อ/วัน/รหัสงานที่ไม่มีในข้อความอ้างอิงไม่ถูกใช้ (รวมกรณีคำสั่งแฝง)
- LLM-04 ผลของโมเดลที่ผิดรูปแบบถูกตัด และจำกัดจำนวน/ความยาว
- LLM-05 AI ล่ม ปฏิเสธ ตอบไม่ครบ หรือไม่เป็น JSON: ไม่บันทึกอะไร และไม่แสดงข้อความ error ดิบ
- LLM-06 ผลสกัดของเนื้อหาอื่นถูกปฏิเสธ
- LLM-07 การตั้งค่าเปิด/ปิดและเปลี่ยนโมเดล
- LLM-08 ผ่าน HTTP: นำเข้าด้วย AI, นำเข้าซ้ำไม่เรียกโมเดลอีก, ความล้มเหลวถูกบันทึกในประวัติ, ไม่ระบุตัวสกัด = ออฟไลน์
- LLM-09 ตัวอย่าง C ไม่มีผล mock

**อัปเดต 2026-12-07 (รอบปรับหน้าจอ):** หลังเพิ่มหน้า "ของฉัน" ความเห็นใต้งาน แจ้งเตือนในแอป ค้นหา มุมมองกระดานและปฏิทิน รันซ้ำได้ `npm test` 42/42 และ `npm run e2e` 91/91 (เพิ่มข้อตรวจ UX-01 ถึง UX-07 และข้อตรวจมือถือ 1 ข้อ) ชื่อแท็บเปลี่ยนเป็น "ข้อเสนอจากประชุม" และ "รอฉันตรวจ" แจ้งเตือนเก็บในฐานข้อมูลของแอปเท่านั้น ไม่มีการส่งออกนอกระบบ

**อัปเดต 2026-12-07 (รอบปรับหน้าจอ 2):** เพิ่มการแก้งานโดยผู้มีอำนาจ การเอ่ยถึงคนในความเห็น ปุ่มกรอง "ของฉัน/ทุกคน" และการ์ดกระดานแบบย่อ รันซ้ำได้ `npm test` 43/43 และ `npm run e2e` 97/97 (เพิ่ม UX-08 ถึง UX-10)

**ผลกับ AI จริง:** `npm run eval` กับ `qwen4-max` รัน 5 รอบเมื่อ 2026-12-07 ผ่าน 23/24, 22/24, 38/39, 39/39 และ 39/39 ข้อตรวจ (สามรอบหลังเพิ่มตัวอย่าง D และ E) ดู `docs/EVAL_REPORT.md` (`npm test` ปัจจุบันมี 43 ข้อ ผ่านทั้งหมด)

ข้อจำกัดของผลนี้: ตัวสกัดเป็น mock ที่กำหนดผลล่วงหน้า ผลทดสอบจึงพิสูจน์ workflow, routing, สิทธิ์ และความถูกต้องของข้อมูล **ไม่ได้วัดความแม่นยำของ AI** และทดสอบบน Chromium เท่านั้น (ยังไม่ได้ทดสอบบน Safari/iOS หรือโทรศัพท์จริง)

## Browser E2E แยกตาม Acceptance Test

### AT-01

- ผ่าน: หน้าเว็บเปิดได้ มีป้ายเดโม/ข้อมูลสมมติ/ออฟไลน์ (ตัวสกัด AI ปิด)
- ผ่าน: สถานะระบบ: ไม่มี AI จริง ไม่มี SharePoint
- ผ่าน: seed โหลดแล้ว (งานตั้งต้น 6 งาน)
- ผ่าน: ไม่มี error ใน console ของเบราว์เซอร์ (ยกเว้นการตอบ 4xx ที่ตั้งใจทดสอบ)

### AT-02

- ผ่าน: นำเข้า A ได้ข้อเสนอ 4 รายการ
- ผ่าน: S01 งานใหม่ เมย์ ครบกำหนด 2026-12-09
- ผ่าน: S03 แก้ DTY-12 เฉพาะวันส่ง 10 → 11
- ผ่าน: S05 เป็นไอเดีย, S06 รอถามเพิ่ม
- ผ่าน: หลักฐานอ้างช่วง S01 และ S02
- ผ่าน: ก่อนยืนยัน จำนวนงานยังเป็น 6
- ผ่าน: ผู้ประสาน (U-COORD) กดยืนยัน S01 ไม่ได้
- ผ่าน: คิวของหัวหน้าประชุมมี S01 และ S03
- ผ่าน: หลังยืนยันสองรายการ งานเพิ่ม 1 (รวม 7)
- ผ่าน: reload แล้วข้อมูลยังอยู่ (7 งาน)
- ผ่าน: DTY-12 ID เดิม วันส่ง 2026-12-11 เจ้าของและสถานะเดิม
- ผ่าน: งานใหม่ DTY-13 ของเมย์ ครบกำหนด 2026-12-09
- ผ่าน: DTY-13 ID เดียวกันในมุมคนและมุมโปรเจกต์
- ผ่าน: KPI A1 ยังเป็น 92.4%
- ผ่าน: S05 ไม่สร้างงาน/ไอเดียเองก่อนมีคนยืนยัน

### AT-03

- ผ่าน: นำเข้า B ได้ข้อเสนอ 11 รายการใน Inbox ประชุม
- ผ่าน: ป้ายแหล่งข้อมูล fixture และตัวสกัด mock
- ผ่าน: ผู้รับเรื่องของทุกข้อเสนอตรงตามตาราง routing
- ผ่าน: B12 พักที่ผู้ประสาน (pending_routing) ไม่ถูกส่งให้ผู้บริหาร
- ผ่าน: คิวตรวจของแต่ละบทบาทแสดงเฉพาะรายการในขอบเขต
- ผ่าน: U-CHAIR ยืนยัน B01 → งาน W-ROUTE-13 ของ U-MAY2 ในโปรเจกต์ P-ROUTE ครบกำหนด 2026-12-09
- ผ่าน: U-PM ยืนยัน B03 หลังโหลดใหม่ → W-ROUTE-12 ID เดิม วันส่ง 2026-12-11 เจ้าของเดิม

### AT-04

- ผ่าน: B05 ยังยืนยันไม่ได้จนกว่าจะเลือกผู้รับผิดชอบ
- ผ่าน: การเลือกคนถูกเก็บเป็นข้อมูลที่ผู้ตรวจกำหนดเอง
- ผ่าน: B06 อยู่ในคิวผู้จัดการแผนก และยังยืนยันไม่ได้
- ผ่าน: หลัง assign: B05 → งานโปรเจกต์ของ U-ART2 (10 ธ.ค.), B06 → งานทั่วไปของ U-MECH ไม่มีโปรเจกต์ (14 ธ.ค.)
- ผ่าน: ไม่มีงานที่ไม่มีเจ้าของ

### AT-05

- ผ่าน: งานที่ยังไม่มีวันส่ง: ระบบไม่เติมวันให้เอง ยืนยันไม่ได้ และมีทางเลือก "ไม่มีกำหนดส่ง"
- ผ่าน: ผู้มีอำนาจกรอกวันเอง → บันทึกเป็นข้อมูลที่ผู้ตรวจกำหนด

### AT-06

- ผ่าน: นำเข้า B ซ้ำ: แสดงรายการเดิม ไม่เกิดการประชุม/ข้อเสนอ/งานซ้ำ

### AT-07

- ผ่าน: transcript ฉบับแก้ไข (รหัสแหล่งเดิม เนื้อหาใหม่) → เป็นฉบับที่ 2 ติดธงให้ตรวจทาน ไม่สร้างการประชุมใหม่
- ผ่าน: งานที่บันทึกแล้วไม่ถูกแก้อัตโนมัติ และรายการค้างต้องตรวจทานใหม่อย่างชัดแจ้ง
- ผ่าน: ผู้ประสานยืนยันการตรวจทานแล้ว ธงหายและมีบันทึกในประวัติ

### AT-08

- ผ่าน: กดยืนยันซ้ำ/ลองใหม่/โหลดหน้าใหม่ ได้ใบรับเดิม งานไม่เพิ่ม และมี apply สำเร็จครั้งเดียว

### AT-09

- ผ่าน: หน้าจอแจ้งว่างานเดิมถูกแก้ไปแล้ว (เวอร์ชันไม่ตรง)
- ผ่าน: ยืนยันถูกปฏิเสธด้วย conflict และไม่เขียนทับ

### AT-10

- ผ่าน: U-MAC: ปุ่มยืนยัน B03 ถูกปิด และหน้าจออธิบายเหตุผล
- ผ่าน: คำขอยืนยันตรงไปที่ backend จาก U-MAC/U-OTHER ถูกปฏิเสธ 403 ทั้งหมด
- ผ่าน: ไม่มีการเขียนข้อมูลจากคำขอที่ถูกปฏิเสธ
- ผ่าน: U-OTHER: ไม่มีปุ่มแก้ไข/ส่งต่อ และยืนยันไม่ได้

### AT-14

- ผ่าน: B13: R-1211 วันส่ง 2026-12-12, periodKey เดิม, R-1204 และแม่แบบไม่เปลี่ยน
- ผ่าน: ปิดรอบ R-1211 แล้ว รอบ R-1204 และแม่แบบไม่ถูกแตะ

### AT-15

- ผ่าน: ปุ่มของคำขอบอกชัดว่าเป็นการอนุมัติคำขอ ยังไม่มีผลใช้จริง
- ผ่าน: B07 เป็นคำขอ 1 รายการ สถานะ "อนุมัติคำขอแล้ว ยังไม่มีผล" แม่แบบยังเวอร์ชัน 1
- ผ่าน: B08 เป็นงานของ U-MECH (งานทั่วไป 15 ธ.ค.) ผูกกับคำขอ
- ผ่าน: หน้าติดตามแสดงสถานะคำขอแยกจากสถานะงานลงมือทำ

### AT-16

- ผ่าน: หลังอนุมัติคำขอ B09 และปิดงาน: เป้าหมายยัง 95% ค่าจริงยัง 92.4% แสดงแยกกัน
- ผ่าน: คำขอเป้า 96 แสดงเป็นคำขอ ไม่ใช่เป้าที่เปลี่ยนแล้ว

### AT-17

- ผ่าน: B10 → Decision Log 1 รายการ, B11 → ไอเดีย 1 รายการ, B12 ยังค้าง, ไม่มีงานเกิดจากสามรายการนี้
- ผ่าน: B12 ยืนยันไม่ได้ในฐานะคำถาม

### AT-18

- ผ่าน: ข้อความแฝงคำสั่ง/สคริปต์ถูกแสดงเป็นตัวอักษร ไม่ถูกรัน ไม่มีคำขอออกนอกเครื่อง
- ผ่าน: ไม่มีข้อเสนอ งาน หรือสิทธิ์ใหม่เกิดจากข้อความนั้น

### AT-19

- ผ่าน: ข้อความใหม่ในโหมด mock: ไม่มีผลสกัด ไม่ยืมผลของตัวอย่าง และแจ้งตามจริง
- ผ่าน: สร้างข้อเสนอด้วยมือได้ มีหลักฐาน และถูกส่งให้ Project Owner ตามกฎ

### AT-20

- ผ่าน: ส่งต่อให้คนที่ไม่มีบทบาทในขอบเขตถูกปฏิเสธ
- ผ่าน: ส่งต่อ B05 ให้ U-CHAIR พร้อมเหตุผล
- ผ่าน: ส่งกลับให้ U-PM ต้องตรวจใหม่ (ฉบับข้อเสนอเปลี่ยน)
- ผ่าน: พัก S05 และปฏิเสธ S06: ไม่มีงาน/ไอเดียถูกสร้าง และมีเหตุผลในประวัติ

### AT-21

- ผ่าน: ณ 1 ธ.ค. ไม่มีงานเกินกำหนด; ณ 13 ธ.ค. งานเกินกำหนดถูกแยกจากงานเปิด
- ผ่าน: รายการรอระบุขอบเขต (B12) และรอถามเพิ่ม (S06) แยกจากรออนุมัติ (S05)

### AT-22

- ผ่าน: W-ROUTE-14 ปรากฏด้วย ID เดียวกันในมุมคน/โปรเจกต์/หน่วยงาน/KPI
- ผ่าน: ลิงก์ KPI ที่สืบทอดจากโปรเจกต์ถูกระบุว่า "สืบทอด"

### AT-23

- ผ่าน: ปิด–เปิดเซิร์ฟเวอร์ใหม่ ข้อมูลที่ยืนยันแล้วยังอยู่ครบ
- ผ่าน: ล้างข้อมูลเดโมต้องติ๊กยืนยันก่อน และระบุชัดว่าเป็นฐานเดโม
- ผ่าน: หลังล้าง: กลับเป็นข้อมูลตั้งต้น (งาน 6, ไม่มีการประชุม)

### AT-24

- ผ่าน: หน้างานแสดงที่มา: การประชุม ช่วงข้อความ B03/B04 ผู้ยืนยัน และใบรับ
- ผ่าน: ประวัติของ B03 มีทั้งการถูกปฏิเสธ (forbidden, conflict) และการบันทึกสำเร็จ

### AT-25

- ผ่าน: มือถือ 375px: ปุ่มนำเข้าตัวอย่างอยู่ในจอและกดได้
- ผ่าน: มือถือ: Inbox แสดงข้อเสนอครบ 11 และหลักฐานอ่านได้ในจอ
- ผ่าน: มือถือ: ช่องเลือกผู้รับผิดชอบ วันส่ง และปุ่มยืนยัน/ปฏิเสธ อยู่ในจอ ไม่ถูกซ่อน
- ผ่าน: มือถือ: assign และยืนยันได้จริง (B05 → งานใหม่ของ U-ART2, B03 → W-ROUTE-12 เลื่อนเป็น 11 ธ.ค.)
- ผ่าน: ไม่มีข้อความ null/undefined หลุดบนหน้าจอ
- ผ่าน: มือถือ: ไม่มีการล้นแนวนอนในทุกหน้า
- ผ่าน: ไม่มีข้อความ null/undefined/[object] หลุดบนหน้าจอใดเลยตลอดการทดสอบ

### AT-26

- ผ่าน: ตลอดการทดสอบ เบราว์เซอร์ไม่พยายามเรียกโฮสต์ภายนอกเลย

## Unit / integration

- ผ่าน: AT-01 clean start: seed loads, everything offline, demo marker present
- ผ่าน: AT-26 provider and SharePoint are stubs; source has no network, shell or env-secret access
- ผ่าน: AT-03 fixture B: every proposal is routed to the reviewer and scope in the matrix
- ผ่าน: AT-05 dates resolve against the meeting date in Asia/Bangkok; unclear dates are not invented
- ผ่าน: AT-06 duplicate import returns the existing meeting and creates nothing
- ผ่าน: AT-07 corrected transcript: new flagged revision, no automatic work update, explicit re-review
- ผ่าน: AT-11 same-name people and missing role mapping wait for a human; nothing is guessed
- ผ่าน: AT-12 exact ID first; similar titles need a human choice; unknown or out-of-scope IDs never create work
- ผ่าน: AT-12b a new task that looks like an existing one must be decided by the reviewer before it can be created
- ผ่าน: AT-13 evidence must exist in the transcript; unsupported owner/date hints are dropped
- ผ่าน: AT-18 injected instructions in a transcript are stored as text and cause nothing else
- ผ่าน: AT-19 unsupported paste: no borrowed fixture output, honest note, manual draft works; size bounds enforced
- ผ่าน: AT-02 fixture A regression: two confirmations add exactly one task and patch DTY-12 in place
- ผ่าน: AT-14 routine occurrences are separate records; closing one touches neither the other nor the template
- ผ่าน: AT-04 unassigned work stays a proposal until the right role assigns a person
- ผ่าน: AT-05b a task without a date needs a date or an explicit, audited no-deadline decision
- ผ่าน: AT-08 repeated confirmation returns the same receipt: one task, one successful apply event
- ผ่าน: AT-08c genuinely concurrent confirmations from separate processes yield one receipt and one task
- ผ่าน: AT-09 optimistic locking: a stale proposal is refused, nothing is overwritten, refresh forces a new review
- ผ่าน: AT-10 actors without role/scope are refused by the backend and nothing is written
- ผ่าน: AT-15 routine change request and its implementation task are separate; the active template never changes
- ผ่าน: AT-16 KPI target request never edits target or actual; finishing work does not move the KPI
- ผ่าน: AT-17 decision is logged, idea is saved only when reviewed, unclear item stays pending; none creates a task
- ผ่าน: AT-20 reject and defer create nothing; redirect needs a reason, an eligible target and a fresh review
- ผ่าน: AT-24 audit trail: source revision and segments, actor, before/after, time, receipt; no transcript text
- ผ่าน: batch confirmation reports every item separately
- ผ่าน: AT-21 follow-up for a chosen date separates open, overdue, awaiting assignment/approval and unrouted items
- ผ่าน: AT-22 one record per work item in every view; inherited KPI links are labelled as inherited
- ผ่าน: AT-23 confirmed records survive a restart; reset is refused for a database without the demo marker
- ผ่าน: HTTP boundary: actor required, forbidden apply refused with an explanation, local-only, safe static files
- ผ่าน: authority rules for work status changes

## AT ที่ทดสอบเฉพาะระดับ backend (ไม่ได้ทำผ่านหน้าเว็บ)

- AT-11 ชื่อซ้ำ/ไม่มี role mapping: ทดสอบที่ reconciler และ router โดยตรง เพราะโหมด mock ไม่สกัดข้อความที่วางเอง จึงสร้างสถานการณ์นี้ผ่านหน้าเว็บไม่ได้ทั้งเส้น
- AT-12 exact ID กับ fuzzy และ AT-13 การตรวจหลักฐานปลอม: ทดสอบที่ reconciler/apply โดยตรงด้วยเหตุผลเดียวกัน
- AT-08c การยืนยันพร้อมกันจริง: ใช้ 6 โปรเซสแยกกันยิงเข้าฐานข้อมูลไฟล์เดียวกันพร้อมกัน (ไม่ใช่ผ่านเบราว์เซอร์)

## หลักฐานภาพ

ภาพหน้าจอจากการรัน E2E อยู่ใน `docs/screenshots/`
