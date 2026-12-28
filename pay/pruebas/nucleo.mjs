// ARKEN PAY · pruebas del núcleo (reglas tributarias, facturas, recaudos, cartera y bitácora).
// Uso: node --test pruebas/nucleo.mjs
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const N = createRequire(import.meta.url)('../nucleo/arken-pay-nucleo.js');

const CUFE = (n) => n.toString(16).padStart(96, 'a');

/** Un libro de eventos en memoria, como el almacén real: sella, valida y aplica. */
function libro() {
  const estado = N.crearEstado();
  const eventos = [];
  let reloj = Date.parse('2026-12-20T15:00:00Z');
  return {
    estado,
    eventos,
    async emitir(tipo, datos, usuario = 'u_admin') {
      const ev = await N.sellarEvento(estado, { tipo, datos, usuario, fecha: new Date((reloj += 60000)).toISOString() });
      N.aplicar(estado, ev);
      eventos.push(ev);
      return ev;
    },
    async falla(tipo, datos, usuario, re) {
      const ev = await N.sellarEvento(estado, { tipo, datos, usuario, fecha: new Date(reloj + 1000).toISOString() });
      const antes = JSON.stringify(estado);
      assert.throws(() => N.aplicar(estado, ev), re);
      assert.equal(JSON.stringify(estado), antes, 'un evento rechazado no debe cambiar el estado');
    },
  };
}

async function base() {
  const L = libro();
  const clave = await N.derivarClave('ClaveSegura2026', null, 1000);
  await L.emitir('sistema.iniciado', { nombre: 'Prueba' }, '');
  await L.emitir('usuario.creado', { id: 'u_admin', usuario: 'admin', nombre: 'Admin', roles: ['administrador'], claveHash: clave }, '');
  await L.emitir('usuario.creado', { id: 'u_fac', usuario: 'fac', nombre: 'Facturación', roles: ['facturacion'], claveHash: clave });
  await L.emitir('usuario.creado', { id: 'u_tes', usuario: 'tes', nombre: 'Tesorería', roles: ['tesoreria'], claveHash: clave });
  await L.emitir('usuario.creado', { id: 'u_apr', usuario: 'apr', nombre: 'Contador', roles: ['aprobador'], claveHash: clave });
  await L.emitir('empresa.registrada', { id: 'e1', nit: '900123456', dv: 8, razonSocial: 'ARKEN SAS', icaPpm: N.aPpm('9,66', 'pormil') });
  await L.emitir('resolucion.registrada', { id: 'r1', empresaId: 'e1', numero: '18764000000001', fecha: '2025-12-01', prefijo: 'FE', desde: 1, hasta: 1000, vigenciaDesde: '2025-12-01', vigenciaHasta: '2027-12-01' }, 'u_fac');
  await L.emitir('cliente.registrado', { id: 'c1', tipoDocumento: 'NIT', documento: '860034313', dv: 7, razonSocial: 'Cliente Grande SA', retieneRenta: true, retieneIva: true, retieneIca: true, plazoDias: 30, granEmpresa: true }, 'u_fac');
  await L.emitir('cliente.registrado', { id: 'c2', tipoDocumento: 'CC', documento: '1020304050', razonSocial: 'Persona Natural', plazoDias: 0 }, 'u_fac');
  await L.emitir('proyecto.registrado', { id: 'p1', codigo: 'obr-01', nombre: 'Torre Norte', clienteId: 'c1', valorContratado: 100_000_000_00, garantiaPpm: 50000 }, 'u_fac');
  await L.emitir('proyecto.registrado', { id: 'p2', codigo: 'OBR-02', nombre: 'Casa', clienteId: 'c2' }, 'u_fac');
  return L;
}

const factura = (o = {}) => ({
  id: 'f' + (o.numero || 1),
  empresaId: 'e1',
  clienteId: 'c1',
  proyectoId: 'p1',
  resolucionId: 'r1',
  prefijo: 'FE',
  numero: 1,
  cufe: CUFE(o.numero || 1),
  fechaEmision: '2026-01-10',
  fechaVencimiento: '2026-02-09',
  items: [{ descripcion: 'Avance de obra', cantidadMil: 1000, valorUnitario: 10_000_000_00, ivaPpm: 190000 }],
  ...o,
});

test('dinero: conversión de formatos colombianos y redondeo', () => {
  assert.equal(N.aCentavos('$ 1.234.567,89'), 123456789);
  assert.equal(N.aCentavos('1.234.567'), 123456700);
  assert.equal(N.aCentavos('1234.5'), 123450);
  assert.equal(N.aCentavos('0,005'), 1); // mitad hacia arriba
  assert.equal(N.aCentavos('0,004'), 0);
  assert.equal(N.aCentavos('-150,25'), -15025);
  assert.equal(N.aCentavosXml('1190000.00'), 119000000);
  assert.throws(() => N.aCentavos('12a'));
  assert.equal(N.aplicarTarifa(100, 190000), 19); // 1 peso × 19 % = 19 centavos
  assert.equal(N.aplicarTarifa(150, 30000), 5); // 4,5 → 5 (mitad hacia arriba)
  assert.equal(N.aplicarTarifa(-150, 30000), -5);
  assert.equal(N.redondearAPeso(12345), 12300);
  assert.equal(N.redondearAPeso(12350), 12400);
  assert.equal(N.aPpm('19'), 190000);
  assert.equal(N.aPpm('9,66', 'pormil'), 9660);
  assert.equal(N.aPpm('0,966'), 9660);
  assert.equal(N.formatoPesos(123456789), '$ 1.234.567,89');
  assert.equal(N.formatoPesos(100000), '$ 1.000');
});

test('dígito de verificación DIAN', () => {
  assert.equal(N.digitoVerificacion('860034313'), 7);
  assert.equal(N.digitoVerificacion('900123456'), 8);
  assert.equal(N.digitoVerificacion('800197268'), 4); // DIAN
  assert.equal(N.digitoVerificacion('899999068'), 1);
});

test('cálculo de factura: IVA por ítem, descuentos y base AIU', () => {
  const c = N.calcularFactura([
    { descripcion: 'Costo directo', cantidadMil: 1000, valorUnitario: 80_000_000, ivaTipo: 'excluido' },
    { descripcion: 'Utilidad (AIU)', cantidadMil: 1000, valorUnitario: 5_000_000, ivaPpm: 190000 },
    { descripcion: 'Material', cantidadMil: 2500, valorUnitario: 33_333, descuento: 333, ivaPpm: 190000 },
  ]);
  assert.equal(c.subtotal, 80_000_000 + 5_000_000 + 83_333); // 2,5 × 333,33 = 833,325 → 833,33
  assert.equal(c.descuentos, 333);
  assert.equal(c.iva, 950_000 + N.aplicarTarifa(83_000, 190000));
  assert.equal(c.total, c.subtotal - c.descuentos + c.iva);
  assert.throws(() => N.calcularFactura([]), /al menos un ítem/);
  assert.throws(() => N.calcularFactura([{ valorUnitario: 100, descuento: 200 }]), /descuento supera/);
});

test('retenciones sugeridas según cliente, concepto y base mínima en UVT', async () => {
  const L = await base();
  const r = N.sugerirRetenciones(L.estado, { clienteId: 'c1', fecha: '2026-01-10', baseAntesIva: 10_000_000_00, iva: 1_900_000_00, conceptoRetencion: 'SERV-D', icaPpm: 9660 });
  assert.deepEqual(
    r.retenciones.map((x) => [x.tipo, x.valor]),
    [
      ['renta', 400_000_00],
      ['iva', 285_000_00],
      ['ica', 9_660_000],
    ],
  );
  // Base menor a 2 UVT de 2026 (2 × 52.374 = 104.748): no hay retención en la fuente
  const r2 = N.sugerirRetenciones(L.estado, { clienteId: 'c1', fecha: '2026-01-10', baseAntesIva: 100_000_00, iva: 0, conceptoRetencion: 'SERV-D' });
  assert.equal(r2.retenciones.length, 0);
  assert.match(r2.avisos[0], /no alcanza el mínimo/);
  // Cliente que no es agente retenedor
  assert.equal(N.sugerirRetenciones(L.estado, { clienteId: 'c2', fecha: '2026-01-10', baseAntesIva: 10_000_000_00, iva: 0, conceptoRetencion: 'SERV-D', icaPpm: 9660 }).retenciones.length, 0);
});

test('registro de factura: numeración, CUFE, proyecto y permisos', async () => {
  const L = await base();
  await L.falla('factura.registrada', factura({ numero: 1001, cufe: CUFE(9) }), 'u_fac', /fuera del rango autorizado/);
  await L.falla('factura.registrada', factura({ prefijo: 'XX' }), 'u_fac', /no corresponde a la resolución/);
  await L.falla('factura.registrada', factura({ proyectoId: 'p2' }), 'u_fac', /es de otro cliente/);
  await L.falla('factura.registrada', factura({ cufe: 'abc' }), 'u_fac', /CUFE/);
  await L.falla('factura.registrada', factura({ fechaEmision: '2025-11-01' }), 'u_fac', /no estaba vigente/);
  await L.falla('factura.registrada', factura(), 'u_tes', /no permite/);
  await L.falla('factura.registrada', factura(), 'u_admin', /no permite/);
  await L.falla('factura.registrada', factura({ totalesXml: { total: 1 } }), 'u_fac', /no cuadra/);
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.falla('factura.registrada', factura({ id: 'otra' }), 'u_fac', /ya está registrada/);
  await L.falla('factura.registrada', factura({ id: 'otra', numero: 2, cufe: CUFE(1) }), 'u_fac', /CUFE ya está registrado/);
  const f = L.estado.facturas.f1;
  assert.equal(f.total, 11_900_000_00);
  assert.equal(N.estadoFactura(f, '2026-01-15'), 'registrada');
  assert.equal(N.estadoFactura(f, '2026-02-10'), 'vencida');
});

test('recaudo parcial con retenciones, saldo y cartera por edades', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura({ retencionGarantia: 500_000_00, fechaLiberacionGarantia: '2026-12-31' }), 'u_fac');
  // El cliente paga 5.000.000 y practica retenciones de renta 4 % e ICA
  await L.emitir(
    'recaudo.registrado',
    {
      id: 'rc1',
      clienteId: 'c1',
      fecha: '2026-02-01',
      valor: 5_000_000_00,
      cuenta: 'Bancolombia 123',
      referencia: 'TRX-1',
      aplicaciones: [{ facturaId: 'f1', valor: 5_000_000_00 }],
      retenciones: [
        { facturaId: 'f1', tipo: 'renta', base: 10_000_000_00, ppm: 40000, valor: 400_000_00 },
        { facturaId: 'f1', tipo: 'ica', base: 10_000_000_00, ppm: 9660, valor: 9_660_000 },
      ],
    },
    'u_tes',
  );
  const f = L.estado.facturas.f1;
  const t = N.totalesFactura(f);
  assert.equal(t.saldo, 11_900_000_00 - 5_000_000_00 - 400_000_00 - 9_660_000);
  assert.equal(t.garantiaPendiente, 500_000_00);
  assert.equal(N.estadoFactura(f, '2026-02-05'), 'con_abonos');
  // Cartera al 15 de marzo: el saldo exigible venció el 9 de febrero (34 días) y la garantía está por vencer
  const c = N.carteraPorEdades(L.estado, '2026-03-15');
  assert.equal(c.totales.d31_60, t.saldoExigible);
  assert.equal(c.totales.por_vencer, 500_000_00);
  assert.equal(c.totales.total, t.saldo);
  // Al corte del 20 de enero aún no había pago
  assert.equal(N.carteraPorEdades(L.estado, '2026-01-20').totales.total, 11_900_000_00);
  // Misma referencia bancaria → rechazo
  await L.falla('recaudo.registrado', { id: 'rc2', clienteId: 'c1', fecha: '2026-02-02', valor: 100, cuenta: 'Bancolombia 123', referencia: 'TRX-1', aplicaciones: [{ facturaId: 'f1', valor: 100 }] }, 'u_tes', /referencia/);
  // Aplicar más que el saldo → rechazo
  await L.falla('recaudo.registrado', { id: 'rc3', clienteId: 'c1', fecha: '2026-02-02', valor: 99_000_000_00, cuenta: 'B', aplicaciones: [{ facturaId: 'f1', valor: 99_000_000_00 }] }, 'u_tes', /su saldo es/);
  // Excedente sin destino → rechazo
  await L.falla('recaudo.registrado', { id: 'rc4', clienteId: 'c1', fecha: '2026-02-02', valor: 200, cuenta: 'B', aplicaciones: [{ facturaId: 'f1', valor: 100 }] }, 'u_tes', /sin aplicar/);
  // Pago del resto: la factura queda pagada
  await L.emitir('recaudo.registrado', { id: 'rc5', clienteId: 'c1', fecha: '2026-03-01', valor: t.saldo, cuenta: 'B', aplicaciones: [{ facturaId: 'f1', valor: t.saldo }] }, 'u_tes');
  assert.equal(N.estadoFactura(f, '2026-03-02'), 'pagada');
  assert.equal(N.carteraPorEdades(L.estado, '2026-03-02').totales.total, 0);
});

test('reversión con doble control y período cerrado', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.emitir('recaudo.registrado', { id: 'rc1', clienteId: 'c1', fecha: '2026-01-20', valor: 1_000_000_00, cuenta: 'B', aplicaciones: [{ facturaId: 'f1', valor: 1_000_000_00 }] }, 'u_tes');
  await L.falla('recaudo.reversado', { recaudoId: 'rc1', motivo: 'error', fecha: '2026-01-21' }, 'u_tes', /no permite/);
  await L.emitir('periodo.cerrado', { periodo: '2026-01' }, 'u_apr');
  await L.falla('recaudo.reversado', { recaudoId: 'rc1', motivo: 'Valor errado', fecha: '2026-01-21' }, 'u_apr', /está cerrado/);
  await L.falla('recaudo.registrado', { id: 'rc2', clienteId: 'c1', fecha: '2026-01-25', valor: 100, cuenta: 'B', aplicaciones: [{ facturaId: 'f1', valor: 100 }] }, 'u_tes', /está cerrado/);
  await L.emitir('recaudo.reversado', { recaudoId: 'rc1', motivo: 'Valor errado', fecha: '2026-02-01' }, 'u_apr');
  assert.equal(N.totalesFactura(L.estado.facturas.f1).saldo, 11_900_000_00);
  await L.falla('recaudo.reversado', { recaudoId: 'rc1', motivo: 'otra vez', fecha: '2026-02-01' }, 'u_apr', /ya fue reversado/);
});

test('notas crédito, débito y anulación', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.falla('nota.registrada', { id: 'n0', clase: 'credito', facturaId: 'f1', numero: 1, cude: CUFE(100), fecha: '2026-01-15', concepto: '9', valor: 100 }, 'u_fac', /Concepto/);
  await L.emitir('nota.registrada', { id: 'n1', clase: 'credito', facturaId: 'f1', prefijo: 'NC', numero: 1, cude: CUFE(101), fecha: '2026-01-15', concepto: '1', valor: 1_000_000_00 }, 'u_fac');
  await L.emitir('nota.registrada', { id: 'n2', clase: 'debito', facturaId: 'f1', prefijo: 'ND', numero: 1, cude: CUFE(102), fecha: '2026-01-16', concepto: '3', valor: 50_000_00 }, 'u_fac');
  assert.equal(N.totalesFactura(L.estado.facturas.f1).saldo, 11_900_000_00 - 1_000_000_00 + 50_000_00);
  const anular = (valor, usuario) => [{ id: 'n3', clase: 'credito', facturaId: 'f1', prefijo: 'NC', numero: 2, cude: CUFE(103), fecha: '2026-01-17', concepto: '2', valor }, usuario];
  const queda = 11_900_000_00 - 1_000_000_00 + 50_000_00;
  await L.falla('nota.registrada', ...anular(1, 'u_apr'), /por el total/);
  await L.falla('nota.registrada', ...anular(queda, 'u_fac'), /la registra un aprobador/);
  await L.emitir('nota.registrada', ...anular(queda, 'u_apr'));
  assert.equal(N.estadoFactura(L.estado.facturas.f1, '2026-03-01'), 'anulada');
  assert.equal(N.carteraPorEdades(L.estado, '2026-03-01').totales.total, 0);
});

test('anticipo: recaudo sin factura y amortización en la factura', async () => {
  const L = await base();
  await L.emitir('recaudo.registrado', { id: 'ant', clienteId: 'c1', proyectoId: 'p1', fecha: '2026-01-05', valor: 3_000_000_00, cuenta: 'B', aplicaciones: [], destinoExcedente: 'anticipo' }, 'u_tes');
  assert.equal(L.estado.saldosFavor.c1.porProyecto.p1, 3_000_000_00);
  await L.falla('factura.registrada', factura({ amortizacionAnticipo: 4_000_000_00 }), 'u_fac', /anticipo disponible/);
  await L.emitir('factura.registrada', factura({ amortizacionAnticipo: 3_000_000_00 }), 'u_fac');
  assert.equal(L.estado.saldosFavor.c1.porProyecto.p1, 0);
  assert.equal(N.totalesFactura(L.estado.facturas.f1).saldo, 8_900_000_00);
  // El anticipo ya usado no se puede reversar sin deshacer su aplicación
  await L.falla('recaudo.reversado', { recaudoId: 'ant', motivo: 'x', fecha: '2026-02-01' }, 'u_apr', /ya se usó/);
});

test('reclasificación de proyecto: solo un aprobador distinto a quien registró', async () => {
  const L = await base();
  await L.emitir('proyecto.registrado', { id: 'p3', codigo: 'OBR-03', nombre: 'Bodega', clienteId: 'c1' }, 'u_fac');
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.falla('factura.reclasificada', { facturaId: 'f1', proyectoId: 'p3', motivo: 'Error' }, 'u_fac', /no permite/);
  await L.falla('factura.reclasificada', { facturaId: 'f1', proyectoId: 'p2', motivo: 'Error' }, 'u_apr', /mismo cliente/);
  await L.emitir('factura.reclasificada', { facturaId: 'f1', proyectoId: 'p3', motivo: 'Se digitó en el proyecto equivocado' }, 'u_apr');
  assert.equal(L.estado.facturas.f1.proyectoId, 'p3');
  assert.equal(L.estado.facturas.f1.reclasificaciones.length, 1);
});

test('bitácora encadenada: detecta alteraciones y huecos, y reconstruye igual', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  const ok = await N.verificarCadena(L.eventos);
  assert.equal(ok.ok, true);
  const otro = N.reconstruir(L.eventos);
  assert.equal(JSON.stringify(otro.facturas), JSON.stringify(L.estado.facturas));
  const alterado = JSON.parse(JSON.stringify(L.eventos));
  alterado.at(-1).datos.items[0].valorUnitario = 1;
  assert.equal((await N.verificarCadena(alterado)).ok, false);
  const hueco = L.eventos.filter((e) => e.seq !== 5);
  assert.equal((await N.verificarCadena(hueco)).ok, false);
});

test('contraseñas PBKDF2', async () => {
  const h = await N.derivarClave('OtraClave123', null, 1000);
  assert.equal(await N.verificarClave('OtraClave123', h), true);
  assert.equal(await N.verificarClave('otraclave123', h), false);
  assert.throws(() => N.validarClaveNueva('corta1'), /10 caracteres/);
  assert.throws(() => N.validarClaveNueva('soloLetrasLargas'), /letras y números/);
});

test('reportes: proyectos, numeración, plazo legal y estado de cuenta', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.emitir('factura.registrada', factura({ numero: 3, cufe: CUFE(3) }), 'u_fac');
  const p = N.resumenProyectos(L.estado).find((x) => x.codigo === 'OBR-01');
  assert.equal(p.facturado, 2 * 11_900_000_00);
  assert.equal(p.porFacturar, 100_000_000_00 - 2 * 11_900_000_00);
  const num = N.controlNumeracion(L.estado, '2026-03-01')[0];
  assert.deepEqual(num.huecos, [2]);
  assert.equal(N.alertasPlazoLegal(L.estado, '2026-03-15').length, 2);
  const ec = N.estadoCuentaCliente(L.estado, 'c1');
  assert.equal(ec.filas.at(-1).saldo, 2 * 11_900_000_00);
  const s = N.sugerirAplicacion(L.estado, 'c1', 12_000_000_00);
  assert.deepEqual(s.aplicaciones.map((a) => a.valor), [11_900_000_00, 100_000_00]);
  const texto = N.csv([{ a: 'x;y', b: 1 }], [{ titulo: 'A', valor: 'a' }, { titulo: 'B', valor: (f) => f.b + 1 }]);
  assert.equal(texto, '﻿A;B\r\n"x;y";2');
});

test('recuperación de la contraseña del administrador con el código', async () => {
  const L = await base();
  const h = (x) => N.derivarClave(x, null, 1000);
  // Sin código definido no se puede
  await L.falla('usuario.clave_recuperada', { id: 'u_admin', claveHash: await h('Nueva2026xx'), recuperacionHash: await h('X') }, '', /no tiene código/);
  // Solo el administrador lo define
  await L.falla('sistema.recuperacion_definida', { recuperacionHash: await h('A') }, 'u_fac', /no permite/);
  const codigo = N.generarCodigoRecuperacion();
  assert.match(codigo, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){4}$/);
  const hashCodigo = await h(N.normalizarCodigo(codigo));
  await L.emitir('sistema.recuperacion_definida', { recuperacionHash: hashCodigo });
  assert.equal(await N.verificarClave(N.normalizarCodigo(codigo.toLowerCase()), L.estado.recuperacion.hash), true);
  // No sirve para usuarios que no son administradores
  await L.falla('usuario.clave_recuperada', { id: 'u_fac', claveHash: await h('Nueva2026xx'), recuperacionHash: await h('B') }, '', /Solo un administrador/);
  // Debe traer un código nuevo distinto
  await L.falla('usuario.clave_recuperada', { id: 'u_admin', claveHash: await h('Nueva2026xx'), recuperacionHash: hashCodigo }, '', /código de recuperación nuevo/);
  const nuevo = await h('OTRO');
  await L.emitir('usuario.clave_recuperada', { id: 'u_admin', claveHash: await h('Nueva2026xx'), recuperacionHash: nuevo }, '');
  assert.equal(await N.verificarClave('Nueva2026xx', L.estado.usuarios.u_admin.claveHash), true);
  assert.equal(L.estado.recuperacion.hash, nuevo, 'el código usado deja de servir');
  assert.match(L.estado.bitacora.at(-1).resumen, /restableció su contraseña/);
  // También se puede definir al iniciar
  const L2 = libro();
  await L2.emitir('sistema.iniciado', { nombre: 'X', recuperacionHash: hashCodigo }, '');
  assert.equal(L2.estado.recuperacion.hash, hashCodigo);
});

/* ═══════════ Correcciones de la revisión (0.3.0) ═══════════ */
const pago = (id, valor, o = {}) => ({ id, clienteId: 'c1', fecha: '2026-01-20', valor, cuenta: 'Bancolombia 1234', aplicaciones: [{ facturaId: 'f1', valor }], ...o });
const nota = (n, valor, o = {}) => ({ id: 'nt' + n, clase: 'credito', facturaId: 'f1', prefijo: 'NC', numero: n, cude: CUFE(500 + n), fecha: '2026-02-01', concepto: '1', valor, ...o });
const saldo = (L, id = 'f1') => N.totalesFactura(L.estado.facturas[id]).saldo;

test('bitácora de la versión 0.2: se lee igual, completa y sin apartar nada', async () => {
  const evs = readFileSync(new URL('./fixtures/bitacora-0.2.jsonl', import.meta.url), 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  assert.equal((await N.verificarCadena(evs)).ok, true);
  const e = N.reconstruir(evs);
  assert.equal(e.cuarentena.length, 0);
  assert.equal(e.facturas.f1.anulada, true);
  assert.equal(N.totalesFactura(e.facturas.f1).saldo, 0);
  assert.equal(e.saldosFavor.c1.porProyecto.p1, 300_000_000, 'el anticipo que la anulación vieja dejaba consumido vuelve al cliente');
  assert.deepEqual(e.idx.refBanco, {}, 'la referencia del pago reversado queda libre');
  assert.equal(e.movimientosBanco.m1.recaudoId, null, 'y el movimiento del banco, por conciliar');
  assert.deepEqual(N.alertasDatos(e, '2026-11-01').map((x) => x.clase), ['moneda', 'roles']);
});

test('un evento que no cumple las reglas se aparta y no bloquea el programa', async () => {
  const L = await base();
  const malos = [];
  const colar = async (tipo, datos, usuario) => {
    const ev = await N.sellarEvento({ seq: L.eventos.length + malos.length, ultimoHash: (malos.at(-1) || L.eventos.at(-1)).hash }, { tipo, datos, usuario, fecha: '2026-12-21T00:00:00Z' });
    malos.push(ev);
  };
  await colar('recaudo.registrado', { id: 'x', clienteId: 'nadie', fecha: '2026-01-01', valor: 1, cuenta: 'B' }, 'u_tes');
  await colar('factura.registrada', factura(), 'u_tes');
  await colar('cliente.actualizado', { id: 'c1', municipio: 'Chía', contactos: [], direccion: 'x'.repeat(900) }, 'u_fac'); // falla a mitad de camino
  await colar('factura.registrada', factura(), 'u_fac');
  const todos = [...L.eventos, ...malos];
  assert.throws(() => N.reconstruir(todos), /Cliente no encontrado/);
  const e = N.reconstruirTolerante(todos);
  assert.deepEqual(e.cuarentena.map((x) => x.tipo), ['recaudo.registrado', 'factura.registrada', 'cliente.actualizado']);
  assert.equal(e.clientes.c1.municipio, '', 'lo que falló a mitad de camino no deja rastro');
  assert.ok(e.facturas.f1, 'lo que sigue sí se aplica');
  assert.equal(e.seq, todos.length);
  assert.equal(e.requiereActualizar, false);
  // Un evento de una versión más nueva: solo consulta
  await colar('contrato.firmado', { id: 1 }, 'u_fac');
  assert.equal(N.reconstruirTolerante([...L.eventos, ...malos]).requiereActualizar, true);
});

test('un pago reversado se puede registrar bien con la misma referencia y vuelve a conciliarse', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.emitir('recaudo.registrado', pago('rc1', 1_000_00, { referencia: 'TRX-9' }), 'u_tes');
  await L.emitir('banco.movimientos_importados', { cuenta: 'Bancolombia 1234', movimientos: [{ id: 'm1', fecha: '2026-01-20', valor: 1_000_00 }] }, 'u_tes');
  await L.emitir('banco.conciliado', { movimientoIds: ['m1'], recaudoIds: ['rc1'] }, 'u_tes');
  await L.falla('recaudo.reversado', { recaudoId: 'rc1', motivo: 'Error', fecha: '2026-01-19' }, 'u_apr', /anterior al pago/);
  await L.emitir('recaudo.reversado', { recaudoId: 'rc1', motivo: 'Factura equivocada', fecha: '2026-01-25' }, 'u_apr');
  assert.equal(L.estado.movimientosBanco.m1.recaudoId, null);
  await L.emitir('recaudo.registrado', pago('rc2', 1_000_00, { referencia: 'TRX-9' }), 'u_tes');
  await L.emitir('banco.conciliado', { movimientoIds: ['m1'], recaudoIds: ['rc2'] }, 'u_tes');
  await L.emitir('banco.conciliacion_deshecha', { recaudoId: 'rc2', motivo: 'No era' }, 'u_tes');
  assert.equal(L.estado.recaudos.rc2.conciliado, null);
});

test('factura en dólares: se registra en pesos con la TRM', async () => {
  const L = await base();
  const items = [{ descripcion: 'Diseño', cantidadMil: 1500, valorUnitario: 1_000_33, ivaPpm: 190000 }, { descripcion: 'Visita', cantidadMil: 1000, valorUnitario: 200_00, ivaTipo: 'excluido' }];
  await L.falla('factura.registrada', factura({ moneda: 'USD', items }), 'u_fac', /TRM/);
  const c = N.convertirDocumento({ items, moneda: 'USD', trm: 4123.45 });
  assert.equal(c.valorMoneda.total, 1500_50 + 285_10 + 200_00);
  assert.equal(c.items[0].valorUnitario, Math.round(1500_50 * 4123.45));
  await L.falla('factura.registrada', factura({ ...c, items, valorMoneda: c.valorMoneda }), 'u_fac', /no corresponde a USD/);
  await L.emitir('factura.registrada', factura(c), 'u_fac');
  const f = L.estado.facturas.f1;
  assert.equal(f.total, Math.round(c.valorMoneda.total * 4123.45));
  assert.equal(f.moneda, 'USD');
  assert.equal(f.sinConvertir, false);
  assert.match(L.estado.bitacora.at(-1).resumen, /USD 1\.985,60 a TRM 4123\.45/);
});

test('otros impuestos, cargos, descuento global y redondeo entran al total; el XML de pruebas no', async () => {
  const L = await base();
  const ajustes = { otrosImpuestos: 800_00, cargos: 100_00, descuentos: 50_00, redondeo: -20 };
  await L.falla('factura.registrada', factura({ ajustes, totalesXml: { total: 11_900_000_00 } }), 'u_fac', /no cuadra/);
  await L.falla('factura.registrada', factura({ ambiente: 'pruebas' }), 'u_fac', /PRUEBAS/);
  await L.emitir('factura.registrada', factura({ ajustes, totalesXml: { total: 11_900_849_80 } }), 'u_fac');
  assert.equal(saldo(L), 11_900_849_80);
});

test('registro de factura digitado mal: otra persona lo anula y se vuelve a registrar', async () => {
  const L = await base();
  await L.emitir('recaudo.registrado', { id: 'ant', clienteId: 'c1', proyectoId: 'p1', fecha: '2026-01-05', valor: 100_00, cuenta: 'B', aplicaciones: [], destinoExcedente: 'anticipo' }, 'u_tes');
  await L.emitir('factura.registrada', factura({ amortizacionAnticipo: 100_00 }), 'u_fac');
  await L.falla('factura.registro_anulado', { facturaId: 'f1', motivo: 'Valor' }, 'u_fac', /no permite/);
  await L.falla('factura.registro_anulado', { facturaId: 'f1' }, 'u_apr', /Motivo/);
  await L.emitir('recaudo.registrado', pago('rc1', 500_00), 'u_tes');
  await L.falla('factura.registro_anulado', { facturaId: 'f1', motivo: 'Valor' }, 'u_apr', /tiene pagos/);
  await L.emitir('recaudo.reversado', { recaudoId: 'rc1', motivo: 'x', fecha: '2026-01-21' }, 'u_apr');
  await L.emitir('factura.registro_anulado', { facturaId: 'f1', motivo: 'Se digitó otro valor' }, 'u_apr');
  assert.equal(L.estado.facturas.f1, undefined);
  assert.equal(N.estadoFactura(N.facturaDe(L.estado, 'f1')), 'descartada');
  assert.equal(L.estado.saldosFavor.c1.porProyecto.p1, 100_00);
  await L.emitir('factura.registrada', factura({ id: 'f1b' }), 'u_fac');
  assert.equal(N.reconstruir(L.eventos).facturas.f1b.consecutivo, 'FE1');
  // Documento y NIT digitados mal
  await L.falla('empresa.nit_corregido', { id: 'e1', nit: '900123457', dv: N.digitoVerificacion('900123457'), motivo: 'x' }, 'u_admin', /ya tiene facturas/);
  await L.emitir('cliente.documento_corregido', { id: 'c1', documento: '860034594', dv: N.digitoVerificacion('860034594'), motivo: 'Mal digitado' }, 'u_apr');
  assert.equal(L.estado.idx.docCliente['NIT:860034594'], 'c1');
  await L.falla('resolucion.registro_anulado', { resolucionId: 'r1', motivo: 'x' }, 'u_admin', /ya tiene facturas/);
});

test('nota crédito sobre una factura pagada: devuelve el anticipo y deja el pago a favor', async () => {
  const L = await base();
  await L.emitir('recaudo.registrado', { id: 'ant', clienteId: 'c1', proyectoId: 'p1', fecha: '2026-01-05', valor: 1_000_000_00, cuenta: 'B', aplicaciones: [], destinoExcedente: 'anticipo' }, 'u_tes');
  await L.emitir('factura.registrada', factura({ amortizacionAnticipo: 1_000_000_00 }), 'u_fac');
  await L.emitir('recaudo.registrado', pago('rc1', 10_500_000_00, { retenciones: [{ facturaId: 'f1', tipo: 'renta', valor: 400_000_00 }] }), 'u_tes');
  assert.equal(saldo(L), 0);
  // Parcial: primero vuelve el anticipo y luego la plata
  await L.emitir('nota.registrada', nota(1, 1_500_000_00), 'u_fac');
  assert.equal(saldo(L), 0);
  assert.deepEqual(L.estado.saldosFavor.c1.porProyecto, { p1: 1_000_000_00, '': 500_000_00 });
  // El saldo a favor se usa y entonces ese pago ya no se puede reversar
  await L.emitir('factura.registrada', factura({ numero: 2, id: 'f2' }), 'u_fac');
  await L.emitir('saldo_favor.aplicado', { facturaId: 'f2', desde: 'saldo_favor', valor: 500_000_00, fecha: '2026-02-02' }, 'u_tes');
  await L.falla('nota.registro_anulado', { notaId: 'nt1', motivo: 'x' }, 'u_apr', /ya se usó/);
  await L.falla('nota.registrada', nota(2, 10_300_000_00), 'u_fac', /corresponden a retenciones/);
  // Anulación total: lo pagado queda a favor y la retención se reversa
  await L.emitir('nota.registrada', nota(3, 10_400_000_00, { concepto: '2' }), 'u_apr');
  assert.equal(saldo(L), 0);
  assert.equal(L.estado.saldosFavor.c1.porProyecto[''], 10_000_000_00);
  assert.equal(L.estado.facturas.f1.retenciones[0].reversado, true);
  assert.equal(N.retencionesPendientesCertificado(L.estado).length, 0);
  // Los cortes anteriores no cambian
  assert.equal(N.carteraPorEdades(L.estado, '2026-01-15').totales.total, 10_900_000_00 + 11_900_000_00);
  // Se deshace la anulación y todo vuelve
  await L.falla('nota.registro_anulado', { notaId: 'nt3', motivo: 'Era otra factura' }, 'u_apr', /no puede anular su registro/);
  await L.emitir('usuario.creado', { id: 'u_apr2', usuario: 'apr2', nombre: 'Gerente', roles: ['aprobador'], claveHash: L.estado.usuarios.u_apr.claveHash });
  await L.emitir('nota.registro_anulado', { notaId: 'nt3', motivo: 'Era otra factura' }, 'u_apr2');
  assert.equal(L.estado.facturas.f1.anulada, false);
  assert.equal(L.estado.facturas.f1.retenciones[0].reversado, false);
  assert.equal(L.estado.saldosFavor.c1.porProyecto[''], 0);
  assert.equal(saldo(L), 0);
});

test('reversar un pago cuya plata pasó a saldo a favor también recoge ese saldo', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.emitir('recaudo.registrado', pago('rc1', 11_900_000_00), 'u_tes');
  await L.emitir('nota.registrada', nota(1, 900_000_00), 'u_fac');
  assert.equal(L.estado.saldosFavor.c1.total, 900_000_00);
  await L.emitir('recaudo.reversado', { recaudoId: 'rc1', motivo: 'Cheque devuelto', fecha: '2026-02-05' }, 'u_apr');
  assert.equal(L.estado.saldosFavor.c1.total, 0);
  assert.equal(saldo(L), 11_000_000_00);
});

test('una reversión cuenta en su mes: los meses anteriores no cambian', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.emitir('recaudo.registrado', pago('rc1', 1_000_000_00), 'u_tes');
  const enero = () => N.resumenGeneral(L.estado, { desde: '2026-01-01', hasta: '2026-01-31', hoy: '2026-03-01' });
  const antes = enero();
  const cartera = N.carteraPorEdades(L.estado, '2026-01-31').totales.total;
  await L.emitir('recaudo.reversado', { recaudoId: 'rc1', motivo: 'Error', fecha: '2026-02-10' }, 'u_apr');
  assert.equal(enero().recaudado, antes.recaudado);
  assert.equal(N.carteraPorEdades(L.estado, '2026-01-31').totales.total, cartera);
  const feb = N.resumenGeneral(L.estado, { desde: '2026-02-01', hasta: '2026-02-28', hoy: '2026-03-01' });
  assert.equal(feb.recaudado, -1_000_000_00);
  assert.equal(feb.recibido, -1_000_000_00);
  const ec = N.estadoCuentaCliente(L.estado, 'c1');
  assert.deepEqual(ec.filas.map((f) => f.tipo), ['Factura', 'Pago', 'Reversión: pago']);
  assert.equal(ec.saldo, 11_900_000_00);
});

test('fechas: ni futuras, ni pagos antes de la factura, ni meses sin terminar', async () => {
  const L = await base();
  await L.falla('factura.registrada', factura({ fechaEmision: '2027-01-10', fechaVencimiento: '2027-02-10' }), 'u_fac', /futura/);
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.falla('recaudo.registrado', pago('r', 100, { fecha: '2026-01-09' }), 'u_tes', /anterior a la factura/);
  await L.falla('recaudo.registrado', pago('r', 100, { fecha: '2027-01-09' }), 'u_tes', /futura/);
  await L.falla('periodo.cerrado', { periodo: '2026-12' }, 'u_apr', /ya terminaron/);
  await L.falla('periodo.cerrado', { periodo: '2026-13' }, 'u_apr', /ya terminaron/);
});

test('RADIAN en orden y aceptación tácita a los 3 días hábiles', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  const ev = (codigo, fecha) => [{ facturaId: 'f1', codigo, fecha }, 'u_fac'];
  await L.falla('factura.evento_radian', ...ev('033', '2026-01-20'), /Primero registre «Recibo/);
  await L.emitir('factura.evento_radian', ...ev('030', '2026-01-12'));
  await L.falla('factura.evento_radian', ...ev('032', '2026-01-11'), /anterior a «Acuse/);
  await L.emitir('factura.evento_radian', ...ev('032', '2026-01-15')); // jueves
  await L.falla('factura.evento_radian', ...ev('034', '2026-01-19'), /desde el 2026-01-20/);
  await L.emitir('factura.evento_radian', ...ev('034', '2026-01-20'));
  assert.equal(N.esHabil('2026-01-12'), false, 'Reyes se corre al lunes');
  assert.equal(N.esHabil('2026-04-03'), false, 'Viernes Santo');
  assert.equal(N.esHabil('2026-06-15'), false, 'Sagrado Corazón');
  assert.equal(N.sumarHabiles('2026-01-09', 1), '2026-01-13');
});

test('roles que se controlan entre sí piden una excepción escrita', async () => {
  const L = await base();
  const u = { id: 'u2', usuario: 'dos', nombre: 'Dos', roles: ['facturacion', 'tesoreria'], claveHash: await N.derivarClave('x', null, 1) };
  await L.falla('usuario.creado', u, 'u_admin', /factura y también recibe la plata/);
  await L.emitir('usuario.creado', { ...u, excepcion: 'Somos solo dos personas' }, 'u_admin');
  await L.falla('usuario.actualizado', { id: 'u_admin', roles: ['administrador', 'tesoreria'], excepcion: 'Urgente' }, 'u_admin', /no se asigna a sí mismo/);
  assert.equal(N.alertasDatos(L.estado, '2026-05-01')[0].clase, 'roles');
});

test('un mismo pago dos veces pide confirmación', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.emitir('recaudo.registrado', pago('a', 1000_00), 'u_tes');
  await L.falla('recaudo.registrado', pago('b', 1000_00), 'u_tes', /Ya hay un pago de este cliente/);
  await L.falla('recaudo.registrado', pago('b', 1000_00, { cuenta: 'BANCOLOMBIA  1234', referencia: 'Z' }), 'u_tes', /Ya hay un pago/);
  await L.emitir('recaudo.registrado', pago('b', 1000_00, { confirmaRepetido: true }), 'u_tes');
});

test('dos empresas: los anticipos y saldos a favor no se cruzan', async () => {
  const L = await base();
  await L.emitir('empresa.registrada', { id: 'e2', nit: '830077655', dv: N.digitoVerificacion('830077655'), razonSocial: 'OTRA SAS' });
  await L.falla('recaudo.registrado', { id: 'x', clienteId: 'c1', fecha: '2026-01-05', valor: 500_00, cuenta: 'B', destinoExcedente: 'saldo_favor' }, 'u_tes', /qué empresa/);
  await L.emitir('recaudo.registrado', { id: 'x', empresaId: 'e2', clienteId: 'c1', proyectoId: 'p1', fecha: '2026-01-05', valor: 500_00, cuenta: 'B', destinoExcedente: 'anticipo' }, 'u_tes');
  await L.falla('factura.registrada', factura({ amortizacionAnticipo: 500_00 }), 'u_fac', /solo tiene \$ 0 de anticipo/);
  assert.equal(N.saldoFavorDisponible(L.estado, 'c1', 'p1', 'e2'), 500_00);
  assert.equal(N.saldoFavorDisponible(L.estado, 'c1', 'p1', 'e1'), 0);
  assert.equal(N.saldoFavorDisponible(L.estado, 'c1', 'p1'), 500_00);
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.falla('saldo_favor.aplicado', { facturaId: 'f1', desde: 'anticipo', valor: 500_00, fecha: '2026-01-11' }, 'u_tes', /con ARKEN SAS/);
  assert.equal(N.resumenGeneral(L.estado, { desde: '2026-01-01', hasta: '2026-01-31', hoy: '2026-02-01', empresaId: 'e2' }).facturado, 0);
});

test('conciliación: cuenta correcta, varios pagos en un movimiento y comisión declarada', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  await L.emitir('recaudo.registrado', pago('a', 1000_00), 'u_tes');
  await L.emitir('recaudo.registrado', pago('b', 2000_00), 'u_tes');
  await L.emitir('recaudo.registrado', pago('c', 5000_00), 'u_tes');
  await L.emitir('banco.movimientos_importados', { cuenta: 'bancolombia *1234', movimientos: [{ id: 'm', fecha: '2026-01-21', valor: 3000_00 }, { id: 'k', fecha: '2026-01-21', valor: 4990_00 }] }, 'u_tes');
  await L.emitir('banco.movimientos_importados', { cuenta: 'Davivienda 88', movimientos: [{ id: 'z', fecha: '2026-01-21', valor: 1000_00 }] }, 'u_tes');
  await L.falla('banco.conciliado', { movimientoIds: ['z'], recaudoIds: ['a'] }, 'u_tes', /el movimiento es de «Davivienda 88»/);
  const p = N.parejasBanco(L.estado);
  assert.equal(p.seguras.length, 0);
  assert.deepEqual(p.grupos.map((g) => [g.movs.map((m) => m.id), g.recs.map((r) => r.id)]), [[['m'], ['a', 'b']]]);
  await L.emitir('banco.conciliado', { movimientoIds: ['m'], recaudoIds: ['a', 'b'] }, 'u_tes');
  await L.falla('banco.conciliado', { movimientoIds: ['k'], recaudoIds: ['c'] }, 'u_tes', /no son del mismo valor/);
  await L.emitir('banco.conciliado', { movimientoIds: ['k'], recaudoIds: ['c'], comision: 10_00 }, 'u_tes');
  await L.emitir('banco.conciliacion_deshecha', { recaudoId: 'a', motivo: 'x' }, 'u_tes');
  assert.equal(L.estado.recaudos.b.conciliado, null, 'se suelta el grupo completo');
});

test('garantía: no vence hasta que se libera', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura({ retencionGarantia: 500_000_00 }), 'u_fac');
  await L.emitir('recaudo.registrado', pago('a', 11_400_000_00), 'u_tes');
  const f = L.estado.facturas.f1;
  assert.equal(N.estadoFactura(f, '2026-12-01'), 'garantia');
  const r = () => N.resumenGeneral(L.estado, { desde: '2026-01-01', hasta: '2026-12-31', hoy: '2026-12-01' });
  assert.equal(r().vencido, 0);
  await L.emitir('factura.garantia_liberada', { facturaId: 'f1', fecha: '2026-10-01' }, 'u_fac');
  assert.equal(r().vencido, 500_000_00);
  assert.equal(N.carteraPorEdades(L.estado, '2026-12-01').totales.vencido, r().vencido, 'el tablero y la cartera dicen lo mismo');
  assert.equal(N.estadoFactura(f, '2026-12-01'), 'vencida');
});

test('retenciones por fecha: Decreto 572, su suspensión y su regreso', async () => {
  const L = await base();
  const base3uvt = (fecha) => N.sugerirRetenciones(L.estado, { clienteId: 'c1', fecha, baseAntesIva: 155_000_00, iva: 0, conceptoRetencion: 'SERV-D' }).retenciones.length;
  assert.deepEqual(['2025-05-31', '2025-06-01', '2026-05-07', '2026-05-08', '2026-06-30', '2026-07-01'].map(base3uvt), [0, 1, 1, 0, 0, 1]);
  await L.emitir('parametro.registrado', { clase: 'conceptoRetencion', codigo: 'SERV-D', nombre: 'Servicios', ppm: 45000, baseUvt: 2, desde: '2026-12-01' }, 'u_apr');
  assert.equal(N.conceptoVigente(L.estado, 'SERV-D', '2026-11-30').ppm, 40000);
  assert.equal(N.conceptoVigente(L.estado, 'SERV-D', '2026-12-01').ppm, 45000);
  // Año sin UVT: usa la anterior y lo dice
  const s = N.sugerirRetenciones(L.estado, { clienteId: 'c1', fecha: '2027-01-05', baseAntesIva: 10_000_000_00, iva: 0, conceptoRetencion: 'SERV-D' });
  assert.equal(s.retenciones.length, 1);
  assert.match(s.avisos[0], /Falta la UVT de 2027.*provisional/);
});

test('ReteICA por municipio y régimen simple', async () => {
  const L = await base();
  const s = (o) => N.sugerirRetenciones(L.estado, { clienteId: 'c1', empresaId: 'e1', proyectoId: 'p1', fecha: '2026-10-10', baseAntesIva: 10_000_000_00, iva: 1_900_000_00, conceptoRetencion: 'SERV-D', ...o });
  const ica = (x) => (x.retenciones.find((r) => r.tipo === 'ica') || {}).valor;
  assert.equal(ica(s()), 96_600_00);
  await L.emitir('proyecto.actualizado', { id: 'p1', municipio: 'Chía' }, 'u_fac');
  assert.equal(ica(s()), undefined);
  assert.match(s().avisos.join(' '), /No hay tarifa de ReteICA de ARKEN SAS para Chía/);
  await L.emitir('parametro.registrado', { clase: 'ica', empresaId: 'e1', municipio: 'CHIA', ppm: 7000, baseUvt: 4, desde: '2026-01-01' }, 'u_apr');
  assert.equal(ica(s()), 70_000_00);
  await L.emitir('empresa.actualizada', { id: 'e1', regimen: 'Régimen SIMPLE de tributación' });
  assert.deepEqual(s().retenciones.map((r) => r.tipo), ['iva']);
  assert.match(s().avisos.join(' '), /art\. 911/);
});

test('avance del contrato: con o sin IVA según lo pactado', async () => {
  const L = await base();
  await L.emitir('proyecto.registrado', { id: 'p9', codigo: 'SIN-IVA', nombre: 'x', clienteId: 'c1', valorContratado: 20_000_000_00, valorIncluyeIva: false }, 'u_fac');
  await L.emitir('factura.registrada', factura({ proyectoId: 'p9' }), 'u_fac');
  const p = N.resumenProyectos(L.estado).find((x) => x.codigo === 'SIN-IVA');
  assert.equal(p.pctFacturado, 0.5);
  assert.equal(p.porFacturar, 10_000_000_00);
});

test('Excel: un nombre que empieza por «=» no se ejecuta como fórmula', () => {
  const t = N.csv([{ a: '=HYPERLINK("x")', b: '-1500,50', c: '@SUM(1)' }], ['a', 'b', 'c'].map((k) => ({ titulo: k, valor: k })));
  assert.match(t, /"'=HYPERLINK\(""x""\)";-1500,50;'@SUM\(1\)$/);
});

test('soportes: se agregan después de registrar, sin quitar los que hay', async () => {
  const L = await base();
  await L.emitir('factura.registrada', factura(), 'u_fac');
  const a = { hash: 'a'.repeat(64), nombre: 'factura.pdf' };
  await L.emitir('soporte.agregado', { de: 'factura', id: 'f1', adjunto: a }, 'u_tes');
  await L.falla('soporte.agregado', { de: 'factura', id: 'f1', adjunto: a }, 'u_tes', /ya está adjunto/);
  assert.equal(L.estado.facturas.f1.adjuntos.length, 1);
});
