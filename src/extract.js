// Extractor boundary. The mock below is deterministic and tied to the fixture content hash; it is the
// offline fallback. The live (LLM) extractor lives in llm.js. Nothing in this file opens a connection.
import { FIXTURES } from './fixtures.js';
import { normalizeTranscript, sha256 } from './text.js';

const BY_HASH = new Map(
  Object.values(FIXTURES).filter((f) => f.drafts.length).map((f) => [sha256(normalizeTranscript(f.text)), f]),
);

export const fixtureHash = (id) => sha256(normalizeTranscript(FIXTURES[id].text));

export const mockExtractor = {
  name: 'mock-fixture',
  /** Returns drafts only when the transcript is byte-for-byte one of the known fixtures (after normalisation). */
  extract(contentHash) {
    const f = BY_HASH.get(contentHash);
    if (f) {
      return {
        extractor: 'mock-fixture',
        drafts: structuredClone(f.drafts),
        note: `ผลสกัดแบบกำหนดล่วงหน้าของ${f.label} (mock ไม่ใช่ AI จริง)`,
      };
    }
    return {
      extractor: 'none',
      drafts: [],
      note: 'โหมดออฟไลน์: ข้อความนี้ไม่ตรงกับตัวอย่างที่เตรียมไว้ จึงไม่มีผลสกัดอัตโนมัติ ต้องสร้างข้อเสนอด้วยมือ หรือนำเข้าใหม่โดยเลือกตัวสกัด AI',
    };
  },
};

const notEnabled = (what) => () => {
  throw new Error(`${what} ยังไม่เปิดใช้ใน Phase 1 (ไม่มี credential และไม่มีการเชื่อมต่อเครือข่าย)`);
};

/** Placeholder for the Phase 2 SharePoint read-only source. Not wired to anything. */
export const sharePointAdapterStub = {
  name: 'sharepoint-stub',
  enabled: false,
  listNewTranscripts: notEnabled('SharePoint adapter'),
  fetchTranscript: notEnabled('SharePoint adapter'),
};

export function integrationStatus(live = { enabled: false, model: null }) {
  return {
    extractor: mockExtractor.name,
    liveProvider: live.enabled
      ? { enabled: true, model: live.model, verifierModel: live.verifierModel || null, note: 'เรียก API ของผู้ให้บริการโมเดลเมื่อผู้นำเข้าเลือกตัวสกัด AI เท่านั้น' }
      : { enabled: false, model: null, note: 'ปิดอยู่: ยังไม่ได้ตั้งค่า credential ของ AI ในเครื่องนี้' },
    sharePoint: { enabled: false, note: 'stub เท่านั้น ยังไม่ได้เชื่อมและยังไม่ได้ตรวจระบบจริง' },
    network: live.enabled ? 'เรียกออกนอกเครื่องเฉพาะ API ของโมเดลตอนสกัดด้วย AI' : 'ไม่มีการเรียกออกนอกเครื่อง',
  };
}
