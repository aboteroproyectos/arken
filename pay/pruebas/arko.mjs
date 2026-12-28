// ARKEN PAY · pruebas de ARKO: lo que entiende, lo que registra y lo que no hace.
// Uso: node --test pruebas/arko.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CUFE, N, XML, leerXml, charla, libro } from './arko-base.mjs';

const M = 1_000_000_00;
const fac = (c, n) => c.E.facturas['f' + n];
const saldo = (c, n) => N.totalesFactura(fac(c, n)).saldo;
const ultimo = (c) => c.visto.emitidos[c.visto.emitidos.length - 1];

test('reconoce la intención de frases dichas de muchas formas', async () => {
  const { arko } = await charla('u_op');
  const casos = {
    recaudo: ['registra un pago', 'Andina pagó 10 millones', 'pagaron la factura 10', 'el roble consignó 3 millones ayer', 'me pagaron', 'nos llegó una transferencia de andina por 5 palos', 'recibimos 4 millones de el roble', 'abonaron 2 millones a la fe-10', 'anticipo de 20 millones para el proyecto parque central', 'regsitra un pgo de andina', 'la fe-13 ya la pagaron', 'entró un pago de andina por 8.500.000'],
    factura: ['registra una factura', 'nueva factura', 'quiero registrar una factura', 'le facturé al roble 4 millones más iva', 'ingresa la factura fe-20 de andina por 3 millones', 'rejistra una fatcura'],
    nota: ['anula la factura 13', 'nota crédito a la fe-12 por 500 mil', 'registra una nota débito', 'hay que anular la fe-10'],
    cliente: ['crea un cliente', 'nuevo cliente Acme SAS nit 901000111', 'agrega el cliente Juan Pérez cédula 79123456', 'registrar cliente'],
    proyecto: ['crea un proyecto', 'nuevo proyecto Edificio Sol para andina', 'registra la obra Puente para el roble'],
    clienteEditar: ['cambia el plazo de andina a 60 días', 'el municipio de chía ahora retiene ica', 'actualiza el correo de el roble', 'el teléfono del roble es 3101234567'],
    proyectoEditar: ['marca el proyecto bodega sur como terminado', 'el proyecto PRY-02 ya terminó', 'cambia el valor del proyecto torre norte a 600 millones', 'suspende el proyecto PRY-02'],
    radian: ['llegó el acuse de recibo de la fe-12', 'la fe 12 fue aceptada expresamente', 'andina reclamó la factura 11'],
    favor: ['aplica el anticipo a la factura 11', 'cruza el anticipo con la fe-11', 'amortiza el anticipo en la factura 10'],
    certificado: ['llegó el certificado de reteica de andina', 'registra el certificado de retención de andina'],
    conciliar: ['concilia los recaudos', 'concilia con el banco'],
    reversar: ['reversa el pago del roble', 'deshaz el último pago', 'el cheque de andina rebotó'],
    reclasificar: ['pasa la fe-11 al proyecto PRY-02', 'pasa la fe-11 a bodega sur', 'reclasifica la factura 10'],
    cerrar: ['cierra noviembre', 'cierra el mes pasado', 'cerrar el período de octubre'],
    reabrir: ['reabre noviembre', 'reabrir el mes de octubre'],
    resolucion: ['registra una resolución', 'registra la resolución 18764000009999 prefijo FV del 1 al 500'],
    empresa: ['registra la empresa', 'crear empresa'],
    uvt: ['registra la uvt de 2027 en 54.000'],
  };
  for (const [accion, frases] of Object.entries(casos)) for (const f of frases) assert.equal((arko._detectar(f) || {}).accion, accion, `«${f}»`);
  const consultas = {
    pendientes: ['¿qué tengo pendiente hoy?', 'pendientes', '¿cómo vamos?', 'qué hay para hoy'],
    saldo: ['¿cuánto nos deben?', '¿cuánto debe andina?', 'saldo del municipio de chía', 'cartera por cobrar', 'estado de cuenta de andina'],
    deudores: ['¿quién debe más?', 'quién no ha pagado', 'los morosos', 'top 3 deudores'],
    lista: ['facturas vencidas', 'fcturas vensidas', 'facturas de noviembre', '¿qué facturas ha pagado el roble?', 'facturas de más de 10 millones', 'muéstrame las facturas de andina'],
    vencen: ['¿qué vence esta semana?', 'próximos vencimientos', 'facturas por vencer'],
    facturado: ['¿cuánto facturamos el mes pasado?', 'ventas del año por mes', 'facturado por cliente', '¿cuánto le hemos facturado a andina?'],
    recaudado: ['¿cuánto recaudamos este año?', 'pagos de este mes', '¿cuánto entró ayer?', '¿cuál fue el último pago?'],
    retenido: ['¿cuánto nos han retenido?', 'reteica de este año'],
    certificados: ['retenciones sin certificado', '¿qué certificados faltan?'],
    proyectos: ['¿cómo van los proyectos?', '¿cuánto falta por facturar?', 'proyectos de andina'],
    proyecto: ['¿cómo va el proyecto torre norte?', 'proyecto PRY-03'],
    factura: ['factura 12', 'FE-12', 'fe 12', '¿cuándo vence la factura 13?', '¿ya pagaron la fe-15?'],
    numeracion: ['¿qué números de factura faltan?', 'numeración'],
    comparar: ['compara este mes con el anterior'],
    calcular: ['¿cuánto es el iva de 10 millones?', '¿cuánto me retiene andina por 10 millones?'],
    dv: ['dígito de verificación de 900123456'],
    uvt: ['¿cuánto vale la uvt?'],
    bitacora: ['¿quién registró la última factura?', 'últimos movimientos', '¿qué hizo olga?'],
    cobro: ['redacta un cobro para andina', 'necesito cobrarle al roble', 'escribe un recordatorio de pago a andina'],
    anticipos: ['anticipos disponibles', '¿quién tiene saldo a favor?'],
    garantias: ['garantías retenidas'],
    cliente: ['datos de andina', '¿cuál es el correo de andina?'],
    dso: ['¿cuánto nos demoramos en cobrar?'],
    integridad: ['verifica la integridad de la bitácora'],
  };
  for (const [k, frases] of Object.entries(consultas)) for (const f of frases) assert.equal((arko._detectar(f) || {}).consulta, k, `«${f}»`);
});

test('todo lo que ARKO ofrece como ejemplo, lo entiende', async () => {
  const c = await charla('u_op');
  const cat = c.arko.catalogo();
  for (const a of cat.acciones) for (const e of a.ej) if (!e.startsWith('(')) assert.ok((c.arko._detectar(e) || {}).accion, `«${e}»`);
  for (const g of cat.consultas) for (const e of g.ej) assert.doesNotMatch(await c.di(e), /No entendí|No estoy seguro|Tuve un problema/, `«${e}»`);
});

test('pago de una factura: calcula el neto con retenciones, confirma y queda «vía ARKO»', async () => {
  const c = await charla();
  const r = await c.di('Andina pagó la factura 10 por transferencia referencia 00456X ayer');
  assert.match(r, /Recibido: \$ 11\.603\.400/);
  assert.match(r, /14 dic 2026/);
  assert.match(r, /00456X/, 'la referencia conserva ceros y mayúsculas');
  assert.match(r, /Bancolombia 1234/);
  assert.equal(c.visto.emitidos.length, 0, 'nada se guarda antes de confirmar');
  assert.match(await c.toca('Confirmar'), /^Listo/);
  assert.equal(saldo(c, 10), 0);
  assert.equal(ultimo(c).usuario, 'u_op');
  assert.match(c.E.bitacora.at(-1).resumen, / · vía ARKO$/);
  assert.match(await c.di('confirmar'), /No entendí/, 'confirmar dos veces no repite el pago');
  assert.equal(c.visto.emitidos.length, 1);
});

test('pago: aplica a las más antiguas, pregunta por retenciones en un abono y permite corregir', async () => {
  const c = await charla();
  assert.match(await c.di('Constructora Andina pagó 10 millones'), /es un abono/i);
  assert.match(await c.di('no'), /FE10 \| \$ 10\.000\.000 \| — \| \$ 1\.900\.000/);
  assert.match(await c.di('a davivienda 9988'), /Cuenta: Davivienda 9988/);
  assert.match(await c.di('la fecha es el 12 de diciembre'), /12 dic 2026/);
  assert.match(await c.di('¿cuánto debe el roble?'), /5\.950\.000[\s\S]*Seguimos con[\s\S]*Davivienda 9988/, 'una pregunta no pierde la solicitud');
  await c.di('sí, confirmar');
  assert.equal(saldo(c, 10), 1.9 * M);
  assert.equal(ultimo(c).datos.fecha, '2026-12-12');
});

test('pago: retenciones dichas, excedente, anticipo y posible duplicado', async () => {
  let c = await charla();
  assert.match(await c.di('Andina consignó 5 millones con retefuente 100 mil y reteica 50 mil a la FE-10'), /\$ 150\.000/);
  await c.di('dale');
  assert.equal(saldo(c, 10), 6.75 * M);
  c = await charla();
  assert.match(await c.di('el municipio pagó 50 millones'), /Quedan \$ 14\.300\.000 sin aplicar/);
  await c.toca('Saldo a favor');
  await c.toca('Confirmar');
  assert.equal(c.E.saldosFavor.c2.total, 14.3 * M);
  assert.equal(saldo(c, 12), 0, 'lo que sobra cubre primero la garantía');
  assert.match(await c.di('anticipo de 20 millones para el proyecto torre norte'), /Queda como anticipo: \$ 20\.000\.000 · PRY-01/);
  await c.di('cancelar');
  c = await charla();
  assert.match(await c.di('el roble pagó 1.190.000 el 10 de diciembre'), /ya hay un recaudo de \$ 1\.190\.000/);
});

test('dos pagos en una frase: uno por uno', async () => {
  const c = await charla();
  assert.match(await c.di('registra un pago del roble por 2 millones y otro del municipio por 3 millones'), /uno por uno[\s\S]*El Roble[\s\S]*2\.000\.000/);
  assert.match(await c.toca('Confirmar'), /Ahora sigo con[\s\S]*Municipio de Chía[\s\S]*3\.000\.000/);
  await c.toca('Confirmar');
  assert.equal(c.visto.emitidos.length, 2);
});

test('factura dictada: pregunta lo que falta, calcula IVA, retenciones, garantía y vencimiento', async () => {
  const c = await charla();
  assert.match(await c.di('registra una factura'), /XML/);
  assert.match(await c.toca('Dictarme'), /qué cliente/);
  assert.match(await c.di('el municipio'), /número/);
  assert.match(await c.di('FE-16'), /valor/);
  assert.match(await c.di('8 millones'), /IVA/);
  assert.match(await c.toca('Más IVA del 19'), /se facturó/);
  assert.match(await c.di('Acta 5 de obra'), /CUFE/);
  assert.match(await c.di('abc123'), /96 caracteres/);
  const r = await c.di(CUFE(16));
  assert.match(r, /Proyecto: PRY-03/, 'el único proyecto del cliente se supone y se ve');
  assert.match(r, /Total: \$ 9\.520\.000/);
  assert.match(r, /vence 13 feb 2027/, 'usa el plazo de 60 días del cliente');
  assert.match(r, /Garantía retenida: − \$ 400\.000/);
  assert.match(await c.di('plazo 30 días'), /vence 14 ene 2027/);
  await c.toca('Confirmar');
  const f = Object.values(c.E.facturas).find((x) => x.numero === 16);
  assert.equal(f.total, 9.52 * M);
  assert.equal(f.retencionGarantia, 0.4 * M);
});

test('factura: todo en una frase, IVA incluido y error explicado antes de confirmar', async () => {
  const c = await charla();
  await c.di('registra la factura FE-14 al roble por 11.900.000 IVA incluido, concepto asesoría técnica');
  assert.match(await c.di(CUFE(10)), /No se puede registrar así: .*CUFE ya está registrado/);
  assert.match(await c.di('el cufe es ' + CUFE(14)), /Base: \$ 10\.000\.000/);
  await c.di('ok');
  assert.equal(Object.values(c.E.facturas).find((x) => x.numero === 14).lineas[0].descripcion, 'asesoría técnica');
  assert.match(await c.di('registra la factura FE-5000 al roble por 1 millón más iva concepto x ' + CUFE(99)), /resolución/i);
});

const doc = (texto, nombre = 'FE2.xml') => ({ nombre, texto, guardar: async () => 'a'.repeat(64) });
test('factura desde el XML: crea cliente, resolución y proyecto, y no la repite', async () => {
  const L = await libro({ vacio: true });
  const x = leerXml(XML);
  const c = await charla('u_op', { libro: L });
  await L.emitir('empresa.registrada', { id: 'e1', nit: '900999999', dv: N.digitoVerificacion('900999999'), razonSocial: 'Otra SAS', icaPpm: 0 });
  assert.match(await c.adjunta(doc(XML)), /no es una empresa configurada/);
  await L.emitir('empresa.registrada', { id: 'e2', nit: N.limpiarNit(x.emisor.documento), dv: N.digitoVerificacion(N.limpiarNit(x.emisor.documento)), razonSocial: x.emisor.razonSocial, icaPpm: 9660, conceptoRetencion: 'CONSTR' });
  let r = await c.adjunta(doc(XML));
  assert.match(r, /Leí la factura/);
  assert.match(r, /código/);
  await c.toca('PRY-001');
  r = await c.di('Obra del XML');
  if (/No se puede registrar/.test(r)) assert.fail(r);
  assert.match(r, /leída del XML/);
  assert.match(r, /\(nuevo\)/);
  r = await c.toca('Confirmar');
  assert.match(r, /Listo/);
  const f = Object.values(c.E.facturas)[0];
  assert.equal(f.total, x.totales.total);
  assert.equal(f.cufe, x.cufe.toLowerCase());
  assert.equal(f.origen, 'xml');
  assert.equal(Object.keys(c.E.clientes).length, 1);
  assert.match(await c.adjunta(doc(XML)), /ya está registrada/);
  assert.match(await c.adjunta(doc('%PDF', 'factura.pdf')), /No leo «factura\.pdf»/);
  assert.match(await c.adjunta(doc('<a/>', 'malo.xml')), /No pude leer/);
});

test('anular con nota crédito: la registra otro aprobador; y distinguir «cancelar la factura»', async () => {
  const L = await libro();
  const op = await charla('u_op', { libro: L });
  assert.match(await op.di('cancela la factura 13'), /ya se pagó, o que hay que anularla/);
  assert.match(await op.toca('Hay que anularla'), /la registra un aprobador[\s\S]*Pedro Contador/, 'dice quién puede antes de pedir datos');
  const c = await charla('u_apr', { libro: L });
  await c.di('anula la factura 13');
  await c.di('NC-1');
  assert.match(await c.di(CUFE(500)), /ANULA la factura/);
  await c.toca('Confirmar');
  assert.equal(fac(c, 13).anulada, true);
  await op.di('nota crédito a la fe-12 por 500 mil descuento');
  await op.di('NC 2');
  assert.match(await op.di('¿qué es el CUDE?'), /equivalente del CUFE[\s\S]*Seguimos con/);
  await op.di(CUFE(501));
  await op.di('confirmar');
  assert.equal(saldo(op, 12), 35_200_000_00);
  // La nota sobre una factura pagada deja el pago como saldo a favor
  await op.di('nota crédito a la fe-15 por 190 mil descuento');
  await op.di('NC 3');
  assert.match(await op.di(CUFE(502)), /saldo a favor del cliente/);
  await op.di('confirmar');
  assert.equal(op.E.saldosFavor.c3.total, 190_000_00);
});

test('un registro mal digitado se anula, no se edita', async () => {
  const L = await libro();
  const op = await charla('u_op', { libro: L });
  assert.match(await op.di('corrige el valor de la factura 13'), /no se edita[\s\S]*anula el registro[\s\S]*Pedro Contador/);
  assert.match(await op.di('la fe-13 quedó mal digitada'), /no se edita/);
  assert.match(await op.di('edita el pago del roble'), /no se edita[\s\S]*reversa/);
  const c = await charla('u_apr', { libro: L });
  assert.match(await c.di('anula el registro de la fe-13 porque el valor quedó mal'), /NO la anula ante la DIAN/);
  assert.match(await c.di('si'), /quedaron libres/);
  assert.equal(c.E.facturas.f13, undefined);
  assert.ok(c.E.facturasDescartadas.f13.descartada);
});

test('ante la duda pregunta, no contesta otra cosa', async () => {
  const c = await charla();
  assert.match(await c.di('facturas de repuestos'), /No sé qué quiere decir «repuestos»/);
  assert.match(await c.toca('Mostrarme las facturas'), /Hay 5 facturas/);
  assert.match(await c.di('¿cuánto debe Acme?'), /No encontré a «Acme»/);
  assert.match(await c.toca('total general'), /77\.350\.000/);
  assert.match(await c.di('roble pagó 2 millones de 3 millones'), /varias opciones para «Valor recibido»[\s\S]*2\.000\.000 · \$ 3\.000\.000/);
  await c.di('cancelar');
  await c.di('andina pagó la factura 10 el 31 de febrero');
  assert.match(c.bloques.map((b) => b.texto || '').join(' '), /«31 de febrero» no existe/);
  assert.match(await c.di('45/13/2026'), /no existe/);
  assert.match(await c.di('el 3 de diciembre'), /3 dic 2026/);
  assert.match(await c.di('la fecha es el 30 de febrero'), /no existe/);
  await c.di('cancelar');
  assert.match(await c.di('registra un pago de Acme por 3 millones'), /No encontré a «Acme»/);
  await c.di('cancelar');
  assert.equal(c.visto.emitidos.length, 0);
});

test('lo que antes entendía mal', async () => {
  const c = await charla();
  const casos = [['¿cuál es el mejor cliente?', 'facturado'], ['clientes que más facturan', 'facturado'], ['no me han pagado en 60 días', 'lista'], ['promedio mensual de facturación', 'promedio'], ['¿cuánto IVA generamos en noviembre?', 'iva'], ['informe para el gerente', 'gerente'], ['¿cuánto es el 10 % de 5 millones?', 'porcentaje'], ['compara octubre con noviembre', 'comparar'], ['¿quién paga más tarde?', 'pagadores'], ['¿cuánto nos va a entrar en enero?', 'vencen'], ['proyección de recaudo de enero', 'vencen'], ['¿cuánto IVA debo pagar?', 'iva']];
  for (const [f, k] of casos) assert.equal((c.arko._detectar(f) || {}).consulta, k, f);
  assert.equal(c.arko._detectar('factura de hoy a roble por 3 millones más iva').accion, 'factura');
  assert.equal(c.arko._detectar('la 10 y la 11 ya las pagaron').accion, 'recaudo');
  assert.match(await c.di('compara octubre con noviembre'), /59\.500\.000 \| \$ 11\.900\.000/);
  assert.match(await c.di('¿qué vence en enero?'), /En enero de 2027 vence 1 factura/);
  assert.match(await c.di('proyección de recaudo de enero'), /enero de 2027/);
  assert.match(await c.di('facturas con más de 30 días de vencidas'), /FE10/);
  assert.match(await c.di('qué clientes no me han pagado en 60 días'), /desde la emisión/);
  assert.match(await c.di('¿cuánto IVA generamos en noviembre?'), /9\.500\.000/);
  assert.match(await c.di('pagaron la 11'), /FE11 \| \$ 23\.206\.800/);
  await c.di('cancelar');
  assert.match(await c.di('la garantía de la fe-12 se cobra desde el 1 de marzo'), /1 mar 2027/);
  await c.di('si');
  assert.equal(fac(c, 12).fechaLiberacionGarantia, '2027-03-01');
  assert.match(await c.di('la fe-12 fue aceptada'), /Primero registre/);
});

test('pago repetido: lo pregunta y solo lo registra si son dos', async () => {
  const c = await charla();
  assert.match(await c.di('el roble pagó 1.190.000 el 9 de diciembre'), /Ya hay un pago[\s\S]*Sí, es otro pago/);
  await c.di('si');
  assert.equal(c.visto.emitidos.length, 1);
});

test('dos empresas: pregunta cuál, y no mezcla sus cuentas', async () => {
  const L = await libro();
  await L.emitir('empresa.registrada', { id: 'e2', nit: '901555777', dv: N.digitoVerificacion('901555777'), razonSocial: 'BETA OBRAS SAS', icaPpm: 5000, conceptoRetencion: 'CONSTR' });
  await L.emitir('resolucion.registrada', { id: 'r2', empresaId: 'e2', numero: '18764000000002', fecha: '2025-12-01', prefijo: 'BO', desde: 1, hasta: 1000, vigenciaDesde: '2025-12-01', vigenciaHasta: '2027-12-01' }, 'u_op');
  const c = await charla('u_op', { libro: L });
  await c.di('registra la factura BO-1 al roble por 1 millón más iva, concepto visita ' + CUFE(900));
  assert.match(c.bloques[0].filas.join('\n'), /BETA OBRAS SAS/, 'la empresa sale de la resolución');
  await c.di('si');
  assert.match(await c.di('el roble pagó 1 millón'), /cuál de sus empresas/);
  assert.match(await c.di('beta'), /BETA OBRAS SAS[\s\S]*BO1 \| \$ 1\.000\.000/);
  await c.di('si');
  assert.equal(ultimo(c).datos.empresaId, 'e2');
  assert.match(await c.di('facturado por empresa'), /ARKEN SAS[\s\S]*BETA OBRAS SAS/);
  assert.match(await c.di('¿cuánto facturamos este año a nombre de beta?'), /1\.190\.000[\s\S]*solo BETA/);
  const v = await charla('u_op', { libro: L, empresa: 'e2' });
  assert.match(await v.di('¿cuánto nos deben?'), /190\.000/, 'respeta la empresa elegida en pantalla');
});

test('factura en dólares: pide la TRM; y no acepta el ambiente de pruebas', async () => {
  const c = await charla();
  const usd = { clase: 'factura', id: 'FE20', prefijo: 'FE', numero: '20', cufe: CUFE(777), fechaEmision: '2026-12-14', fechaVencimiento: '', horaEmision: '', formaPago: 'credito', medioPago: '', moneda: 'USD', trm: null, ordenCompra: '', notas: [], avisos: [], retenciones: [], ambiente: 'produccion', emisor: { documento: '900123456', razonSocial: 'ARKEN SAS' }, cliente: { tipoDocumento: 'NIT', documento: '800197268', razonSocial: 'Inversiones El Roble Ltda' }, items: [{ descripcion: 'Diseño', cantidadMil: 1000, valorUnitario: 100000, descuento: 0, ivaPpm: 0, ivaTipo: 'excluido', neto: 100000 }], totales: { total: 100000, iva: 0 } };
  c.dep.leerXml = () => usd;
  assert.match(await c.adjunta(doc('x')), /USD 1\.000[\s\S]*TRM/);
  assert.match(await c.di('4.012,55'), /Total: \$ 4\.012\.550/);
  await c.di('si');
  const f = Object.values(c.E.facturas).find((x) => x.numero === 20);
  assert.equal(f.total, 401_255_000);
  assert.equal(f.valorMoneda.total, 100000);
  c.dep.leerXml = () => ({ ...usd, ambiente: 'pruebas' });
  assert.match(await c.adjunta(doc('x')), /PRUEBAS/);
});

test('cliente y proyecto nuevos encadenados; «ese cliente»', async () => {
  const c = await charla();
  await c.di('crea el cliente Obras Civiles del Norte S.A.S. con NIT 901.234.567, plazo 45 días, correo cartera@ocn.co');
  const r = await c.di('renta e ica');
  assert.match(r, /Obras Civiles del Norte S\.A\.S\.\n/);
  assert.match(r, /901234567-7/);
  await c.di('confirmar');
  await c.di('crea un proyecto para ese cliente');
  await c.di('Puente La Caro');
  await c.toca('PRY-05');
  await c.di('600 millones');
  assert.match(await c.di('ponle garantía del 10%'), /Garantía: 10 %/);
  await c.di('sí');
  const p = Object.values(c.E.proyectos).find((x) => x.codigo === 'PRY-05');
  assert.equal(c.E.clientes[p.clienteId].razonSocial, 'Obras Civiles del Norte S.A.S.');
  assert.equal(p.valorContratado, 600 * M);
  assert.equal(p.garantiaPpm, 100000);
  await c.di('crea el cliente Pepe con nit 900555444-0');
  assert.match(await c.toca('Ninguna'), /dígito de verificación/);
});

test('actualizar cliente y proyecto muestra antes y después', async () => {
  const c = await charla();
  assert.match(await c.di('cambia el plazo de andina a 60 días'), /30 días → 60 días/);
  await c.di('si');
  assert.equal(c.E.clientes.c1.plazoDias, 60);
  await c.di('andina ya no retiene ica');
  await c.di('si');
  assert.equal(c.E.clientes.c1.retieneIca, false);
  assert.equal(c.E.clientes.c1.retieneRenta, true);
  await c.di('el correo de andina es nuevo@andina.co');
  await c.di('si');
  assert.deepEqual(c.E.clientes.c1.contactos[0], { nombre: 'Marta', correo: 'nuevo@andina.co', telefono: '' });
  assert.match(await c.di('marca el proyecto torre norte como terminado'), /todavía tiene \$ 35\.700\.000 por cobrar/);
  await c.di('si');
  assert.equal(c.E.proyectos.p1.estado, 'terminado');
});

test('RADIAN, anticipo aplicado, certificados y conciliación con el extracto', async () => {
  const c = await charla();
  await c.di('llegó el acuse de recibo de la fe-12');
  await c.di('si');
  assert.equal(fac(c, 12).radian.eventos[0].codigo, '030');
  assert.match(await c.di('aplica el anticipo a la factura 11'), /disponible \$ 30\.000\.000/);
  await c.di('si');
  assert.equal(saldo(c, 11), 0);
  await c.di('pagaron la factura 10');
  await c.di('si');
  assert.match(await c.di('retenciones sin certificado'), /Faltan 2 certificados/);
  assert.match(await c.di('llegó el certificado de reteica de andina'), /Total certificado: \$ 96\.600/);
  await c.di('si');
  assert.equal(N.retencionesPendientesCertificado(c.E).length, 1);
  const csv = 'fecha;descripcion;referencia;valor\n2026-12-10;TRANSF ROBLE;TR-1;1190000\n2026-11-15;ANDINA;TR-2;30000000\n2026-12-01;OTRO;;777';
  await c.adjunta({ nombre: 'extracto.csv', texto: csv });
  assert.match(await c.toca('Bancolombia 1234'), /3 por/);
  assert.match(await c.toca('Confirmar'), /2 recaudos que coinciden/);
  await c.toca('Conciliarlos');
  await c.toca('Confirmar');
  assert.ok(c.E.recaudos.rec1.conciliado && c.E.recaudos.rec2.conciliado);
});

test('aprobador: reversar, reclasificar y cerrar; con su motivo', async () => {
  const c = await charla('u_apr');
  assert.match(await c.di('reversa el pago del roble porque el cheque rebotó'), /Motivo: el cheque rebotó/);
  await c.di('si');
  assert.ok(c.E.recaudos.rec1.reversado);
  await c.di('pasa la fe-11 a bodega sur porque se asignó mal');
  await c.di('si');
  assert.equal(fac(c, 11).proyectoId, 'p2');
  assert.match(await c.di('cierra noviembre'), /noviembre de 2026/);
  await c.di('si');
  assert.ok(c.E.periodosCerrados['2026-11']);
  await c.di('reabre noviembre');
  await c.di('hay que corregir un pago');
  await c.di('si');
  assert.ok(!c.E.periodosCerrados['2026-11']);
});

test('respeta los permisos y dice quién puede', async () => {
  const op = await charla('u_op');
  assert.match(await op.di('reversa el pago del roble'), /Aprobador.*Pedro Contador/);
  const con = await charla('u_con');
  assert.match(await con.di('andina pagó 10 millones'), /Tesorería.*Olga Operadora/);
  assert.match(await con.di('¿cuánto debe andina?'), /35\.700\.000/);
  const adm = await charla('u_admin');
  assert.match(await adm.di('registra una factura'), /Con su usuario no puedo/);
  for (const c of [op, con, adm]) assert.equal(c.visto.emitidos.length, 0);
});

test('no borra, no toca usuarios ni contraseñas', async () => {
  const c = await charla('u_admin');
  assert.match(await c.di('borra la factura 12'), /nada se borra/);
  assert.match(await c.di('crea un usuario para Luis'), /Configuración/);
  assert.match(await c.di('cambia la contraseña de olga'), /no me escriba contraseñas/);
  assert.equal(c.visto.emitidos.length, 0);
});

test('configuración: empresa, resolución y UVT desde cero', async () => {
  const c = await charla('u_admin', { vacio: true });
  assert.match(await c.di('¿qué tengo pendiente hoy?'), /Falta configurar/);
  await c.di('registra la empresa Arken Obras SAS con nit 901555666');
  await c.di('9,66');
  await c.di('construcción');
  await c.di('si');
  assert.equal(Object.values(c.E.empresas)[0].icaPpm, 9660);
  await c.di('registra la resolución 18764000009999 prefijo FV del 1 al 500');
  await c.di('hoy');
  await c.di('en dos años');
  await c.di('si');
  const r = Object.values(c.E.resoluciones)[0];
  assert.deepEqual([r.prefijo, r.desde, r.hasta, r.vigenciaDesde, r.vigenciaHasta], ['FV', 1, 500, '2026-12-15', '2028-12-15']);
  await c.di('registra la uvt de 2027 en 54.000');
  await c.di('Resolución 000123 de 2026');
  await c.di('si');
  assert.equal(c.E.parametros.uvt.find((u) => u.anio === 2027).valor, 54_000_00);
});

test('consultas: cifras, seguimiento y Excel', async () => {
  const c = await charla();
  assert.match(await c.di('¿cuánto nos deben?'), /\$ 77\.350\.000/);
  assert.match(await c.di('¿cuánto debe andina?'), /\$ 35\.700\.000/);
  assert.match(await c.di('¿y el municipio?'), /Municipio de Chía/);
  assert.match(await c.di('¿cuánto facturamos el mes pasado?'), /59\.500\.000/);
  assert.match(await c.di('¿y este mes?'), /7\.140\.000/);
  assert.match(await c.di('¿y en 2025?'), /no se registraron/);
  assert.match(await c.di('facturas de este año'), /5 facturas de este año/);
  assert.match(await c.di('solo las vencidas'), /2 facturas vencidas/);
  assert.match(await c.di('en excel'), /2 filas/);
  assert.match(c.visto.exportar[0][1], /FE10/);
  assert.match(await c.di('¿cuánto me retiene andina por 10 millones?'), /11\.603\.400/);
  assert.match(await c.di('¿cuánto debe Juan Pérez?'), /No encontré a «Juan Pérez»/, 'no responde por otro cliente');
  assert.match(await c.di('redacta un cobro para andina'), /FE10[\s\S]*FE11[\s\S]*Olga Operadora/);
  assert.match(await c.di('cuando diga la alcaldía me refiero a Municipio de Chía'), /Aprendido/);
  assert.match(await c.di('¿cuánto debe la alcaldía?'), /Municipio de Chía/);
});

test('si algo falla a mitad, dice qué alcanzó a guardar', async () => {
  const c = await charla('u_op', { fallaEn: 1 });
  await c.di('registra la factura FE-14 al roble por 1 millón más iva, concepto visita ' + CUFE(14));
  await c.di('cambia el proyecto');
  await c.toca('Proyecto nuevo');
  await c.toca('PRY-05');
  await c.di('Mantenimiento');
  assert.match(await c.toca('Confirmar'), /Se cayó la conexión.*Alcancé a registrar 1 de 2/);
});

test('entradas raras no rompen nada', async () => {
  const c = await charla();
  for (const s of ['', '   ', '???', '<img src=x onerror=alert(1)>', '$$$', '9'.repeat(200), 'a'.repeat(5000), 'factura', 'pago', '()[]{}*+\\', 'fe-99999999999', '31 de febrero', 'null', '👍', 'constructor', '__proto__', 'cuánto', 'y', 'sí', 'no', 'el valor es 5']) {
    assert.doesNotMatch(await c.di(s), /Tuve un problema/, `«${s.slice(0, 40)}»`);
    await c.di('cancelar');
  }
  assert.equal(c.visto.emitidos.length, 0);
});

test('ARKO no usa la red ni evalúa texto', () => {
  for (const f of ['arko.js', 'arko-lenguaje.js', 'arko-saber.js']) assert.doesNotMatch(readFileSync(new URL('../nucleo/' + f, import.meta.url), 'utf8'), /\bfetch\(|XMLHttpRequest|WebSocket|https?:\/\/|\beval\(|new Function|innerHTML/, f);
});
