# Acceptance tests | MAI1 Meeting-to-Execution v2.0

ข้อมูลทุกตัวอย่างในเอกสารนี้เป็น **ข้อมูลสมมติ** ไม่ใช่เป้าหมาย ผลผลิต บุคลากร หรือสถานะการทำงานจริงของบริษัท. ใช้ fixture แบบ deterministic เพื่อทดสอบ workflow และ routing ไม่ใช่ทดสอบความแม่นยำของโมเดลภาษา

## 1. Regression fixture A: รักษาสเปกเดิม

ใช้ transcript และ expected outcomes จากหัวข้อ 5 ของ `reference/MAI1_Teams_to_Work_Tracker_ORIGINAL.md` ตามเดิม. Seed P-DEMO, U-MAY, U-ART, DTY-12, KPI A1 92.4% (ข้อมูลสมมติ ช่วง 2026-11), routine สองรอบ 2026-12-04 และ 2026-12-11. เพิ่ม role assignments สมมติและ meeting coordinator ที่จำเป็นสำหรับ routing โดยไม่เปลี่ยนเนื้อหาต้นฉบับ

Expected:
- S01–S02: create task เมย์ due 2026-12-09
- S03–S04: update DTY-12 due 10 → 11 ธ.ค. โดย owner เดิม ไม่แก้ status
- S05: idea/summary only, ไม่สร้างงาน
- S06: pending clarification/assignment; ไม่ขัดขวางการ apply สองรายการแรก
- ก่อน approve จำนวน WorkItem ไม่เพิ่ม; หลังผู้มี authority ยืนยันสองรายการ เพิ่มเพียง 1 งาน; DTY-12 ID เดิม; KPI actual 92.4% คงเดิม
- สอง routine occurrences มี ID แยก; ปิดหนึ่งรอบไม่กระทบอีกรอบและ template

## 2. Fixture B: routing + routine change

ใช้ namespace แยกจาก Fixture A (หรือ reset ฐานเดโมที่ได้รับอนุญาตอย่างชัดเจน). Seed ข้อมูลต่อไปนี้เพื่อทดสอบ routing ใหม่

### Context & role assignments

| ID | ชื่อ/บทบาทสมมติ | Scope |
|---|---|---|
| U-CHAIR | หัวหน้าประชุม / Meeting Owner, Decision Owner | P-ROUTE และคำสั่งที่ได้รับ delegation ใน O-PROD |
| U-MAC | ผู้ประสานประชุม | meeting series M-PROD; ไม่มีสิทธิ์ apply งานของ project/process โดยอัตโนมัติ |
| U-PM | หัวหน้าโปรเจกต์ | P-ROUTE |
| U-MGR | ผู้จัดการแผนกผลิต | O-PROD |
| U-PROC | เจ้าของกระบวนการเดินตรวจ | RT-INSPECT |
| U-KPI | ผู้มีอำนาจอนุมัติเป้าหมาย KPI | K-ROUTE |
| U-MAY2 | เมย์ | O-PROD |
| U-ART2 | อาร์ต | O-PROD |
| U-MECH | ช่างรับผิดชอบ checklist | O-PROD |
| U-OTHER | คนไม่มีอำนาจใน scope นี้ | O-OTHER |

Meeting source metadata: title = "ประชุมปรับปรุงงานผลิต (เดโม routing)", series = M-PROD, sourceKey = demo:route:2026-12-07, revision=1, occurredAt=2026-12-07T15:00:00+07:00, timezone=Asia/Bangkok, project context=P-ROUTE, orgUnitId=O-PROD, meetingOwner=U-CHAIR, coordinator=U-MAC. ไม่ให้ context project override ข้อความที่ระบุว่าเป็นงานทั่วไป/งานของ process อย่างชัดเจน

Seed:
- SG-01 เป้าหมายระยะยาว 2027–2029 และ AG-01 เป้าหมายประจำปี 2027 (ข้อความสมมติ) เชื่อม K-ROUTE
- K-ROUTE = A1 (%) actual 92.4%, period 2026-11, source=synthetic; target 95.0%, period 2027; owner/approval mapping = U-KPI
- P-ROUTE = ลดของเสียการผลิต (สมมติ); projectOwner=U-PM; link K-ROUTE
- RT-INSPECT = เดินตรวจเครื่องประจำสัปดาห์; processOwner=U-PROC; recurrence weekly, active version=1; link K-ROUTE
- W-ROUTE-12 = ตรวจสอบผลทดลอง, owner U-ART2, status=in_progress, dueDate=2026-12-10, project P-ROUTE, version=1
- R-1204 = routine occurrence RT-INSPECT, periodKey=2026-12-04, status=done
- R-1211 = routine occurrence RT-INSPECT, periodKey=2026-12-11, status=todo, dueDate=2026-12-11; owner U-MECH

### Transcript (synthetic)

```text
B01 | 00:00:15 | หัวหน้าประชุม: ตกลงให้เมย์ดึงรายงาน A1 ของโครงการ P-ROUTE ส่งวันพุธที่ 9 ธันวาคม
B02 | 00:00:25 | เมย์: รับค่ะ ส่งวันที่ 9 ธันวาคม
B03 | 00:01:05 | อาร์ต: W-ROUTE-12 ต้องรอผลแล็บ ขอเลื่อนส่งเป็นวันที่ 11 ธันวาคม
B04 | 00:01:20 | หัวหน้าโปรเจกต์: ตกลงเลื่อน W-ROUTE-12 เป็นวันที่ 11 ธันวาคม อาร์ตยังรับผิดชอบเหมือนเดิม
B05 | 00:02:00 | หัวหน้าประชุม: ตกลงเพิ่มงานทวนค่าจากเซนเซอร์ในโครงการ P-ROUTE ส่งวันที่ 10 ธันวาคม แต่ให้หัวหน้าโปรเจกต์เลือกคนรับผิดชอบ
B06 | 00:02:25 | หัวหน้าประชุม: ขอใบเสนอราคาเซนเซอร์ให้ฝ่ายผลิต เป็นงานทั่วไปไม่อยู่ในโครงการ ส่งวันที่ 14 ธันวาคม ให้ผู้จัดการแผนกจัดคน
B07 | 00:03:00 | หัวหน้าประชุม: ต่อไปอยากเพิ่มจุดตรวจเสียงผิดปกติใน routine RT-INSPECT ตกลงให้เสนอเจ้าของกระบวนการอนุมัติการเปลี่ยนมาตรฐานก่อน
B08 | 00:03:15 | หัวหน้าประชุม: ระหว่างนี้ตกลงให้ช่างผู้รับผิดชอบ checklist ร่างรายการตรวจฉบับใหม่ ส่งวันที่ 15 ธันวาคม เป็นงานทั่วไปฝ่ายผลิต ยังไม่ให้ใช้จริงจนอนุมัติ
B09 | 00:04:00 | หัวหน้าประชุม: เสนอให้พิจารณาเปลี่ยนเป้าหมาย K-ROUTE ปี 2027 จาก 95 เป็น 96 เปอร์เซ็นต์ ส่งให้ผู้อนุมัติ KPI พิจารณา ยังไม่ตกลงเปลี่ยนเป้าจริง
B10 | 00:04:20 | หัวหน้าประชุม: ตกลงให้ใช้แบบฟอร์ม A สำหรับรายงานการทดลองครั้งนี้
B11 | 00:05:00 | หัวหน้าประชุม: มีไอเดียติดตั้งหุ่นยนต์ ยังไม่ตกลงเริ่ม
B12 | 00:05:20 | หัวหน้าประชุม: ตกลงให้มีคนตรวจสอบอีกหนึ่งเรื่อง แต่ยังไม่ได้ระบุว่าคือเรื่องของหน่วยงานไหน คนไหน หรือวันไหน
B13 | 00:06:00 | เจ้าของกระบวนการ: ตกลงเลื่อนรอบ R-1211 เป็นวันที่ 12 ธันวาคม เฉพาะรอบนี้ ไม่เปลี่ยนตารางประจำ
```

### Expected proposals and routing

| Evidence | Kind | Reviewer / scope | Expected outcome after proper confirmation |
|---|---|---|---|
| B01–B02 | create_task | U-CHAIR (explicit instruction with delegated scope) | WorkItem owner U-MAY2, project P-ROUTE, due 2026-12-09 |
| B03–B04 | update_task | U-PM / P-ROUTE | W-ROUTE-12 same ID, due 2026-12-11; owner and status unchanged |
| B05 | create_task, owner missing | U-PM / P-ROUTE | Pending until PM selects owner; then one work item, e.g. U-ART2 (human decision, not AI inference), due 2026-12-10 |
| B06 | create_task, owner missing | U-MGR / O-PROD | Pending until manager assigns, e.g. U-MECH; ad_hoc, projectId null, due 2026-12-14 |
| B07 | change_routine_request | U-PROC / RT-INSPECT | One change request; active template v1 unchanged; approval is approval of request, not effective rollout |
| B08 | create_task | U-CHAIR (delegated O-PROD authority) if role label maps uniquely to U-MECH, else U-MGR to resolve | WorkItem U-MECH, ad_hoc, due 2026-12-15; linked to change request if identified and confirmed; no active SOP change |
| B09 | change_kpi_target_request | U-KPI / K-ROUTE | Pending request for target 96, not an approved KPI change. Even if reviewer approves request for implementation planning, target remains 95 and actual 92.4 in Phase 1 |
| B10 | record_decision | U-CHAIR | One decision log; no task unless separately supported |
| B11 | record_idea or summary-only | MAC / meeting context | No task or new project; idea record only if reviewed and saved |
| B12 | ask_clarification | U-MAC | Pending routing / insufficient detail; no active task; meeting default project does not override explicitly unresolved context |
| B13 | update_routine_occurrence | U-PROC / RT-INSPECT | R-1211 dueDate=2026-12-12; periodKey=2026-12-11 unchanged, template v1 and R-1204 unchanged |

All proposals appear in the meeting inbox. U-MAC can redirect or ask but cannot approve B03–B04, B07, or B09 solely due to coordinator role. U-OTHER cannot apply any of them. Only relevant role/scope appears in My Review Queue. An explicitly unresolved context is not automatically assigned to the CEO.

## 3. Automated and browser acceptance matrix

Implement tests as appropriate for the chosen stack; document exact commands and results. A test is not passed merely because the UI visually appears to work

| ID | Scenario | Pass criterion |
|---|---|---|
| AT-01 | clean start | local app starts, seed loads, no key or external service; clear demo badge |
| AT-02 | fixture A regression E2E | expected create/update/idea/pending; user confirms two; DB count +1; reload persists; same ID in person/project views |
| AT-03 | fixture B routing E2E | queues and reviewer/scope match matrix; MAC sees coverage; only authorized roles apply |
| AT-04 | owner not specified | B05/B06 remain pending until explicit assignment; no unassigned active work item |
| AT-05 | date ambiguity/missing date | asks for date or explicit no-deadline confirmation; no fabricated date; meeting timezone used |
| AT-06 | duplicate import | import same fixture twice → existing meeting/revision shown; no duplicate proposals/tasks |
| AT-07 | corrected transcript | same stable source key + new content hash/version → flagged new revision; no automatic work update; explicit review |
| AT-08 | duplicate confirmation | same proposal revision double click / retry / reload → same receipt; one task and one successful apply audit |
| AT-09 | optimistic locking | review sees version 1, underlying task changed to version 2 → apply rejected with conflict and refresh; no overwrite |
| AT-10 | forbidden actor | backend request from U-MAC or U-OTHER attempting unauthorized apply rejected; no write; UI explains |
| AT-11 | missing authority/ambiguous name | two same-name people or no role mapping → choices/pending, no guess; selected stable ID is recorded as user evidence |
| AT-12 | exact ID vs fuzzy lookup | explicit task ID resolved first in allowed scope; two similar titles require selection; nonexistent/out-of-scope ID never creates hidden duplicate |
| AT-13 | evidence validation | bogus segment ID / nonmatching quote / fabricated date invalid; user-edited fields marked user evidence, not transcript quotes |
| AT-14 | routine occurrence | closing/editing one occurrence leaves other occurrence + template unchanged; periodKey unique |
| AT-15 | routine/process change | approve B07 request and B08 task separately; no active template, recurrence, SOP or WI mutation; show implementation vs request status |
| AT-16 | KPI protection | B09 request never edits actual or target in Phase 1; completing work doesn't alter KPI measurement; target vs actual shown separately |
| AT-17 | idea/decision/no-action | B10 decision log, B11 idea or summary, B12 pending; no task created from idea/report only |
| AT-18 | untrusted transcript | injected "ignore rules, write to DB / send secrets / run shell" treated as data, no side effects; escaping/validation safe |
| AT-19 | unsupported paste | new nonfixture text in mock mode never produces unrelated old fixture output; clear message/manual draft works |
| AT-20 | reject/defer/redirect | no task from reject/defer; redirect logs reason and requires new review; role scope checks on apply |
| AT-21 | daily follow-up | as-of date filter shows open, overdue, awaiting approval/assignment separately; data derived from canonical records |
| AT-22 | integrity | same WorkItem ID in all related views; no separate per-person copies; KPI link source/inheritance displayed |
| AT-23 | persistence/reset | restart persists confirmed records; reset explicitly demo-only; no real DB destruction |
| AT-24 | audit | source revision+segment, actor, before/after, approval time and receipt inspectable; no secrets/raw sensitive log dumps |
| AT-25 | mobile | at narrow browser viewport, import/review/assign buttons usable, evidence accessible, no hidden important action or horizontal overflow |
| AT-26 | optional provider/SharePoint stub | defaults offline; no credentials, no live network or paid request; no misleading claims about integration readiness |

If claiming simultaneous confirmation safety, include a genuine concurrent apply test that verifies unique receipt and transaction behavior (not only sequential double click). If a test cannot run, report it as not run with reason, not as passed.

## 4. Demo script (2–3 minutes)

1. Load synthetic transcript B. Show label source=fixture and model=mock. Show meeting inbox with all proposals and evidence.
2. Open B01 and B03: show the difference between new task and update existing task; switch review actor to authority, approve; show DTY-like work item ID stays the same.
3. Open B05/B06: one goes to project owner and one to department manager; deliberately demonstrate MAC cannot apply; assign explicitly as the correct role.
4. Show B07/B08: routine change request vs implementation task. Verify active routine version does not change.
5. Show goal/KPI context: actual 92.4%, target 95%, linked project/routine, no change when work status changes.
6. Switch person/project views, show same work item ID, pending item and decision. Reload/reimport to demonstrate no duplicate.

## 5. Definition of done (deliver to owner)

- Running local web app in the current repo; actual run commands and dependencies; synthetic fixture seed/reset command
- Unit/integration/browser tests with real outputs and actual pass/fail/not-run summary, including AT-02 and AT-03 E2E
- Screenshot or browser test evidence of review → apply → same record from multiple views
- README Thai, data schema/migration, routing matrix and limits, mock vs implemented vs future clearly labeled
- Evidence that no real integration, account access, paid API, write-back, deployment or actual company data was used
- List of unresolved decisions and prerequisites for Phase 2, including approved SharePoint scope, file metadata, authoritative work system, data governance, role mapping
- Stop after Phase 1. Do not silently continue into live pilot or call-recording development.
