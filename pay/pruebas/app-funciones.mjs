// ARKEN PAY · segunda prueba de la interfaz, sobre la base de muestra de dos empresas: notas,
// registros anulados, pago repetido, conciliación, cierre de mes, tarifas por fecha y municipio,
// moneda extranjera, exportación y bloqueo de pantalla. Todo con clics y teclado reales.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { crearMuestra, CLAVE } from './muestra.mjs';
import { URL_APP, pagina, paso, llenar, modal, aceptar, limpiarAviso, ir, ingresar, errores, correr } from './navegador.mjs';
const N = createRequire(import.meta.url)('../nucleo/arken-pay-nucleo.js');

const estado = async () => N.reconstruirTolerante(await pagina.evaluate(() => JSON.parse(localStorage.getItem('arken-pay-demo-eventos'))));
const factura = (e, n) => Object.values(e.facturas).find((f) => f.consecutivo === n);
const entrar = async (u) => {
  if (await pagina.locator('#btnSalir').count()) await pagina.click('#btnSalir');
  await ingresar(u, CLAVE);
  await pagina.waitForSelector('#stage .page-head');
};
const rechazado = async (re) => {
  await pagina.click(`${modal} [data-ok]`);
  await pagina.waitForSelector('.toast.bad');
  assert.match(await pagina.textContent('.toast.bad'), re);
  await limpiarAviso();
};
const abrirFactura = async (n) => {
  await ir('facturas');
  await pagina.locator('#tablaFacturas tbody tr', { has: pagina.locator('td:first-child', { hasText: new RegExp(`^\\s*${n}\\b`) }) }).first().click();
  await pagina.waitForSelector(modal);
};
const valorDe = (k) => pagina.inputValue(`${modal} [name=${k}]`);
const cerrar = () => pagina.locator(`${modal} [data-cerrar]`).last().click();

await correr(async () => {
  const muestra = await crearMuestra();
  await pagina.clock.install();
  await pagina.goto(URL_APP);
  await pagina.evaluate((e) => localStorage.setItem('arken-pay-demo-eventos', JSON.stringify(e)), muestra);
  await pagina.reload();
  let e = await estado();
  const hoy = N.hoyColombia();
  const vivas = Object.values(e.facturas).filter((f) => N.totalesFactura(f).saldoExigible > 0);
  const deUno = vivas.filter((f) => f.empresaId === 'emp1');
  const pagadas = Object.values(e.facturas).filter((f) => f.aplicaciones.length && f.empresaId === 'emp1');
  assert.ok(deUno.length >= 3 && pagadas.length >= 2);

  paso('Dos empresas: la elegida arriba filtra todo');
  await entrar('factura');
  await ir('facturas');
  const todas = await pagina.locator('#tablaFacturas tbody tr').count();
  const selEmpresa = pagina.locator('.top-ctx select');
  await selEmpresa.selectOption('emp2');
  await ir('facturas');
  const soloDos = await pagina.locator('#tablaFacturas tbody tr').count();
  assert.ok(soloDos > 0 && soloDos < todas);
  assert.doesNotMatch(await pagina.textContent('#tablaFacturas tbody'), /\bFE\d/);
  await selEmpresa.selectOption('');

  paso('Nota crédito de descuento sobre una factura ya pagada: queda saldo a favor');
  const pag = pagadas[pagadas.length - 1];
  await abrirFactura(pag.consecutivo);
  await pagina.click(`${modal} [data-a=nota]`);
  await llenar(modal, { prefijo: 'NC', numero: '1', cude: 'e'.repeat(96), fecha: hoy, concepto: '3', valor: '1.190.000', iva: '190.000', descripcion: 'Descuento acordado' });
  await pagina.dispatchEvent(`${modal} [name=valor]`, 'change');
  assert.match(await pagina.textContent('#notaEfecto'), /saldo a favor del cliente/);
  await aceptar();
  e = await estado();
  assert.equal(N.totalesFactura(factura(e, pag.consecutivo)).saldo >= 0, true);
  assert.ok(N.saldoFavorDisponible(e, pag.clienteId, '', 'emp1') > 0);

  paso('Factura en dólares: exige la TRM y guarda el valor original');
  await ir('facturas');
  await pagina.click('#nuevaFactura');
  await llenar(modal, { clienteId: 'cli2' });
  await llenar(modal, { empresaId: 'emp1' });
  await llenar(modal, { numero: '900', cufe: '9'.repeat(96), fechaEmision: hoy, fechaVencimiento: N.sumarDias(hoy, 30), moneda: 'USD' });
  await pagina.fill(`${modal} #itemsTabla [data-k=descripcion]`, 'Consultoría');
  await pagina.fill(`${modal} #itemsTabla [data-k=valorUnitario]`, '1.000');
  await pagina.dispatchEvent(`${modal} #itemsTabla [data-k=valorUnitario]`, 'change');
  await rechazado(/TRM/);
  await llenar(modal, { trm: '4.000,50' });
  await pagina.dispatchEvent(`${modal} [name=trm]`, 'change');
  await aceptar();
  const usd = factura(await estado(), 'FE900');
  assert.equal(usd.total, 476_059_500, '1.190 dólares a 4.000,50');
  assert.equal(usd.valorMoneda.total, 119000);

  paso('Pago repetido: avisa, y solo lo guarda si se confirma');
  await entrar('tesoro');
  const [f1] = deUno.filter((f) => f.clienteId === 'cli2');
  const pagar = async (valor, referencia) => {
    await ir('recaudos');
    await pagina.click('#nuevoRecaudo');
    await llenar(modal, { clienteId: 'cli2' });
    await llenar(modal, { empresaId: 'emp1' });
    await llenar(modal, { valor, cuenta: 'Bancolombia 1234', referencia, fecha: hoy });
    await pagina.click('#sugerirApl');
  };
  assert.ok(f1);
  await pagar('1.000.000', '');
  await aceptar();
  await pagar('1.000.000', '');
  await pagina.click(`${modal} [data-ok]`);
  await pagina.waitForFunction(() => /Ya hay un pago/.test(document.body.innerText));
  const antes = Object.keys((await estado()).recaudos).length;
  await pagina.locator('.velo:last-of-type .modal button', { hasText: /otro pago|S[ií]/ }).click();
  await pagina.waitForFunction(() => !document.querySelector('.velo'));
  assert.equal(Object.keys((await estado()).recaudos).length, antes + 1);

  paso('Conciliación: extracto con títulos en otro orden y una consignación que junta dos pagos');
  await ir('conciliacion');
  const dmy = hoy.split('-').reverse().join('/');
  const csv = `Descripción;Crédito;Fecha;Referencia\nANTICIPO ROBLE;"15.000.000,00";${dmy};ANT-1\nCONSIGNACION;"2.000.000,00";${dmy};777\nRARO;abc;${dmy};1\n`;
  await pagina.setInputFiles('#extracto', { name: 'extracto.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await pagina.fill(`${modal} [name=texto]`, 'Bancolombia 1234');
  await pagina.click(`${modal} [data-si]`);
  await pagina.waitForSelector('text=Conciliar juntos');
  await limpiarAviso();
  await pagina.click('text=Conciliar juntos');
  await pagina.waitForSelector('text=Conciliar juntos', { state: 'detached' });
  await pagina.locator('[data-conc]').first().click();
  await pagina.waitForFunction(() => /Créditos del extracto sin recaudo \(0\)/.test(document.querySelector('#stage').innerText));
  assert.equal(Object.values((await estado()).recaudos).filter((r) => r.conciliado).length, 3);

  paso('Aprobador: anula un registro mal digitado y luego una factura con nota de concepto 2');
  await entrar('aprueba');
  await abrirFactura('FE900');
  await pagina.click(`${modal} [data-a=anular]`);
  await llenar(modal, { motivo: 'Se digitó con otro cliente' });
  await aceptar();
  e = await estado();
  assert.equal(factura(e, 'FE900'), undefined);
  await abrirFactura(f1.consecutivo);
  await pagina.click(`${modal} [data-a=nota]`);
  await llenar(modal, { prefijo: 'NC', numero: '2', cude: '7'.repeat(96), fecha: hoy, concepto: '2', descripcion: 'Anulación' });
  assert.equal(N.aCentavos(await valorDe('valor')), f1.total, 'propone el valor completo');
  await pagina.click(`${modal} [data-ok]`);
  await pagina.locator('.velo:last-of-type .modal button', { hasText: /^Anular/ }).click();
  await pagina.waitForFunction(() => !document.querySelector('.velo'));
  assert.equal(factura(await estado(), f1.consecutivo).anulada, true);

  paso('Cierre de mes: después no entra nada con esa fecha');
  await ir('configuracion');
  await pagina.click('#cerrarPeriodo');
  const mes = await valorDe('periodo');
  assert.ok(await pagina.textContent('#mesPend'));
  await aceptar();
  assert.ok((await pagina.textContent('#stage')).includes(mes));
  await entrar('tesoro');
  await pagar('500.000', 'X1');
  await llenar(modal, { fecha: `${mes}-20` });
  await rechazado(/cerrado/);
  await pagina.keyboard.press('Escape');
  await pagina.locator('.velo:last-of-type .modal button', { hasText: /Descartar|Salir|Cerrar sin/ }).click();

  paso('Administrador: UVT, ReteICA por municipio, ReteIVA y concepto de retención por fecha');
  await entrar('gerente');
  await ir('configuracion');
  const anio = Number(hoy.slice(0, 4)) + 1;
  await pagina.click('#nuevaUvt');
  await llenar(modal, { anio, valor: '55.673', fuente: 'Prueba' });
  await aceptar();
  await pagina.click('#nuevoIca');
  await llenar(modal, { empresaId: 'emp1', municipio: 'Medellín', tarifa: '8', baseUvt: '15', desde: '2026-01-01', fuente: 'Prueba' });
  await aceptar();
  await pagina.click('#nuevoReteIva');
  await llenar(modal, { desde: `${anio}-01-01`, tarifa: '20', fuente: 'Prueba' });
  await aceptar();
  await pagina.click('#nuevoConcepto');
  await llenar(modal, { codigo: 'PRUEBA', nombre: 'Concepto de prueba', tarifa: '3,5', baseUvt: '10', desde: '2026-01-01', fuente: 'Prueba' });
  await aceptar();
  e = await estado();
  const sug = (fecha, municipio) => N.sugerirRetenciones(e, { clienteId: 'cli1', empresaId: 'emp1', fecha, municipio, baseAntesIva: 100_000_000_00, iva: 19_000_000_00, conceptoRetencion: 'SERV-D' }).retenciones.find((r) => r.tipo === 'iva').ppm;
  assert.equal(sug(hoy), 150000);
  assert.equal(sug(`${anio}-02-01`), 200000);

  paso('Reportes: Excel y CSV se descargan con contenido');
  await ir('reportes');
  for (const f of ['xlsx', 'csv']) {
    const [d] = await Promise.all([pagina.waitForEvent('download'), pagina.locator(`#stage [data-formato=${f}]`).first().click()]);
    const b = readFileSync(await d.path());
    assert.ok(d.suggestedFilename().endsWith('.' + f), d.suggestedFilename());
    if (f === 'xlsx') assert.equal(b.subarray(0, 2).toString(), 'PK');
    else assert.match(b.toString('utf8'), /FE1/);
  }

  paso('A los 15 minutos sin uso se bloquea; con la contraseña sigue donde iba');
  await ir('clientes');
  await pagina.clock.runFor(16 * 60 * 1000);
  await pagina.waitForSelector('.bloqueo');
  await pagina.fill('.bloqueo [type=password]', 'NoEsEsta2026');
  await pagina.click('.bloqueo [type=submit]');
  await pagina.waitForFunction(() => /contraseña/i.test(document.querySelector('.bloqueo').innerText));
  assert.equal(await pagina.locator('.bloqueo').count(), 1);
  await pagina.fill('.bloqueo [type=password]', CLAVE);
  await pagina.click('.bloqueo [type=submit]');
  await pagina.waitForSelector('.bloqueo', { state: 'detached' });
  assert.equal(await pagina.locator('#rail [data-vista="clientes"].active').count(), 1);

  paso('Todo lo anterior quedó en una bitácora íntegra');
  await ir('bitacora');
  await pagina.click('#verificar');
  await pagina.waitForSelector('#verMsg .aviso');
  assert.match(await pagina.textContent('#verMsg'), /Integridad verificada/);
  void errores;
}, 'Funciones de la versión 0.3 probadas con clics reales.');
