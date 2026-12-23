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
  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function zip(files) {   // files: [{ name, data: Uint8Array }]，不压缩（store）
    const enc = new TextEncoder();
    const parts = [], central = [];
    let offset = 0;
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name);
      const crc = crc32(f.data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(6, 0x0800, true);          // 名字用 UTF-8
      local.setUint16(8, 0, true);               // 不压缩
      local.setUint16(10, dosTime, true);
      local.setUint16(12, dosDate, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, f.data.length, true);
      local.setUint32(22, f.data.length, true);
      local.setUint16(26, name.length, true);
      local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), name, f.data);

      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, dosTime, true);
      cen.setUint16(14, dosDate, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, f.data.length, true);
      cen.setUint32(24, f.data.length, true);
      cen.setUint16(28, name.length, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), name);
      offset += 30 + name.length + f.data.length;
    }
    const cenSize = central.reduce((s, p) => s + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cenSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)],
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
  const xmlEsc = (s) => String(s)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colName = (i) => { let s = ''; i += 1; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

  function sheetXml(sh) {
    const money = new Set(sh.moneyCols || []);
    const rows = sh.rows.map((row, r) => `<row r="${r + 1}">` + row.map((val, c) => {
      if (val === null || val === undefined || val === '') return '';
      const ref = colName(c) + (r + 1);
      if (typeof val === 'number' && isFinite(val)) {
        const s = r === 0 ? 1 : money.has(c) ? 2 : 0;
        return `<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${val}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr"${r === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlEsc(val)}</t></is></c>`;
    }).join('') + '</row>').join('');
    const cols = sh.widths ? '<cols>' + sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
      + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      + cols + `<sheetData>${rows}</sheetData></worksheet>`;
  }

  function write(sheets) {
    const enc = new TextEncoder();
    const f = (name, s) => ({ name, data: enc.encode(s) });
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
      ...sheets.map((s, i) => f(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s))),
    ]);
  }

  // 读 Excel：每一页变成表格（文字和数字）
  async function read(buf) {
    const files = await unzip(buf);
    const dec = new TextDecoder();
    const parse = (name) => files[name] ? new DOMParser().parseFromString(dec.decode(files[name]), 'application/xml') : null;
    const kids = (el, tag) => Array.from(el.getElementsByTagNameNS('*', tag));
    const text = (el) => kids(el, 't').map((t) => t.textContent).join('');

    const shared = [];
    const ss = parse('xl/sharedStrings.xml');
    if (ss) kids(ss.documentElement, 'si').forEach((si) => shared.push(text(si)));

    const wb = parse('xl/workbook.xml');
    const rels = parse('xl/_rels/workbook.xml.rels');
    if (!wb || !rels) throw new Error('这不是 Excel 文件');
    const target = {};
    kids(rels.documentElement, 'Relationship').forEach((r) => { target[r.getAttribute('Id')] = r.getAttribute('Target'); });

    const out = {};
    for (const s of kids(wb.documentElement, 'sheet')) {
      const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let path = target[rid] || '';
      path = path.startsWith('/') ? path.slice(1) : 'xl/' + path;
      const doc = parse(path);
      if (!doc) continue;
      out[s.getAttribute('name')] = kids(doc.documentElement, 'row').map((row) => {
        const cells = [];
        kids(row, 'c').forEach((c) => {
          const ref = c.getAttribute('r') || '';
          const letters = ref.replace(/\d+/g, '');
          let col = 0;
          for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64);
          const t = c.getAttribute('t');
          const vEl = kids(c, 'v')[0];
          let val;
          if (t === 's') val = shared[Number(vEl && vEl.textContent)];
          else if (t === 'inlineStr') val = text(c);
          else if (t === 'str') val = vEl ? vEl.textContent : '';
          else val = vEl ? Number(vEl.textContent) : '';
          cells[(col || cells.length + 1) - 1] = val;
        });
        return cells;
      });
    }
    return out;
  }

  return { write, read };
})();
