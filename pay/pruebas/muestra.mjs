// Base de muestra con dos empresas y datos de varios meses, hecha con el mismo guardián de la app.
// La usan las pruebas de interfaz; ninguna cifra ni nombre es real.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const N = require('../nucleo/arken-pay-nucleo.js');
const { crearGuardian } = require('../nucleo/arken-pay-guardian.js');

export const CLAVE = 'Muestra2026x';
export async function crearMuestra({ facturas = 24 } = {}) {
  const eventos = [];
  const almacen = {
    modo: 'navegador',
    leer: async (d) => Object.assign(eventos.slice(d), { total: eventos.length }),
    agregar: async (e) => (eventos.push(e), { ok: true }),
    documentos: { guardar: async () => ({ ok: true }), leer: async () => null },
  };
  const g = crearGuardian({ N, almacen });
  await g.instalar({ instalacion: 'Muestra', nombre: 'Gerente Muestra', usuario: 'gerente', clave: CLAVE });
  await g.ingresar({ usuario: 'gerente', clave: CLAVE });
  const em = (tipo, datos) => g.emitir({ tipo, datos });
  const nit = (n) => ({ nit: n, dv: N.digitoVerificacion(n) });
  await em('empresa.registrada', { id: 'emp1', ...nit('900123456'), razonSocial: 'PROYECTOS UNO S.A.S.', municipio: 'Bogotá D.C.', icaPpm: 9660, conceptoRetencion: 'SERV-D', ciiu: '7110' });
  await em('empresa.registrada', { id: 'emp2', ...nit('901555777'), razonSocial: 'OBRAS DOS S.A.S.', municipio: 'Medellín', regimen: 'Régimen simple', conceptoRetencion: 'CONSTR' });
  for (const [id, emp, pre] of [['res1', 'emp1', 'FE'], ['res2', 'emp2', 'OB']]) await em('resolucion.registrada', { id, empresaId: emp, numero: '1876400000' + id.slice(-1), fecha: '2026-01-05', prefijo: pre, desde: 1, hasta: 5000, vigenciaDesde: '2026-01-05', vigenciaHasta: '2028-01-05' });
  for (const [i, r] of ['CONSTRUCTORA ANDINA S.A.', 'INVERSIONES EL ROBLE S.A.S.', 'ALCALDÍA DE EJEMPLO'].entries()) {
    const doc = ['860034313', '890900943', '899999061'][i];
    await em('cliente.registrado', { id: 'cli' + (i + 1), tipoDocumento: 'NIT', documento: doc, dv: N.digitoVerificacion(doc), razonSocial: r, municipio: 'Bogotá D.C.', plazoDias: 30, retieneRenta: true, retieneIva: i !== 1, retieneIca: i === 0, granEmpresa: i === 0 });
    await em('proyecto.registrado', { id: 'pro' + (i + 1), codigo: `P-00${i + 1}`, nombre: ['Torre Norte, diseño estructural', 'Bodega Funza', 'Colegio municipal'][i], clienteId: 'cli' + (i + 1), empresaId: i === 2 ? 'emp2' : 'emp1', valorContratado: 40000000000, valorIncluyeIva: false, garantiaPpm: i === 0 ? 50000 : 0, municipio: i === 2 ? 'Medellín' : '' });
  }
  for (const [u, nombre, roles] of [['factura', 'Facturación Muestra', ['facturacion']], ['tesoro', 'Tesorería Muestra', ['tesoreria']], ['aprueba', 'Aprobador Muestra', ['aprobador']]]) await em('usuario.creado', { id: 'u_' + u, usuario: u, nombre, roles, clave: 'Temporal2026' });
  const como = async (u) => {
    g.salir();
    const s = await g.ingresar({ usuario: u, clave: CLAVE }).catch(() => g.ingresar({ usuario: u, clave: 'Temporal2026' }));
    if (s.debeCambiarClave) await em('usuario.clave_cambiada', { id: s.id, clave: CLAVE, claveActual: 'Temporal2026' });
  };
  const hoy = N.hoyColombia();
  await como('factura');
  const fs = [];
  let n = { emp1: 0, emp2: 0 };
  for (let i = 0; i < facturas; i++) {
    const c = i % 3;
    const emp = c === 2 ? 'emp2' : 'emp1';
    const fecha = N.sumarDias(hoy, -Math.round(((facturas - i) * 300) / facturas) - 1);
    if (fecha < '2026-01-06') continue;
    const valor = (500 + ((i * 137) % 900)) * 1000000;
    const ret = N.sugerirRetenciones(N.reconstruirTolerante(eventos), { clienteId: 'cli' + (c + 1), empresaId: emp, proyectoId: 'pro' + (c + 1), fecha, baseAntesIva: valor, iva: Math.round(valor * 0.19), conceptoRetencion: 'SERV-D' }).retenciones;
    const f = { id: 'fac' + i, empresaId: emp, clienteId: 'cli' + (c + 1), proyectoId: 'pro' + (c + 1), resolucionId: emp === 'emp1' ? 'res1' : 'res2', prefijo: emp === 'emp1' ? 'FE' : 'OB', numero: ++n[emp], cufe: (i + 1).toString(16).padStart(96, '0'), fechaEmision: fecha, fechaVencimiento: N.sumarDias(fecha, 30), items: [{ descripcion: `Avance ${i + 1}`, cantidadMil: 1000, valorUnitario: valor, ivaPpm: 190000, ivaTipo: 'gravado' }], retencionesEsperadas: ret, retencionGarantia: c === 0 ? Math.round(valor * 0.05) : 0 };
    await em('factura.registrada', f);
    fs.push({ ...f, total: valor + Math.round(valor * 0.19) });
  }
  await como('tesoro');
  for (const [i, f] of fs.entries()) {
    if (i % 4 === 3) continue;
    const ret = f.retencionesEsperadas.map((r) => ({ facturaId: f.id, ...r }));
    const valor = f.total - f.retencionGarantia - ret.reduce((s, r) => s + r.valor, 0);
    const fecha = [N.sumarDias(f.fechaEmision, 25), hoy].sort()[0];
    await em('recaudo.registrado', { id: 'rec' + i, clienteId: f.clienteId, empresaId: f.empresaId, fecha, valor, cuenta: 'Bancolombia 1234', medio: 'Transferencia', referencia: 'TRF' + i, aplicaciones: [{ facturaId: f.id, valor }], retenciones: ret });
  }
  await em('recaudo.registrado', { id: 'recA', clienteId: 'cli2', empresaId: 'emp1', proyectoId: 'pro2', fecha: hoy, valor: 1500000000, cuenta: 'Bancolombia 1234', medio: 'Transferencia', referencia: 'ANT-1', aplicaciones: [], retenciones: [], destinoExcedente: 'anticipo' });
  await como('aprueba'); // deja puesta su contraseña definitiva
  g.salir();
  return eventos;
}
