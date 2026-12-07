// Resolves Thai due-date phrases to date-only ISO strings relative to the meeting date (Asia/Bangkok).
// Never falls back to today's date; anything unclear comes back as { date: null, reason }.

const MONTHS = {
  มกราคม: 1, 'ม.ค.': 1, กุมภาพันธ์: 2, 'ก.พ.': 2, มีนาคม: 3, 'มี.ค.': 3, เมษายน: 4, 'เม.ย.': 4,
  พฤษภาคม: 5, 'พ.ค.': 5, มิถุนายน: 6, 'มิ.ย.': 6, กรกฎาคม: 7, 'ก.ค.': 7, สิงหาคม: 8, 'ส.ค.': 8,
  กันยายน: 9, 'ก.ย.': 9, ตุลาคม: 10, 'ต.ค.': 10, พฤศจิกายน: 11, 'พ.ย.': 11, ธันวาคม: 12, 'ธ.ค.': 12,
};
const WEEKDAYS = { อาทิตย์: 0, จันทร์: 1, อังคาร: 2, พุธ: 3, พฤหัสบดี: 4, พฤหัส: 4, ศุกร์: 5, เสาร์: 6 };
const MONTH_RE = Object.keys(MONTHS).map((m) => m.replace(/\./g, '\\.')).join('|');
const WEEKDAY_RE = 'อาทิตย์|จันทร์|อังคาร|พุธ|พฤหัสบดี|พฤหัส|ศุกร์|เสาร์';

const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const valid = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
const weekdayOf = (isoDate) => new Date(isoDate + 'T00:00:00Z').getUTCDay();
const addDays = (isoDate, n) => new Date(Date.parse(isoDate + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** The meeting's calendar date in Asia/Bangkok, from an ISO timestamp with offset. */
export function meetingLocalDate(occurredAt) {
  const t = Date.parse(occurredAt);
  if (Number.isNaN(t)) return null;
  return new Date(t + 7 * 3600000).toISOString().slice(0, 10);
}

export function isIsoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return valid(y, m, d);
}

export function resolveDue(text, meetingDate) {
  if (!text || !meetingDate) return { date: null, reason: 'ไม่มีข้อความวันส่งหรือไม่ทราบวันประชุม' };
  const s = text.trim();
  const [my, mm] = meetingDate.split('-').map(Number);
  const wdMatch = s.match(new RegExp(`วัน(${WEEKDAY_RE})`));
  const weekday = wdMatch ? WEEKDAYS[wdMatch[1]] : null;

  if (/หน้า|ถัดไป|สัปดาห์|อาทิตย์นี้|ปลายเดือน|ต้นเดือน|เร็วที่สุด/.test(s) && !/\d/.test(s)) {
    return { date: null, reason: `"${s}" ตีความได้หลายวัน` };
  }
  if (/มะรืน/.test(s)) return { date: addDays(meetingDate, 2), basis: 'มะรืน นับจากวันประชุม' };
  if (/พรุ่งนี้/.test(s)) return { date: addDays(meetingDate, 1), basis: 'พรุ่งนี้ นับจากวันประชุม' };
  if (/วันนี้/.test(s)) return { date: meetingDate, basis: 'วันนี้ คือวันประชุม' };

  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  let cand = null;
  if (m) cand = { y: +m[1], mo: +m[2], d: +m[3] };
  if (!cand) {
    m = s.match(new RegExp(`(\\d{1,2})\\s*(${MONTH_RE})(?:\\s*(?:พ\\.ศ\\.|ปี)?\\s*(\\d{4}))?`));
    if (m) {
      let y = m[3] ? +m[3] : null;
      if (y && y > 2400) y -= 543;
      const mo = MONTHS[m[2]];
      if (!y) y = mo < mm ? my + 1 : my;
      cand = { y, mo, d: +m[1] };
    }
  }
  if (!cand) {
    m = s.match(/วันที่\s*(\d{1,2})(?!\s*\d)/);
    if (m) {
      const d = +m[1];
      const sameMonth = iso(my, mm, d);
      if (valid(my, mm, d) && sameMonth >= meetingDate) cand = { y: my, mo: mm, d };
      else return { date: null, reason: `"${s}" ไม่ระบุเดือน และวันที่นี้ผ่านไปแล้วในเดือนที่ประชุม` };
    }
  }
  if (cand) {
    if (!valid(cand.y, cand.mo, cand.d)) return { date: null, reason: `"${s}" ไม่ใช่วันที่ที่มีจริง` };
    const date = iso(cand.y, cand.mo, cand.d);
    if (weekday != null && weekdayOf(date) !== weekday) {
      return { date: null, reason: `"${s}" วันในสัปดาห์ไม่ตรงกับวันที่ ${date}` };
    }
    return { date, basis: 'วันที่ระบุในข้อความ' };
  }
  if (weekday != null) {
    for (let i = 1; i <= 7; i++) {
      const date = addDays(meetingDate, i);
      if (weekdayOf(date) === weekday) return { date, basis: 'วันในสัปดาห์ถัดจากวันประชุม' };
    }
  }
  return { date: null, reason: `ไม่พบวันที่ที่ชัดเจนใน "${s}"` };
}
