import { query } from '../db/pool.js';
import { getTodayYmd, toYmd } from '../utils/hi-rules.js';

export default async function masterRoutes(fastify) {
  // Active clinics enabled for Slot system (public for Legacy GET & authenticated users)
  fastify.get('/api/master/slot-clinics', async (request) => {
    const includeInactive = request.query?.all === '1';
    const sql = includeInactive
      ? 'SELECT * FROM slot_clinic ORDER BY sort_order ASC, cln ASC'
      : 'SELECT * FROM slot_clinic WHERE is_active = 1 ORDER BY sort_order ASC, cln ASC';
    const rows = await query(sql);
    return { clinics: rows };
  });

  // All clinics from hi.cln
  fastify.get('/api/master/all-his-clinics', async (request) => {
    const q = String(request.query?.q || '').trim();
    const params = [];
    let where = "WHERE cln IS NOT NULL AND TRIM(cln) != ''";
    if (q) {
      where += ' AND (cln LIKE ? OR dspname LIKE ? OR namecln LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    const rows = await query(
      `SELECT id, cln, dspname, namecln, specialty, chronicfu, fixdayfu
       FROM cln
       ${where}
       ORDER BY cln ASC
       LIMIT 300`,
      params
    );
    return { clinics: rows };
  });

  // Doctors / staff search from hi.dct
  fastify.get('/api/master/doctors', async (request) => {
    const q = String(request.query?.q || '').trim();
    const onlyDoctors = request.query?.onlyDoctors === '1';
    const params = [];
    let where = "WHERE dct IS NOT NULL AND TRIM(dct) != ''";
    if (onlyDoctors) {
      where += " AND (lcno IS NOT NULL AND TRIM(lcno) != '')";
    }
    if (q) {
      where += ' AND (dct LIKE ? OR lcno LIKE ? OR fname LIKE ? OR lname LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like, like);
    }
    const rows = await query(
      `SELECT id, dct, lcno, fname, lname, dspname, providertype
       FROM dct
       ${where}
       ORDER BY (lcno != '') DESC, fname ASC
       LIMIT 100`,
      params
    );
    return {
      doctors: rows.map(r => ({
        id: r.id,
        dct: r.dct,
        lcno: r.lcno || '',
        fullName: `${r.fname || ''} ${r.lname || ''}`.trim() || r.dspname || r.dct,
        providertype: r.providertype || '',
      })),
    };
  });

  // Holidays from hi.holiday
  fastify.get('/api/master/holidays', async (request) => {
    const from = toYmd(request.query?.from) || getTodayYmd();
    const to = toYmd(request.query?.to) || `${Number(from.slice(0, 4)) + 2}-12-31`;
    const rows = await query(
      `SELECT DATE_FORMAT(date, '%Y-%m-%d') AS date, TRIM(holiname) AS holiname
       FROM holiday
       WHERE date BETWEEN ? AND ?
       ORDER BY date ASC`,
      [from, to]
    );
    return { holidays: rows };
  });

  // Calculate next valid working day (skipping Sat, Sun, and hi.holiday)
  fastify.get('/api/master/next-workday', async (request) => {
    const baseDateStr = toYmd(request.query?.date) || getTodayYmd();
    const offsetDays = Number(request.query?.offsetDays || 0);
    const dt = new Date(`${baseDateStr}T00:00:00`);
    dt.setDate(dt.getDate() + offsetDays);

    const startSearch = toYmd(dt);
    const endDt = new Date(dt);
    endDt.setDate(endDt.getDate() + 45);
    const endSearch = toYmd(endDt);

    const holRows = await query(
      `SELECT DATE_FORMAT(date, '%Y-%m-%d') AS d, TRIM(holiname) AS holiname
       FROM holiday WHERE date BETWEEN ? AND ?`,
      [startSearch, endSearch]
    );
    const holMap = new Map(holRows.map(r => [r.d, r.holiname]));

    const skipped = [];
    for (let i = 0; i < 45; i++) {
      const ymd = toYmd(dt);
      const dow = dt.getDay(); // 0=Sun, 6=Sat
      if (dow === 0 || dow === 6) {
        skipped.push({ date: ymd, reason: dow === 0 ? 'วันอาทิตย์' : 'วันเสาร์' });
        dt.setDate(dt.getDate() + 1);
        continue;
      }
      if (holMap.has(ymd)) {
        skipped.push({ date: ymd, reason: holMap.get(ymd) });
        dt.setDate(dt.getDate() + 1);
        continue;
      }
      return { date: ymd, skipped };
    }
    return { date: toYmd(dt), skipped };
  });

  // Search LAB items from hi.lab (oapp.cln = '7' + labcode)
  fastify.get('/api/master/lab', async (request) => {
    const q = String(request.query?.q || '').trim();
    const params = [];
    let where = "WHERE labcode IS NOT NULL AND TRIM(labcode) != '' AND COALESCE(labname, '') NOT LIKE '%ยกเลิก%'";
    let orderBy = 'ORDER BY labcode ASC';
    if (q) {
      const qLow = q.toLowerCase();
      const like = `%${qLow}%`;
      const prefix = `${qLow}%`;
      const wordSp = `% ${qLow}%`;
      const wordParen = `%(${qLow}%`;
      where += ' AND (LOWER(TRIM(labcode)) LIKE ? OR LOWER(TRIM(labname)) LIKE ?)';
      params.push(like, like);
      orderBy = `ORDER BY
        CASE
          WHEN LOWER(TRIM(labname)) = ? OR LOWER(TRIM(labcode)) = ? THEN 0
          WHEN LOWER(TRIM(labname)) LIKE ? OR LOWER(TRIM(labcode)) LIKE ? THEN 1
          WHEN LOWER(TRIM(labname)) LIKE ? OR LOWER(TRIM(labname)) LIKE ? THEN 2
          ELSE 3
        END ASC,
        CHAR_LENGTH(TRIM(labname)) ASC,
        labcode ASC`;
      params.push(qLow, qLow, prefix, prefix, wordSp, wordParen);
    }
    const rows = await query(
      `SELECT TRIM(labcode) AS labcode, TRIM(labname) AS labname, labgroup, pricelab
       FROM lab
       ${where}
       ${orderBy}
       LIMIT 80`,
      params
    );
    return {
      items: rows.map(r => ({
        code: r.labcode,
        oappCln: `7${r.labcode}`.slice(0, 5),
        name: r.labname,
        labgroup: r.labgroup || '',
        price: r.pricelab || 0,
      })),
    };
  });

  // Lab Routine sets from hi.rtnlfu + hi.rtnlfudt AND hi.rtnl + hi.rtnldt joined with hi.lab
  fastify.get('/api/master/lab-routines', async () => {
    const loadRoutineSource = async (headTable, detailTable, orderSql) => {
      const rows = await query(
        `SELECT r.rtnno, TRIM(r.namertnl) AS namertnl,
                TRIM(d.labcode) AS labcode, TRIM(l.labname) AS labname,
                l.labgroup, l.pricelab
         FROM ${headTable} r
         INNER JOIN ${detailTable} d ON d.rtnno = r.rtnno
         INNER JOIN lab l ON l.labcode = d.labcode
         WHERE r.namertnl IS NOT NULL AND TRIM(r.namertnl) != ''
           AND d.labcode IS NOT NULL AND TRIM(d.labcode) != ''
           AND COALESCE(l.labname, '') NOT LIKE '%ยกเลิก%'
         ORDER BY ${orderSql}, d.id ASC`
      );
      const map = new Map();
      for (const r of rows) {
        const key = Number(r.rtnno);
        if (!map.has(key)) {
          map.set(key, {
            rtnno: key,
            name: r.namertnl,
            items: [],
            _seen: new Set(),
          });
        }
        const entry = map.get(key);
        if (!entry._seen.has(r.labcode)) {
          entry._seen.add(r.labcode);
          entry.items.push({
            code: r.labcode,
            oappCln: `7${r.labcode}`.slice(0, 5),
            name: r.labname,
            labgroup: r.labgroup || '',
            price: Number(r.pricelab || 0),
          });
        }
      }
      return Array.from(map.values()).map(({ _seen, ...rest }) => rest);
    };

    const [rtnlfu, rtnl] = await Promise.all([
      loadRoutineSource('rtnlfu', 'rtnlfudt', 'r.rtnno ASC'),
      loadRoutineSource('rtnl', 'rtnldt', 'r.rtnno ASC'),
    ]);

    return { rtnl, rtnlfu };
  });

  // Search XRAY items from hi.xray (oapp.cln = '8' + xrycode)
  fastify.get('/api/master/xray', async (request) => {
    const q = String(request.query?.q || '').trim();
    const params = [];
    let where = "WHERE xrycode IS NOT NULL AND TRIM(xrycode) != '' AND COALESCE(xryname, '') NOT LIKE '%ยกเลิก%'";
    let orderBy = "ORDER BY (chkshow = '1') DESC, xrycode ASC";
    if (q) {
      const qLow = q.toLowerCase();
      const like = `%${qLow}%`;
      const prefix = `${qLow}%`;
      const wordSp = `% ${qLow}%`;
      const wordParen = `%(${qLow}%`;
      where += ' AND (LOWER(TRIM(xrycode)) LIKE ? OR LOWER(TRIM(xryname)) LIKE ?)';
      params.push(like, like);
      orderBy = `ORDER BY
        CASE
          WHEN LOWER(TRIM(xryname)) = ? OR LOWER(TRIM(xrycode)) = ? THEN 0
          WHEN LOWER(TRIM(xryname)) LIKE ? OR LOWER(TRIM(xrycode)) LIKE ? THEN 1
          WHEN LOWER(TRIM(xryname)) LIKE ? OR LOWER(TRIM(xryname)) LIKE ? THEN 2
          ELSE 3
        END ASC,
        (chkshow = '1') DESC,
        CHAR_LENGTH(TRIM(xryname)) ASC,
        xrycode ASC`;
      params.push(qLow, qLow, prefix, prefix, wordSp, wordParen);
    }
    const rows = await query(
      `SELECT TRIM(xrycode) AS xrycode, TRIM(xryname) AS xryname, pricexry
       FROM xray
       ${where}
       ${orderBy}
       LIMIT 80`,
      params
    );
    return {
      items: rows.map(r => ({
        code: r.xrycode,
        oappCln: `8${r.xrycode}`.slice(0, 5),
        name: r.xryname,
        price: r.pricexry || 0,
      })),
    };
  });

  // Search Procedure items from hi.prcd (oapp.cln = '2' + codeprcd)
  fastify.get('/api/master/prcd', async (request) => {
    const q = String(request.query?.q || '').trim();
    const params = [];
    let where = "WHERE codeprcd IS NOT NULL AND TRIM(codeprcd) != '' AND LENGTH(TRIM(codeprcd)) <= 4";
    if (q) {
      where += ' AND (codeprcd LIKE ? OR nameprcd LIKE ? OR fullname LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    const rows = await query(
      `SELECT id, TRIM(codeprcd) AS codeprcd, TRIM(nameprcd) AS nameprcd, TRIM(fullname) AS fullname, priceprcd
       FROM prcd
       ${where}
       ORDER BY (chkshow = '1') DESC, codeprcd ASC
       LIMIT 80`,
      params
    );
    return {
      items: rows.map(r => ({
        id: r.id,
        code: r.codeprcd,
        oappCln: `2${r.codeprcd}`.slice(0, 5),
        name: r.nameprcd || r.fullname,
        fullname: r.fullname || r.nameprcd,
        price: r.priceprcd || 0,
      })),
    };
  });

  // Resolve a single dct code (5-char lcno, 4-char nurse+doctor, or 2-char dct)
  fastify.get('/api/master/resolve-dct', async (request) => {
    const code = String(request.query?.dct || '').trim();
    if (!code) return { code: '', displayText: '-', doctorName: '', nurseName: '' };

    if (code.length === 5) {
      const rows = await query('SELECT dct, lcno, fname, lname FROM dct WHERE BINARY lcno = ? LIMIT 1', [code]);
      if (rows[0]) {
        const docName = `${rows[0].fname || ''} ${rows[0].lname || ''}`.trim();
        return {
          code,
          type: 'lcno',
          doctorName: docName,
          nurseName: '',
          displayText: `${docName} (${code})`,
        };
      }
    } else if (code.length === 4) {
      const nCode = code.slice(0, 2);
      const dCode = code.slice(2, 4);
      const rows = await query('SELECT dct, lcno, fname, lname FROM dct WHERE BINARY dct IN (?, ?)', [nCode, dCode]);
      const nRow = rows.find(r => r.dct === nCode);
      const dRow = rows.find(r => r.dct === dCode);
      if (nRow || dRow) {
        const nurseShort = nRow ? String(nRow.fname || nRow.dct || '').trim() : '';
        const docShort = dRow ? String(dRow.fname || dRow.dct || '').trim() : '';
        const nurseName = nRow ? `${nRow.fname || ''} ${nRow.lname || ''}`.trim() : '';
        const docName = dRow ? `${dRow.fname || ''} ${dRow.lname || ''}`.trim() : '';
        let displayText = code;
        if (nurseShort && docShort) {
          displayText = nurseShort === docShort ? nurseShort : `${nurseShort} / ${docShort}`;
        } else if (nurseShort) displayText = nurseShort;
        else if (docShort) displayText = docShort;
        return {
          code,
          type: 'nurse_doctor',
          doctorName: docName,
          nurseName,
          displayText,
        };
      }
      // Fallback: 4-char lcno
      const lcRows = await query('SELECT dct, lcno, fname, lname FROM dct WHERE BINARY lcno = ? LIMIT 1', [code]);
      if (lcRows[0]) {
        const docName = `${lcRows[0].fname || ''} ${lcRows[0].lname || ''}`.trim();
        return {
          code,
          type: 'lcno',
          doctorName: docName,
          nurseName: '',
          displayText: `${docName} (${code})`,
        };
      }
    } else if (code.length === 3) {
      // 3-char code (e.g. truncated nurse+doctor like 'fi4'): resolve first 2 chars from hi.dct
      const prefix2 = code.slice(0, 2);
      const rows = await query('SELECT dct, lcno, fname, lname FROM dct WHERE BINARY dct = ? LIMIT 1', [prefix2]);
      if (rows[0]) {
        const name = `${rows[0].fname || ''} ${rows[0].lname || ''}`.trim();
        return {
          code,
          type: 'dct_prefix',
          doctorName: '',
          nurseName: name,
          displayText: `${name} (${code})`,
        };
      }
    } else if (code.length === 2) {
      const rows = await query('SELECT dct, lcno, fname, lname FROM dct WHERE BINARY dct = ? LIMIT 1', [code]);
      if (rows[0]) {
        const name = `${rows[0].fname || ''} ${rows[0].lname || ''}`.trim();
        return {
          code,
          type: 'dct',
          doctorName: name,
          nurseName: '',
          displayText: `${name} (${code})`,
        };
      }
    }

    return { code, type: 'raw', doctorName: code, nurseName: '', displayText: code };
  });

  // Hospital info from hi.setup
  fastify.get('/api/master/hospital', async () => {
    const rows = await query('SELECT hcode, hi_hsp_nm, hi_chw_nm, addr, tel FROM setup LIMIT 1');
    return { hospital: rows[0] || null };
  });
}
