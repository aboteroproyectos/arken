/* ARKEN PAY · informes en Excel (.xlsx) y para imprimir o guardar en PDF.
 *
 * Un informe es { nombre, titulo, detalle, horizontal, hojas: [{ nombre, columnas, filas, total }] }.
 * Columna: { titulo, valor (llave o función), tipo: 'texto'|'dinero'|'fecha'|'entero'|'tasa', suma }.
 * El dinero llega en centavos. En el Excel los valores son números y fechas de verdad, no textos: se
 * pueden sumar y filtrar. Sin librerías: un .xlsx es un .zip con archivos XML.
 */
(function (raiz, fabrica) {
  const X = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = X;
  else raiz.ArkenPayExporta = X;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const xml = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const valorDe = (c, f) => (typeof c.valor === 'function' ? c.valor(f) : f[c.valor]);
  const vacio = (v) => v === null || v === undefined || v === '';

  /* --- .zip sin compresión --- */
  const TABLA = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(b) {
    let c = 0xffffffff;
    for (const x of b) c = TABLA[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function zip(archivos) {
    const partes = [];
    const indice = [];
    let pos = 0;
    const cab = (firma, n) => {
      const d = new DataView(new ArrayBuffer(n));
      d.setUint32(0, firma, true);
      return d;
    };
    for (const [nombre, texto] of archivos) {
      const n = new TextEncoder().encode(nombre);
      const b = new TextEncoder().encode(texto);
      const crc = crc32(b);
      const comun = (d, o) => {
        d.setUint16(o, 20, true); // versión
        d.setUint16(o + 2, 0x0800, true); // nombres en UTF-8
        d.setUint32(o + 6, 0x5a210000, true); // fecha fija: el mismo informe da el mismo archivo
        d.setUint32(o + 10, crc, true);
        d.setUint32(o + 14, b.length, true);
        d.setUint32(o + 18, b.length, true);
        d.setUint16(o + 22, n.length, true);
      };
      const l = cab(0x04034b50, 30);
      comun(l, 4);
      const c = cab(0x02014b50, 46);
      c.setUint16(4, 20, true);
      comun(c, 6);
      c.setUint32(42, pos, true);
      partes.push(new Uint8Array(l.buffer), n, b);
      indice.push(new Uint8Array(c.buffer), n);
      pos += 30 + n.length + b.length;
    }
    const fin = cab(0x06054b50, 22);
    fin.setUint16(8, archivos.length, true);
    fin.setUint16(10, archivos.length, true);
    fin.setUint32(12, indice.reduce((s, x) => s + x.length, 0), true);
    fin.setUint32(16, pos, true);
    const todo = [...partes, ...indice, new Uint8Array(fin.buffer)];
    const out = new Uint8Array(todo.reduce((s, x) => s + x.length, 0));
    let i = 0;
    for (const x of todo) {
      out.set(x, i);
      i += x.length;
    }
    return out;
  }

  /* --- hojas --- */
  const letra = (i) => (i >= 26 ? letra(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
  const serial = (f) => Math.round((Date.UTC(+f.slice(0, 4), +f.slice(5, 7) - 1, +f.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000);
  // Estilos: 0 normal, 1 título, 2 encabezado, 3 dinero, 4 fecha, 5 tasa, 6 total texto, 7 total dinero, 8 detalle
  const ESTILO = { dinero: 3, fecha: 4, tasa: 5 };
  const texto = (ref, v, s) => `<c r="${ref}"${s ? ` s="${s}"` : ''} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  function celda(ref, c, v) {
    if (vacio(v)) return '';
    const s = ESTILO[c.tipo] || 0;
    if (c.tipo === 'dinero') return `<c r="${ref}" s="${s}"><v>${v / 100}</v></c>`;
    if (c.tipo === 'fecha' && /^\d{4}-\d{2}-\d{2}/.test(v)) return `<c r="${ref}" s="${s}"><v>${serial(v)}</v></c>`;
    if ((c.tipo === 'tasa' || c.tipo === 'entero') && Number.isFinite(Number(v))) return `<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${Number(v)}</v></c>`;
    return texto(ref, v);
  }
  function hoja(h, informe) {
    const cols = h.columnas;
    const filas = [];
    let n = 0;
    const poner = (celdas) => filas.push(`<row r="${++n}">${celdas.join('')}</row>`);
    poner([texto('A1', informe.titulo, 1)]);
    poner([texto('A2', informe.detalle || '', 8)]);
    n++;
    const cab = n + 1;
    poner(cols.map((c, i) => texto(letra(i) + cab, c.titulo, 2)));
    for (const f of h.filas) {
      const r = n + 1;
      poner(cols.map((c, i) => celda(letra(i) + r, c, valorDe(c, f))));
    }
    const ultima = n;
    if (h.total !== false && h.filas.length && cols.some((c) => c.suma)) {
      const r = n + 1;
      poner(
        cols.map((c, i) => {
          const L = letra(i);
          if (c.suma) return `<c r="${L}${r}" s="7"><f>SUBTOTAL(109,${L}${cab + 1}:${L}${ultima})</f><v>${h.filas.reduce((s, f) => s + (valorDe(c, f) || 0), 0) / 100}</v></c>`;
          return texto(L + r, i ? '' : 'Total', 6);
        }),
      );
    }
    const ancho = (c, i) => {
      const largo = Math.max(c.titulo.length + 2, ...h.filas.slice(0, 300).map((f) => (c.tipo === 'dinero' ? 16 : String(valorDe(c, f) ?? '').length + 1)));
      return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(48, Math.max(9, largo))}" customWidth="1"/>`;
    };
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${cab}" topLeftCell="A${cab + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.map(ancho).join('')}</cols><sheetData>${filas.join('')}</sheetData>${h.filas.length ? `<autoFilter ref="A${cab}:${letra(cols.length - 1)}${ultima}"/>` : ''}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="1" orientation="${cols.length > 7 ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }
  const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd"/><numFmt numFmtId="166" formatCode="0.0##"/></numFmts><fonts count="5"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF767C83"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF24272B"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3EDE1"/></patternFill></fill></fills><borders count="2"><border/><border><top style="thin"><color rgb="FFA98B54"/></top></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9"><xf/><xf fontId="1" applyFont="1"/><xf fontId="2" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="165" applyNumberFormat="1"/><xf numFmtId="166" applyNumberFormat="1"/><xf fontId="3" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="3" fillId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/><xf fontId="4" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

  function xlsx(informe) {
    const usados = new Set();
    const nombres = informe.hojas.map((h, i) => {
      let n = String(h.nombre || `Hoja ${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31);
      if (usados.has(n)) n = n.slice(0, 27) + ` (${i + 1})`;
      usados.add(n);
      return n;
    });
    const N = nombres.length;
    return zip([
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${nombres.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${nombres.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${nombres.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${N + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', ESTILOS],
      ...informe.hojas.map((h, i) => [`xl/worksheets/sheet${i + 1}.xml`, hoja(h, informe)]),
    ]);
  }

  /** El mismo informe como página para imprimir o guardar en PDF. pesos(centavos) da el texto del dinero. */
  function html(informe, { pesos, logo = '', pie = '' }) {
    const mostrar = (c, v) => (vacio(v) ? '' : c.tipo === 'dinero' ? pesos(v) : c.tipo === 'tasa' ? String(v).replace('.', ',') : v);
    const der = (c) => (['dinero', 'tasa', 'entero'].includes(c.tipo) ? ' class="d"' : c.tipo === 'fecha' || c.junto ? ' class="j"' : '');
    return `<header class="inf-cab">${logo ? `<img src="${xml(logo)}" alt="">` : ''}<div><h1>${xml(informe.titulo)}</h1><p>${xml(informe.detalle || '')}</p></div></header>${informe.hojas
      .map((h) => {
        const cols = h.columnas.filter((c) => !c.soloExcel);
        return `${informe.hojas.length > 1 ? `<h2>${xml(h.nombre)}</h2>` : ''}<table><thead><tr>${cols.map((c) => `<th${der(c)}>${xml(c.titulo)}</th>`).join('')}</tr></thead><tbody>${h.filas.map((f) => `<tr>${cols.map((c) => `<td${der(c)}>${xml(mostrar(c, valorDe(c, f)))}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${cols.length}">Sin datos.</td></tr>`}</tbody>${
          h.total !== false && h.filas.length && cols.some((c) => c.suma) ? `<tfoot><tr>${cols.map((c, i) => `<td${der(c)}>${c.suma ? xml(pesos(h.filas.reduce((s, f) => s + (valorDe(c, f) || 0), 0))) : i ? '' : 'Total'}</td>`).join('')}</tr></tfoot>` : ''
        }</table>`;
      })
      .join('')}<footer class="inf-pie">${xml(pie)}</footer>`;
  }

  return { xlsx, html, zip };
});
