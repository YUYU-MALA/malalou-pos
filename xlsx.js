// =============================================
//  麻辣楼 POS：做 Excel 文件（.xlsx）和读 Excel 文件
//  不用上网、不用别人的程序库。
//  XLSX.write([{ name, rows, hidden, widths, moneyCols }]) → Blob
//  XLSX.read(arrayBuffer) → { 页名: [[格子, 格子…], …] }
// =============================================

const XLSX = (() => {
  // ---------- 压缩包（.xlsx 其实是一个 zip） ----------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  // 加上一段资料，接着算 CRC（zip 要用的检查码）
  function crcUpdate(c, bytes) {
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return c;
  }
  const pause = () => new Promise((r) => setTimeout(r, 0));   // 让画面喘口气（做备份时不会卡住）

  // 把一个文件（一段一段的文字）压缩起来。一边做一边压缩，不用把整个文件放在记忆体里。
  async function packFile(parts) {
    const enc = new TextEncoder();
    let crc = 0xffffffff, size = 0, n = 0;
    const canZip = typeof CompressionStream !== 'undefined';
    const raw = [];
    let writer = null, out = null;
    if (canZip) {
      const cs = new CompressionStream('deflate-raw');
      writer = cs.writable.getWriter();
      out = new Response(cs.readable).arrayBuffer();
    }
    for (const s of parts) {
      const b = enc.encode(s);
      crc = crcUpdate(crc, b);
      size += b.length;
      if (canZip) await writer.write(b); else raw.push(b);
      if (++n % 20 === 0) await pause();
    }
    let body;
    if (canZip) { await writer.close(); body = new Uint8Array(await out); }
    else { body = new Uint8Array(size); let p = 0; for (const b of raw) { body.set(b, p); p += b.length; } }
    return { crc: (crc ^ 0xffffffff) >>> 0, size, body, method: canZip ? 8 : 0 };
  }

  async function zip(files) {   // files: [{ name, parts: 一段一段的文字 }]
    const enc = new TextEncoder();
    const out = [], central = [];
    let offset = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name);
      const { crc, size, body, method } = await packFile(f.parts);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);          // 名字用 UTF-8
      local.setUint16(8, method, true);          // 8 = 压缩，0 = 不压缩
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, body.length, true);
      local.setUint32(22, size, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      out.push(new Uint8Array(local.buffer), name, body);

      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, method, true);
      cen.setUint16(12, dosTime, true);
      cen.setUint16(14, dosDate, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, body.length, true);
      cen.setUint32(24, size, true);
      cen.setUint16(28, name.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + body.length;
    }
    const cenSize = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cenSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...out, ...central, new Uint8Array(end.buffer)],
      { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  async function unzip(buf) {   // → { 文件名: Uint8Array }
    const v = new DataView(buf);
    let e = buf.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('这不是 Excel 文件');
    const count = v.getUint16(e + 10, true);
    let p = v.getUint32(e + 16, true);
    const dec = new TextDecoder();
    const out = {};
    for (let i = 0; i < count; i++) {
      const method = v.getUint16(p + 10, true);
      const csize = v.getUint32(p + 20, true);
      const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
      const lofs = v.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
      const start = lofs + 30 + v.getUint16(lofs + 26, true) + v.getUint16(lofs + 28, true);
      const raw = new Uint8Array(buf, start, csize);
      if (method === 0) out[name] = raw;
      else if (method === 8) {   // Excel 存过的文件会压缩，用浏览器自带的解压
        const ds = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        out[name] = new Uint8Array(await new Response(ds).arrayBuffer());
      }
      p += 46 + nlen + xlen + clen;
    }
    return out;
  }

  // ---------- Excel 的内容 ----------
  // 属性里（例如页名）要换掉 " ；格子里的字只要换 & < >（不换 " 文件会小很多）
  const BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f&<>]/;
  const textEsc = (s) => (BAD.test(s) ? s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : s);
  const xmlEsc = (s) => textEsc(String(s)).replace(/"/g, '&quot;');
  const colName = (i) => { let s = ''; i += 1; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const COLS = Array.from({ length: 60 }, (_, i) => colName(i));   // 先准备好 A、B、C…

  // 一页的内容，一段一段给（每 500 行一段）
  function* sheetParts(sh) {
    const money = new Set(sh.moneyCols || []);
    const cols = sh.widths ? '<cols>' + sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
    yield '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      + cols + '<sheetData>';
    let buf = [];
    const rows = sh.rows;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r], rn = r + 1;
      let s = `<row r="${rn}">`;
      for (let c = 0; c < row.length; c++) {
        const val = row[c];
        if (val === null || val === undefined || val === '') continue;
        const ref = (COLS[c] || colName(c)) + rn;
        if (typeof val === 'number' && isFinite(val)) {
          const st = r === 0 ? 1 : money.has(c) ? 2 : 0;
          s += `<c r="${ref}"${st ? ` s="${st}"` : ''}><v>${val}</v></c>`;
        } else {
          s += `<c r="${ref}" t="inlineStr"${r === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${textEsc(String(val))}</t></is></c>`;
        }
      }
      buf.push(s + '</row>');
      if (buf.length >= 500) { yield buf.join(''); buf = []; }
    }
    if (buf.length) yield buf.join('');
    yield '</sheetData></worksheet>';
  }

  async function write(sheets) {
    const f = (name, s) => ({ name, parts: [s] });
    const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    return zip([
      f('[Content_Types].xml', head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        + '<Default Extension="xml" ContentType="application/xml"/>'
        + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
        + '</Types>'),
      f('_rels/.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
      f('xl/workbook.xml', head + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
        + sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')
        + '</sheets></workbook>'),
      f('xl/_rels/workbook.xml.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
        + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
        + '</Relationships>'),
      // 样式：0 普通，1 粗体（标题），2 两位小数（钱）
      f('xl/styles.xml', head + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
        + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
        + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        + '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
        + '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>'
        + '</styleSheet>'),
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, parts: sheetParts(s) })),
    ]);
  }

  // ---------- 读 Excel ----------
  // 不用 DOMParser（很大的文件会很慢、很吃记忆体），直接用文字比对把格子找出来。
  const unEsc = (s) => s.replace(/&(lt|gt|quot|apos|amp|#x[0-9a-fA-F]+|#\d+);/g, (m, e) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : e === 'amp' ? '&'
      : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
  const attr = (tag, name) => { const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"')); return m ? m[1] : null; };
  // 一个格子里全部 <t> 的字连起来（Excel 的“多种格式文字”会分成几段）
  const allT = (xml) => { let s = ''; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g; let m; while ((m = re.exec(xml))) s += m[1] ? unEsc(m[1]) : ''; return s; };

  function parseSheet(xml, shared) {
    const rows = [];
    const rowRe = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g;
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let rm;
    while ((rm = rowRe.exec(xml))) {
      const cells = [];
      const inner = rm[1] || '';
      let cm;
      cellRe.lastIndex = 0;
      while ((cm = cellRe.exec(inner))) {
        const tag = cm[1], body = cm[2] || '';
        const ref = attr(tag, 'r') || '';
        let col = 0;
        for (const ch of ref.replace(/\d+/g, '')) col = col * 26 + (ch.charCodeAt(0) - 64);
        const t = attr(tag, 't');
        const vm = body.match(/<v>([\s\S]*?)<\/v>/);
        const v = vm ? unEsc(vm[1]) : null;
        let val;
        if (t === 's') val = shared[Number(v)];
        else if (t === 'inlineStr') val = allT(body);
        else if (t === 'str') val = v == null ? '' : v;
        else val = v == null ? '' : Number(v);
        cells[(col || cells.length + 1) - 1] = val;
      }
      rows.push(cells);
    }
    return rows;
  }

  // 读 Excel：每一页变成表格（文字和数字）。only：只要哪几页（例如 ['备份资料']），不写就全部。
  async function read(buf, only) {
    const files = await unzip(buf);
    const dec = new TextDecoder();
    const txt = (name) => (files[name] ? dec.decode(files[name]) : null);

    const wb = txt('xl/workbook.xml');
    const rels = txt('xl/_rels/workbook.xml.rels');
    if (!wb || !rels) throw new Error('这不是 Excel 文件');
    const target = {};
    (rels.match(/<Relationship\b[^>]*>/g) || []).forEach((r) => { target[attr(r, 'Id')] = attr(r, 'Target'); });

    let shared = null;
    const getShared = () => {
      if (shared) return shared;
      shared = [];
      const ss = txt('xl/sharedStrings.xml');
      if (ss) { const re = /<si>([\s\S]*?)<\/si>|<si\/>/g; let m; while ((m = re.exec(ss))) shared.push(m[1] ? allT(m[1]) : ''); }
      return shared;
    };

    const out = {};
    for (const s of wb.match(/<sheet\b[^>]*>/g) || []) {
      const name = unEsc(attr(s, 'name') || '');
      if (only && !only.includes(name)) continue;
      const rid = attr(s, 'r:id');
      let path = target[rid] || '';
      path = path.startsWith('/') ? path.slice(1) : 'xl/' + path;
      const xml = txt(path);
      if (!xml) continue;
      out[name] = parseSheet(xml, xml.includes('t="s"') ? getShared() : []);
    }
    return out;
  }

  return { write, read };
})();
