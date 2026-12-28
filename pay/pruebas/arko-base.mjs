// ARKEN PAY · libro de ejemplo y conversación simulada para las pruebas de ARKO.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const req = createRequire(import.meta.url);
export const N = req('../nucleo/arken-pay-nucleo.js');
export const X = req('../nucleo/arken-pay-xml.js');
const { DOMParser } = req('@xmldom/xmldom'); // el de la app es el de Chromium
{
  // xmldom entrega listas que no se recorren con for…of y no trae «children», como sí el navegador
  const d = new DOMParser().parseFromString('<a><b/></a>', 'text/xml');
  for (const l of [d.getElementsByTagNameNS('*', 'b'), d.childNodes]) for (let p = Object.getPrototypeOf(l); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) p[Symbol.iterator] ??= function* () { for (let i = 0; i < this.length; i++) yield this.item(i); };
  Object.defineProperty(Object.getPrototypeOf(d.documentElement), 'children', { get() { return [...this.childNodes].filter((n) => n.nodeType === 1); } });
}
export const leerXml = (t) => X.leer(t, DOMParser);
export const Arko = req('../nucleo/arko.js');
export const HOY = '2026-12-15'; // martes
export const CUFE = (n) => n.toString(16).padStart(96, 'a');
export const XML = readFileSync(new URL('./fixtures/FE2-attached.xml', import.meta.url), 'utf8');

const M = 1_000_000_00;
const item = (base, ivaPpm = 190000) => [{ descripcion: 'Avance de obra', cantidadMil: 1000, valorUnitario: base, ivaPpm }];
const RETS = (base) => [
  { tipo: 'renta', base, ppm: 20000, valor: N.aplicarTarifa(base, 20000) },
  { tipo: 'ica', base, ppm: 9660, valor: N.aplicarTarifa(base, 9660) },
];

/** Libro con tres clientes, cuatro proyectos y siete facturas a 15 de diciembre de 2026. */
export async function libro({ vacio = false } = {}) {
  const estado = N.crearEstado();
  let reloj = Date.parse('2026-12-15T13:00:00Z');
  const emitir = async (tipo, datos, usuario = 'u_admin') => {
    const ev = await N.sellarEvento(estado, { tipo, datos, usuario, fecha: new Date((reloj += 60000)).toISOString() });
    N.aplicar(estado, ev);
    return ev;
  };
  const clave = await N.derivarClave('ClaveSegura2026', null, 1000);
  await emitir('sistema.iniciado', { nombre: 'Prueba' }, '');
  await emitir('usuario.creado', { id: 'u_admin', usuario: 'admin', nombre: 'Adriana Admin', roles: ['administrador'], claveHash: clave }, '');
  await emitir('usuario.creado', { id: 'u_op', usuario: 'olga', nombre: 'Olga Operadora', roles: ['facturacion', 'tesoreria'], excepcion: 'Prueba: una sola persona', claveHash: clave });
  await emitir('usuario.creado', { id: 'u_apr', usuario: 'pedro', nombre: 'Pedro Contador', roles: ['aprobador'], claveHash: clave });
  await emitir('usuario.creado', { id: 'u_con', usuario: 'carla', nombre: 'Carla Consulta', roles: ['consulta'], claveHash: clave });
  if (vacio) return { estado, emitir };
  await emitir('empresa.registrada', { id: 'e1', nit: '900123456', dv: 8, razonSocial: 'ARKEN SAS', icaPpm: 9660, conceptoRetencion: 'CONSTR' });
  await emitir('resolucion.registrada', { id: 'r1', empresaId: 'e1', numero: '18764000000001', fecha: '2025-12-01', prefijo: 'FE', desde: 1, hasta: 1000, vigenciaDesde: '2025-12-01', vigenciaHasta: '2027-12-01' }, 'u_op');
  const cli = (id, documento, razonSocial, o) => emitir('cliente.registrado', { id, tipoDocumento: 'NIT', documento, dv: N.digitoVerificacion(documento), razonSocial, plazoDias: 30, ...o }, 'u_op');
  await cli('c1', '860034313', 'Constructora Andina S.A.S.', { retieneRenta: true, retieneIca: true, contactos: [{ nombre: 'Marta', correo: 'pagos@andina.co', telefono: '' }] });
  await cli('c2', '899999001', 'Municipio de Chía', { plazoDias: 60 });
  await cli('c3', '800197268', 'Inversiones El Roble Ltda');
  const pro = (id, codigo, nombre, clienteId, o) => emitir('proyecto.registrado', { id, codigo, nombre, clienteId, ...o }, 'u_op');
  await pro('p1', 'PRY-01', 'Torre Norte', 'c1', { valorContratado: 500 * M });
  await pro('p2', 'PRY-02', 'Bodega Sur', 'c1');
  await pro('p3', 'PRY-03', 'Parque Central', 'c2', { valorContratado: 200 * M, garantiaPpm: 50000 });
  await pro('p4', 'PRY-04', 'Casa Roble', 'c3');
  const fac = (numero, clienteId, proyectoId, base, fechaEmision, fechaVencimiento, o = {}) => emitir('factura.registrada', { id: 'f' + numero, empresaId: 'e1', clienteId, proyectoId, resolucionId: 'r1', prefijo: 'FE', numero, cufe: CUFE(numero), fechaEmision, fechaVencimiento, items: item(base), ...o }, 'u_op');
  await fac(10, 'c1', 'p1', 10 * M, '2026-10-05', '2026-11-04', { retencionesEsperadas: RETS(10 * M) });
  await fac(11, 'c1', 'p1', 20 * M, '2026-11-10', '2026-12-10', { retencionesEsperadas: RETS(20 * M) });
  await fac(12, 'c2', 'p3', 30 * M, '2026-11-20', '2027-01-19', { retencionGarantia: 1.5 * M });
  await fac(13, 'c3', 'p4', 5 * M, '2026-12-01', '2026-12-18');
  await fac(15, 'c3', 'p4', 1 * M, '2026-12-05', '2027-01-04');
  await emitir('recaudo.registrado', { id: 'rec1', clienteId: 'c3', fecha: '2026-12-09', valor: 1.19 * M, cuenta: 'Bancolombia 1234', medio: 'Transferencia', referencia: 'TR-1', aplicaciones: [{ facturaId: 'f15', valor: 1.19 * M }], retenciones: [] }, 'u_op');
  await emitir('recaudo.registrado', { id: 'rec2', clienteId: 'c1', fecha: '2026-11-15', valor: 30 * M, cuenta: 'Bancolombia 1234', medio: 'Transferencia', referencia: 'TR-2', proyectoId: 'p1', aplicaciones: [], retenciones: [], destinoExcedente: 'anticipo' }, 'u_op');
  return { estado, emitir };
}

/** ARKO con un usuario del libro; di() escribe, toca() pulsa una opción. */
export async function charla(usuario = 'u_op', opciones = {}) {
  const L = opciones.libro || (await libro(opciones));
  const visto = { ir: [], abrir: [], exportar: [], emitidos: [] };
  const mem = {};
  const dep = {
    empresa: () => opciones.empresa || '',
    estado: () => L.estado,
    usuario: () => L.estado.usuarios[usuario],
    hoy: () => HOY,
    hora: () => 9,
    emitir: async (tipo, datos) => {
      if (opciones.fallaEn && visto.emitidos.length === opciones.fallaEn) throw new Error('Se cayó la conexión.');
      const ev = await L.emitir(tipo, datos, usuario);
      visto.emitidos.push(ev);
      return ev;
    },
    leerXml: leerXml,
    leerExtracto: async (texto, cuenta) => texto.trim().split('\n').slice(1).map((l, i) => { const [fecha, descripcion, referencia, valor] = l.split(';'); return { id: 'm' + i + valor, fecha, descripcion, referencia, valor: N.aCentavos(valor) }; }),
    memoria: { get: (k, d) => mem[k] ?? d, set: (k, v) => (mem[k] = v) },
    app: {
      ir: (v) => visto.ir.push(v),
      abrir: (k, id) => visto.abrir.push([k, id]),
      adjuntar: () => visto.abrir.push(['adjuntar']),
      exportar: async (n, c) => visto.exportar.push([n, c]),
      reporte: async (...k) => visto.exportar.push(k),
      verificar: async () => ({ ok: true, eventos: L.estado.seq }),
    },
  };
  const arko = Arko.crear(dep);
  const c = { L, E: L.estado, dep, arko, visto, bloques: [] };
  const anotar = (r) => ((c.bloques = r), texto(r));
  c.di = async (s) => anotar(await arko.recibir(s));
  c.toca = async (n) => {
    const o = c.bloques.flatMap((b) => (b.t === 'ops' ? b.ops : [])).find((x) => x.n.includes(n));
    if (!o) throw new Error(`No hay opción «${n}» en: ${texto(c.bloques)}`);
    return anotar(await arko.elegir(o));
  };
  c.adjunta = async (...a) => anotar(await arko.adjuntar(a));
  return c;
}

/** Los bloques como texto corrido, para comparar. */
export const texto = (bloques) =>
  bloques
    .map((b) => {
      const tab = (t) => [t.cols.map((c) => c.n).join(' | '), ...t.filas.map((f) => f.join(' | '))].join('\n');
      if (b.t === 'texto' || b.t === 'copiar') return b.texto;
      if (b.t === 'tabla') return tab(b);
      if (b.t === 'kv') return [`[${b.titulo}]`, ...b.filas.map((f) => f.join(': ')), b.tabla ? tab(b.tabla) : '', ...(b.avisos || []).map((a) => '⚠ ' + a)].filter(Boolean).join('\n');
      return '‹' + b.ops.map((o) => o.n + (o.det ? ` (${o.det})` : '')).join(' · ') + '›';
    })
    .join('\n');
