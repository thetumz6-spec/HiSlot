import { query } from '../db/pool.js';

/**
 * Batch-resolve HI `oapp.dct` codes into concise staff/doctor display names
 * formatted as e.g. "วุฒิชัย / นพ.สุธี" (4-char nurse+doctor) or "นพ.สุธี" (5-char lcno / 2-char dct).
 * Uses BINARY comparisons because hi.dct codes are case-sensitive under tis620_thai_ci.
 */
export async function resolveDctNameMap(dctCodes = []) {
  const unique = [...new Set(dctCodes.filter(Boolean).map(c => String(c).trim()).filter(Boolean))];
  if (!unique.length) return new Map();

  const twoChar = new Set();
  const lcnoSet = new Set();
  for (const code of unique) {
    if (code.length === 5) {
      lcnoSet.add(code);
    } else if (code.length === 4) {
      twoChar.add(code.slice(0, 2));
      twoChar.add(code.slice(2, 4));
    } else if (code.length === 2) {
      twoChar.add(code);
    } else {
      lcnoSet.add(code);
    }
  }

  const byDct = new Map();
  const byLcno = new Map();

  if (twoChar.size > 0) {
    const arr = [...twoChar];
    const rows = await query(
      `SELECT dct, lcno, TRIM(fname) AS fname, TRIM(lname) AS lname, TRIM(dspname) AS dspname
       FROM dct WHERE BINARY dct IN (${arr.map(() => '?').join(',')})`,
      arr
    );
    for (const r of rows) {
      const shortName = r.fname || r.dspname || r.dct;
      const fullName = `${r.fname || ''} ${r.lname || ''}`.trim() || shortName;
      byDct.set(r.dct, { shortName, fullName });
    }
  }

  if (lcnoSet.size > 0) {
    const arr = [...lcnoSet];
    const rows = await query(
      `SELECT dct, lcno, TRIM(fname) AS fname, TRIM(lname) AS lname, TRIM(dspname) AS dspname
       FROM dct WHERE BINARY lcno IN (${arr.map(() => '?').join(',')})`,
      arr
    );
    for (const r of rows) {
      const shortName = r.fname || r.dspname || r.lcno;
      const fullName = `${r.fname || ''} ${r.lname || ''}`.trim() || shortName;
      byLcno.set(r.lcno, { shortName, fullName });
    }
  }

  const result = new Map();
  for (const code of unique) {
    if (code.length === 5 && byLcno.has(code)) {
      const d = byLcno.get(code);
      result.set(code, { short: d.shortName, full: `${d.fullName} (${code})` });
    } else if (code.length === 4) {
      const nCode = code.slice(0, 2);
      const dCode = code.slice(2, 4);
      const nInfo = byDct.get(nCode);
      const dInfo = byDct.get(dCode);
      if (nInfo && dInfo) {
        const short = nInfo.shortName === dInfo.shortName
          ? nInfo.shortName
          : `${nInfo.shortName} / ${dInfo.shortName}`;
        const full = nInfo.fullName === dInfo.fullName
          ? `${nInfo.fullName} (${code})`
          : `${nInfo.fullName} / ${dInfo.fullName} (${code})`;
        result.set(code, { short, full });
      } else if (nInfo) {
        result.set(code, { short: nInfo.shortName, full: `${nInfo.fullName} (${code})` });
      } else if (dInfo) {
        result.set(code, { short: dInfo.shortName, full: `${dInfo.fullName} (${code})` });
      } else {
        result.set(code, { short: code, full: code });
      }
    } else if (byDct.has(code)) {
      const d = byDct.get(code);
      result.set(code, { short: d.shortName, full: `${d.fullName} (${code})` });
    } else if (byLcno.has(code)) {
      const d = byLcno.get(code);
      result.set(code, { short: d.shortName, full: `${d.fullName} (${code})` });
    } else {
      result.set(code, { short: code, full: code });
    }
  }
  return result;
}
