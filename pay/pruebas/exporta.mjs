// ARKEN PAY · informes en Excel y para imprimir: el libro se abre, los valores son números y
// nada de lo escrito por el usuario se vuelve fórmula ni HTML.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const I = createRequire(import.meta.url)('../nucleo/arken-pay-exporta.js');

const informe = (filas) => ({
  titulo: 'Libro de prueba', nombre: 'prueba', detalle: 'Enero a marzo',
  hojas: [{ nombre: 'Facturas/2026', filas, columnas: [
    { titulo: 'Cliente', valor: 'cliente' }, { titulo: 'Fecha', valor: 'fecha', tipo: 'fecha' }, { titulo: 'Total', valor: 'total', tipo: 'dinero', suma: true }, { titulo: 'CUFE', valor: 'cufe', soloExcel: true },
  ] }],
});
const FILAS = [{ cliente: '=HYPERLINK("x")', fecha: '2026-01-15', total: 1190000050, cufe: 'abc' }, { cliente: '<b>Año & Cía</b>', fecha: '2026-02-01', total: -50, cufe: '' }];
/** Lee un .zip sin compresión, como los que hace el programa. */
function abrirZip(b) {
  const v = Buffer.from(b);
  const out = {};
  for (let i = 0; v.readUInt32LE(i) === 0x04034b50; ) {
    const [tam, ln, le] = [v.readUInt32LE(i + 18), v.readUInt16LE(i + 26), v.readUInt16LE(i + 28)];
    assert.equal(v.readUInt16LE(i + 8), 0, 'sin comprimir');
    const ini = i + 30 + ln + le;
    out[v.toString('utf8', i + 30, i + 30 + ln)] = v.toString('utf8', ini, ini + tam);
    i = ini + tam;
  }
  return out;
}

test('Excel: partes completas, dinero y fechas como números, total con fórmula', () => {
  const z = abrirZip(I.xlsx(informe(FILAS)));
  for (const p of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']) assert.ok(z[p], p);
  const h = z['xl/worksheets/sheet1.xml'];
  assert.match(h, /<v>11900000\.5<\/v>/);
  assert.match(h, /<v>46037<\/v>/, '15 de enero de 2026');
  assert.match(h, /<f>SUBTOTAL\(109,C5:C6\)<\/f><v>11900000<\/v>/);
  assert.match(h, /t="inlineStr"><is><t[^>]*>=HYPERLINK/, 'un texto que empieza por = queda como texto');
  assert.doesNotMatch(z['xl/workbook.xml'], /name="Facturas\/2026"/, 'los nombres de hoja no llevan /');
});

test('Un informe sin filas también sale', () => {
  assert.match(abrirZip(I.xlsx(informe([])))['xl/worksheets/sheet1.xml'], /Libro de prueba/);
  assert.match(I.html(informe([]), { pesos: String }), /Libro de prueba/);
});

test('Para imprimir: el texto del usuario no es HTML y el CUFE queda solo en Excel', () => {
  const h = I.html(informe(FILAS), { pesos: (c) => '$' + c / 100, pie: 'Generado por <x>' });
  assert.match(h, /&lt;b&gt;Año &amp; Cía/);
  assert.doesNotMatch(h, /CUFE|<x>/);
  assert.match(h, /<tfoot>[\s\S]*\$11900000/);
});
