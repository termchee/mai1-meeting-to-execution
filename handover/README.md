# MAI1 — Meeting-to-Execution | Claude Code handover

วันที่จัดทำ: 6 ธันวาคม 2569 (Asia/Bangkok)

## เริ่มที่นี่

ชุดนี้เป็น **ข้อกำหนดให้ Claude Code ลงมือพัฒนา** ไม่ใช่เว็บที่สร้างเสร็จแล้ว ไม่มี API key, transcript จริง, credential หรือข้อมูลพนักงานจริงในชุดส่งต่อ

1. อ่าน `IMPLEMENTATION_SPEC.md` เป็นข้อกำหนดล่าสุดและเอกสารหลัก
2. อ่าน `ACCEPTANCE_TESTS.md` เพื่อใช้สร้าง fixture และทดสอบ MVP
3. ใช้ `reference/MAI1_Teams_to_Work_Tracker_ORIGINAL.md` เป็นสเปกเดิมสำหรับอ้างอิงเท่านั้น (คงต้นฉบับ ไม่แก้) หากขัดกันให้ยึดสเปกใหม่ โดยเฉพาะเรื่อง SharePoint, routing และขอบเขต Phase 1
4. ตรวจ repository ที่ผู้ใช้เปิดใน Claude Code ก่อนแก้ไข ห้ามสันนิษฐานว่าเป็น free-call; ห้ามลบหรือย้ายโค้ดเดิมที่ใช้งานได้

## คำสั่งส่งให้ Claude Code

> อ่าน `README.md`, `IMPLEMENTATION_SPEC.md` และ `ACCEPTANCE_TESTS.md` ใน handover package นี้ และอ่านสเปกเดิมใน `reference/` เพื่อทราบบริบท ตรวจ repo ปัจจุบันแล้วลงมือพัฒนา Phase 1 (local MVP) ตามสเปกจริง ไม่หยุดที่แผนหรือ mockup ให้ใช้ fixture สมมติและ deterministic demo mode โดยไม่ต้องมี API key แสดง flow ตั้งแต่นำเข้า transcript → เสนอ/ค้นงานเดิม → routing → ผู้มีหน้าที่ตรวจยืนยัน → บันทึกและดูรายการเดียวกันจากมุมคน/โปรเจกต์/routine/KPI พร้อม audit trail ทดสอบจาก browser จริงตาม acceptance tests แล้วรายงานคำสั่งรัน ผลทดสอบ และสิ่งที่ยังไม่ได้ทำ ห้าม deploy, เชื่อมบัญชีจริง, อ่าน SharePoint จริง, เรียก API เสียเงิน, เขียนกลับระบบอื่น หรือเปลี่ยนข้อมูลจริงโดยไม่ได้รับอนุญาต หยุดที่ Phase 1 และส่งผลตรวจรับก่อนเริ่ม Phase 2

## สิ่งที่เปลี่ยนจากเดิม

- พัก free-call: ไม่สร้างระบบอัดเสียงหรือ transcription ใหม่ เพราะเจ้าของแจ้งว่ามีระบบสร้าง transcript และส่งเข้า SharePoint อยู่แล้ว (ยังไม่ได้ตรวจ connector/folder จริง)
- SharePoint เป็นแหล่งข้อมูลในอนาคต แต่ Phase 1 ใช้ transcript ตัวอย่าง/วางข้อความเอง ผ่าน ingestion interface ที่เปลี่ยน adapter ได้
- เป้าหมายระยะยาวคือ Strategy & Execution Management: เป้าหมายระยะยาว/รายปี, KPI, project, routine, task, to-do และการตัดสินใจเชื่อมกัน
- ผู้ประสานการประชุม (Meeting Action Coordinator) เป็นเจ้าของการตรวจความครบถ้วนและการส่งต่อ ไม่ใช่ผู้มีอำนาจ assign ทุกงาน; ใช้ decision/project/process/department/KPI owner ตามประเภทเรื่อง
- ไม่สร้างระบบงานจริงซ้ำ: ฐาน SQLite ในเดโมเป็น sandbox system of record เท่านั้น ก่อนเชื่อม production ต้องตกลงระบบหลักและเจ้าของข้อมูลแต่ละประเภท

## ไฟล์ในชุด

| ไฟล์ | ใช้ทำอะไร |
|---|---|
| `IMPLEMENTATION_SPEC.md` | สเปกที่ใช้สร้าง Phase 1 และขอบเขตระยะถัดไป |
| `ACCEPTANCE_TESTS.md` | fixture สมมติ, expected results, tests และเกณฑ์ส่งมอบ |
| `reference/MAI1_Teams_to_Work_Tracker_ORIGINAL.md` | ต้นฉบับเดิมเพื่อเทียบและรักษา requirement สำคัญ |

