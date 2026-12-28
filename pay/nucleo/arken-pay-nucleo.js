/* ARKEN PAY · núcleo
 *
 * Reglas de negocio, tributarias y de cartera, sin pantalla ni almacenamiento. Lo usan el programa
 * (navegador / app de escritorio) y las pruebas de Node, la misma copia del código.
 *
 * Principios:
 *  · El dinero se maneja en CENTAVOS ENTEROS (Number seguro hasta 90 billones de pesos). Nunca
 *    coma flotante para montos.
 *  · Las tarifas se manejan en PARTES POR MILLÓN (ppm): 19 % = 190000; 9,66 ‰ = 9660.
 *  · Todo cambio es un EVENTO que se agrega a una bitácora encadenada (hash SHA-256). Nada se borra
 *    ni se edita: una factura se ajusta con notas, un recaudo errado se reversa.
 *  · El estado (facturas, saldos, cartera) se reconstruye aplicando los eventos en orden. Cada
 *    evento se valida contra el estado antes de aceptarse.
 */
(function (raiz, fabrica) {
  const N = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = N;
  else raiz.ArkenPayNucleo = N;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Versión de las reglas con que se escribe cada evento (datos.esquema). Los eventos de las versiones
  // 0.1 y 0.2 no la traen: se leen con las reglas de entonces, para que ningún dato viejo se pierda.
  const VERSION_ESQUEMA = 2;
  const estricto = (ev) => Number((ev.datos && ev.datos.esquema) || 1) >= 2;

  /* ═══════════════  Errores  ═══════════════ */
  class ErrorNegocio extends Error {
    constructor(mensaje, codigo) {
      super(mensaje);
      this.name = 'ErrorNegocio';
      this.codigo = codigo || 'regla';
    }
  }
  const exigir = (cond, mensaje, codigo) => {
    if (!cond) throw new ErrorNegocio(mensaje, codigo);
  };

  /* ═══════════════  Dinero y tarifas  ═══════════════ */
  const MILLON = 1000000n;

  /** Redondeo «mitad hacia arriba» (en valor absoluto) de numerador/denominador, ambos BigInt. */
  function dividirRedondeando(num, den) {
    if (den < 0n) {
      num = -num;
      den = -den;
    }
    const neg = num < 0n;
    const a = neg ? -num : num;
    const q = a / den;
    const r = a % den;
    const res = r * 2n >= den ? q + 1n : q;
    return neg ? -res : res;
  }

  /** Aplica una tarifa en ppm a un valor en centavos, con redondeo mitad hacia arriba al centavo. */
  function aplicarTarifa(centavos, ppm) {
    exigir(Number.isSafeInteger(centavos), 'Valor en centavos inválido.');
    exigir(Number.isSafeInteger(ppm) && ppm >= 0, 'Tarifa inválida.');
    return Number(dividirRedondeando(BigInt(centavos) * BigInt(ppm), MILLON));
  }

  /** Redondea centavos al peso entero (mitad hacia arriba). La DIAN acepta retenciones en pesos. */
  function redondearAPeso(centavos) {
    return Number(dividirRedondeando(BigInt(centavos), 100n)) * 100;
  }

  /**
   * Convierte un texto o número en centavos. Acepta formato colombiano («$ 1.234.567,89»),
   * formato con punto decimal («1234567.89») y números. Nunca pasa por coma flotante.
   */
  function aCentavos(valor) {
    if (valor === null || valor === undefined || valor === '') return 0;
    if (typeof valor === 'number') {
      exigir(Number.isFinite(valor), 'Valor no numérico.');
      return aCentavos(valor.toFixed(2));
    }
    let s = String(valor).trim().replace(/\s|\$|COP/gi, '');
    let neg = false;
    if (s.startsWith('(') && s.endsWith(')')) {
      neg = true;
      s = s.slice(1, -1);
    }
    if (s.startsWith('-')) {
      neg = !neg;
      s = s.slice(1);
    }
    exigir(/^[\d.,]+$/.test(s), `«${valor}» no es un valor válido.`, 'formato');
    const ultimaComa = s.lastIndexOf(',');
    const ultimoPunto = s.lastIndexOf('.');
    let entero, dec;
    if (ultimaComa >= 0 && ultimaComa > ultimoPunto) {
      // coma decimal (formato colombiano)
      entero = s.slice(0, ultimaComa).replace(/\./g, '');
      dec = s.slice(ultimaComa + 1);
    } else if (ultimoPunto >= 0) {
      const partes = s.split('.');
      // «1.234.567» o «1.234» (miles con punto, formato colombiano) vs «1234.56» (punto decimal).
      // Un solo punto seguido de exactamente 3 cifras se lee como separador de miles.
      if (partes.length > 2 || (partes.length === 2 && partes[1].length === 3 && ultimaComa < 0)) {
        entero = s.replace(/\./g, '').replace(/,/g, '');
        dec = '';
      } else {
        entero = s.slice(0, ultimoPunto).replace(/,/g, '');
        dec = s.slice(ultimoPunto + 1);
      }
    } else {
      entero = s;
      dec = '';
    }
    exigir(/^\d*$/.test(entero) && /^\d*$/.test(dec), `«${valor}» no es un valor válido.`, 'formato');
    let cent = BigInt(entero || '0') * 100n;
    if (dec.length) {
      const d3 = (dec + '000').slice(0, 3);
      cent += dividirRedondeando(BigInt(d3), 10n);
    }
    const n = Number(neg ? -cent : cent);
    exigir(Number.isSafeInteger(n), 'Valor demasiado grande.');
    return n;
  }

  /** Decimal con punto, como viene en el XML UBL de la DIAN («1234567.89»). Estricto. */
  function aCentavosXml(valor) {
    const s = String(valor ?? '').trim();
    exigir(/^-?\d+(\.\d+)?$/.test(s), `Valor del XML inválido: «${valor}».`, 'formato');
    const neg = s.startsWith('-');
    const [e, d = ''] = s.replace('-', '').split('.');
    let cent = BigInt(e) * 100n + dividirRedondeando(BigInt((d + '000').slice(0, 3)), 10n);
    return Number(neg ? -cent : cent);
  }

  /** Porcentaje en texto o número («19», «0,966», «9.66 por mil»…) → ppm. */
  function aPpm(valor, unidad) {
    if (valor === null || valor === undefined || valor === '') return 0;
    const porMil = unidad === 'pormil' || /por\s*mil|‰/i.test(String(valor));
    const s = String(valor).replace(/por\s*mil|‰|%/gi, '').trim().replace(',', '.');
    exigir(/^\d+(\.\d+)?$/.test(s), `«${valor}» no es una tarifa válida.`, 'formato');
    const [e, d = ''] = s.split('.');
    // ppm = valor% × 10000  |  valor‰ × 1000
    const escala = porMil ? 3 : 4;
    const dd = (d + '0000000').slice(0, escala);
    const resto = d.slice(escala);
    exigir(!/[1-9]/.test(resto), `La tarifa «${valor}» tiene más decimales de los admitidos.`, 'formato');
    return Number(BigInt(e) * (porMil ? 1000n : 10000n) + BigInt(dd || '0'));
  }

  function formatoPesos(centavos, conDecimales) {
    const neg = centavos < 0;
    const a = Math.abs(centavos);
    const entero = Math.floor(a / 100);
    const dec = String(a % 100).padStart(2, '0');
    const miles = String(entero).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const mostrarDec = conDecimales === true || (conDecimales !== false && dec !== '00');
    return (neg ? '-' : '') + '$ ' + miles + (mostrarDec ? ',' + dec : '');
  }

  function formatoTarifa(ppm) {
    const s = (ppm / 10000).toFixed(4).replace(/\.?0+$/, '');
    return s.replace('.', ',') + ' %';
  }

  /* ═══════════════  Identificación tributaria  ═══════════════ */
  const PESOS_DV = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

  /** Dígito de verificación DIAN (Orden Administrativa 4 de 1989 / art. 555-1 E.T.). */
  function digitoVerificacion(nit) {
    const s = String(nit).replace(/\D/g, '');
    exigir(s.length > 0 && s.length <= 15, 'NIT inválido.');
    let suma = 0;
    for (let i = 0; i < s.length; i++) suma += Number(s[s.length - 1 - i]) * PESOS_DV[i];
    const r = suma % 11;
    return r > 1 ? 11 - r : r;
  }

  function limpiarNit(nit) {
    return String(nit || '').replace(/[^\d]/g, '');
  }

  /* ═══════════════  Fechas (ISO AAAA-MM-DD, hora de Colombia)  ═══════════════ */
  const reFecha = /^\d{4}-\d{2}-\d{2}$/;
  function esFecha(f) {
    if (!reFecha.test(String(f))) return false;
    const d = new Date(f + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
  }
  function diasEntre(desde, hasta) {
    return Math.round((Date.parse(hasta + 'T00:00:00Z') - Date.parse(desde + 'T00:00:00Z')) / 86400000);
  }
  function sumarDias(fecha, dias) {
    return new Date(Date.parse(fecha + 'T00:00:00Z') + dias * 86400000).toISOString().slice(0, 10);
  }
  /** Fecha de hoy en Colombia (UTC−5, sin horario de verano). */
  function hoyColombia(ahora) {
    const t = (ahora instanceof Date ? ahora.getTime() : ahora || Date.now()) - 5 * 3600000;
    return new Date(t).toISOString().slice(0, 10);
  }
  const periodoDe = (fecha) => String(fecha).slice(0, 7);

  /** Festivos de Colombia (Ley 51 de 1983 y fiestas móviles según la Pascua) de un año. */
  const cacheFestivos = {};
  function festivos(anio) {
    if (cacheFestivos[anio]) return cacheFestivos[anio];
    const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), g = b % 4;
    const h = (19 * a + b - d - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * g + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    const f = (mm, dd) => `${anio}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    const pascua = f(mes, dia);
    const alLunes = (x) => sumarDias(x, (8 - new Date(x + 'T00:00:00Z').getUTCDay()) % 7);
    const lista = [f(1, 1), f(5, 1), f(7, 20), f(8, 7), f(12, 8), f(12, 25)];
    for (const [mm, dd] of [[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]]) lista.push(alLunes(f(mm, dd)));
    for (const n of [-3, -2, 43, 64, 71]) lista.push(sumarDias(pascua, n));
    return (cacheFestivos[anio] = new Set(lista));
  }
  function esHabil(f) {
    const d = new Date(f + 'T00:00:00Z').getUTCDay();
    return d !== 0 && d !== 6 && !festivos(Number(f.slice(0, 4))).has(f);
  }
  function sumarHabiles(f, n) {
    let x = f;
    while (n > 0) {
      x = sumarDias(x, 1);
      if (esHabil(x)) n--;
    }
    return x;
  }

  /* ═══════════════  Roles y permisos  ═══════════════ */
  const ROLES = {
    administrador: 'Administrador',
    facturacion: 'Facturación',
    tesoreria: 'Tesorería',
    aprobador: 'Aprobador (contador o gerente)',
    consulta: 'Consulta',
  };

  // Qué rol puede emitir cada tipo de evento. El administrador puede todo lo de configuración, pero
  // no registra ni aprueba movimientos: quien configura no mueve plata.
  const PERMISOS = {
    'sistema.iniciado': ['*'],
    'sistema.recuperacion_definida': ['administrador'],
    'usuario.clave_recuperada': ['*'],
    'usuario.creado': ['administrador'],
    'usuario.actualizado': ['administrador'],
    'usuario.clave_cambiada': ['*'],
    'empresa.registrada': ['administrador'],
    'empresa.actualizada': ['administrador'],
    'resolucion.registrada': ['administrador', 'facturacion'],
    'parametro.registrado': ['administrador', 'aprobador'],
    'cliente.registrado': ['administrador', 'facturacion', 'tesoreria'],
    'cliente.actualizado': ['administrador', 'facturacion', 'tesoreria'],
    'proyecto.registrado': ['administrador', 'facturacion'],
    'proyecto.actualizado': ['administrador', 'facturacion'],
    'factura.registrada': ['facturacion'],
    'factura.reclasificada': ['aprobador'],
    'factura.evento_radian': ['facturacion', 'tesoreria'],
    'factura.garantia_liberada': ['facturacion', 'tesoreria'],
    // Facturación registra las notas; la que ANULA la factura la registra un aprobador (ver la regla)
    'nota.registrada': ['facturacion', 'aprobador'],
    'factura.registro_anulado': ['aprobador'],
    'nota.registro_anulado': ['aprobador'],
    'resolucion.registro_anulado': ['administrador', 'aprobador'],
    'cliente.documento_corregido': ['administrador', 'aprobador'],
    'empresa.nit_corregido': ['administrador'],
    'soporte.agregado': ['facturacion', 'tesoreria', 'aprobador'],
    'recaudo.registrado': ['tesoreria'],
    'recaudo.reversado': ['aprobador'],
    'saldo_favor.aplicado': ['tesoreria'],
    'retencion.certificada': ['tesoreria', 'facturacion'],
    'banco.movimientos_importados': ['tesoreria'],
    'banco.conciliado': ['tesoreria'],
    'banco.conciliacion_deshecha': ['tesoreria', 'aprobador'],
    'periodo.cerrado': ['aprobador'],
    'periodo.reabierto': ['aprobador'],
  };

  function puede(usuario, tipo) {
    const roles = PERMISOS[tipo];
    if (!roles) return false;
    if (roles.includes('*')) return true;
    return !!usuario && usuario.activo !== false && (usuario.roles || []).some((r) => roles.includes(r));
  }

  /** Parejas de roles que dejan a una sola persona sin control: solo con una excepción escrita. */
  const ROLES_INCOMPATIBLES = [
    ['facturacion', 'tesoreria', 'factura y también recibe la plata'],
    ['aprobador', 'facturacion', 'factura y también aprueba correcciones'],
    ['aprobador', 'tesoreria', 'recibe la plata y también aprueba reversiones'],
    ['administrador', 'facturacion', 'administra usuarios y también factura'],
    ['administrador', 'tesoreria', 'administra usuarios y también recibe la plata'],
  ];
  const rolesIncompatibles = (roles) => ROLES_INCOMPATIBLES.filter(([a, b]) => (roles || []).includes(a) && (roles || []).includes(b)).map((x) => x[2]);

  /* ═══════════════  Parámetros tributarios de partida  ═══════════════
   * Valores de referencia para iniciar. El contador debe revisarlos: todo es editable con
   * vigencia, y un valor nuevo nunca reescribe el anterior.
   * Fuentes: Resolución DIAN 000238 de 15-12-2025 (UVT 2026); Resolución DIAN 000193 de 2024
   * (UVT 2025); Decreto 572 de 2025 (bases de 2 UVT para servicios y 10 UVT para compras y
   * construcción) y su suspensión; DUR 1625 de 2016; art. 437-1 E.T. (ReteIVA 15 %); art. 911 E.T.
   * (al régimen simple no se le retiene renta ni ICA; ReteIVA sí, art. 437-2 num. 9).
   */
  const BASES_MINIMAS = [
    { desde: '2000-01-01', servicios: 4, bienes: 27, fuente: 'bases anteriores al Decreto 572/2025' },
    { desde: '2025-06-01', servicios: 2, bienes: 10, fuente: 'mod. Decreto 572/2025' },
    { desde: '2026-05-08', servicios: 4, bienes: 27, fuente: 'Decreto 572/2025 suspendido, auto del Consejo de Estado del 7-may-2026' },
    { desde: '2026-07-01', servicios: 2, bienes: 10, fuente: 'Decreto 572/2025, de nuevo vigente por el auto del 2-jun-2026' },
  ];
  // «grupo» dice qué base usa el concepto; «clase», si para el ReteIVA es un servicio o un bien
  const conBases = (codigo, nombre, ppm, grupo, fuente, clase = grupo) => BASES_MINIMAS.map((b) => ({ deFabrica: true, codigo, nombre, ppm, baseUvt: b[grupo], clase, desde: b.desde, fuente: `${fuente}, ${b.fuente}` }));
  const PARAMETROS_INICIALES = {
    uvt: [
      { anio: 2025, valor: 4979900, fuente: 'Resolución DIAN 000193 de 2024' },
      { anio: 2026, valor: 5237400, fuente: 'Resolución DIAN 000238 de 15-12-2025' },
    ],
    // Una fila por concepto y por fecha desde la que rige. Las bases mínimas cambiaron tres veces:
    // Decreto 572 de 2025 (1-jun-2025), suspensión del Consejo de Estado (auto del 7-may-2026) y
    // regreso del decreto el 1-jul-2026 (auto del 2-jun-2026; Concepto DIAN 17683 de 2026).
    conceptosRetencion: [
      ...conBases('SERV-D', 'Servicios en general (declarante)', 40000, 'servicios', 'Art. 1.2.4.4.14 DUR 1625/2016'),
      ...conBases('SERV-ND', 'Servicios en general (no declarante)', 60000, 'servicios', 'Art. 1.2.4.4.1 DUR 1625/2016'),
      { codigo: 'HON-PJ', nombre: 'Honorarios y comisiones (persona jurídica)', ppm: 110000, baseUvt: 0, clase: 'servicios', desde: '2000-01-01', fuente: 'Art. 392 E.T.; art. 1.2.4.3.1 DUR 1625/2016' },
      { codigo: 'CONS-ING', nombre: 'Consultoría en ingeniería de infraestructura y edificaciones (declarante)', ppm: 60000, baseUvt: 0, clase: 'servicios', desde: '2000-01-01', fuente: 'Art. 1.2.4.10.3 DUR 1625/2016' },
      ...conBases('CONSTR', 'Contratos de construcción y urbanización', 20000, 'bienes', 'Art. 1.2.4.9.1 DUR 1625/2016', 'servicios'),
      ...conBases('COMP-D', 'Compras generales (declarante)', 25000, 'bienes', 'Art. 1.2.4.9.1 DUR 1625/2016'),
      { codigo: 'ARR-MUE', nombre: 'Arrendamiento de bienes muebles', ppm: 40000, baseUvt: 0, clase: 'servicios', desde: '2000-01-01', fuente: 'Art. 1.2.4.4.10 DUR 1625/2016' },
      ...conBases('ARR-INM', 'Arrendamiento de bienes inmuebles', 35000, 'bienes', 'Art. 1.2.4.10.6 DUR 1625/2016', 'servicios'),
    ],
    // Las bases mínimas del ReteIVA siguen las de renta (art. 1.3.2.1.12 DUR 1625/2016)
    reteIva: BASES_MINIMAS.map((b) => ({ deFabrica: true, desde: b.desde, ppm: 150000, baseUvtServicios: b.servicios, baseUvtBienes: b.bienes, fuente: `Art. 437-1 E.T.; art. 1.3.2.1.12 DUR 1625/2016; ${b.fuente}` })),
    // ReteICA por empresa y municipio: { empresaId, municipio, ppm, baseUvt, desde, fuente }
    ica: [],
  };

  /* ═══════════════  Cálculo de facturas  ═══════════════ */
  /**
   * Calcula los totales de una factura a partir de sus ítems.
   * Ítem: { descripcion, cantidadMil (cantidad × 1000), valorUnitario (centavos), descuento (centavos),
   *         ivaPpm, ivaTipo ('gravado'|'exento'|'excluido'), baseIva? (centavos, para AIU u otra base especial) }
   * Cada impuesto se calcula por ítem y los totales se suman de los ítems, como en el XML UBL.
   */
  function calcularFactura(items) {
    exigir(Array.isArray(items) && items.length > 0, 'La factura debe tener al menos un ítem.');
    let subtotal = 0,
      descuentos = 0,
      baseGravada = 0,
      iva = 0;
    const lineas = items.map((it, i) => {
      const cantidadMil = it.cantidadMil ?? 1000;
      exigir(Number.isSafeInteger(cantidadMil) && cantidadMil > 0, `Ítem ${i + 1}: cantidad inválida.`);
      exigir(Number.isSafeInteger(it.valorUnitario) && it.valorUnitario >= 0, `Ítem ${i + 1}: valor unitario inválido.`);
      const bruto = Number(dividirRedondeando(BigInt(cantidadMil) * BigInt(it.valorUnitario), 1000n));
      const desc = it.descuento || 0;
      exigir(desc >= 0 && desc <= bruto, `Ítem ${i + 1}: el descuento supera el valor.`);
      const neto = bruto - desc;
      const ivaTipo = it.ivaTipo || (it.ivaPpm > 0 ? 'gravado' : 'excluido');
      const ivaPpm = ivaTipo === 'gravado' ? it.ivaPpm || 0 : 0;
      let baseIva = ivaTipo === 'gravado' ? (it.baseIva ?? neto) : 0;
      exigir(baseIva >= 0 && baseIva <= neto, `Ítem ${i + 1}: la base del IVA no puede superar el valor del ítem.`);
      const ivaLinea = aplicarTarifa(baseIva, ivaPpm);
      subtotal += bruto;
      descuentos += desc;
      baseGravada += baseIva;
      iva += ivaLinea;
      return { ...it, cantidadMil, ivaTipo, ivaPpm, bruto, neto, baseIva, iva: ivaLinea };
    });
    const baseAntesIva = subtotal - descuentos;
    return { lineas, subtotal, descuentos, baseAntesIva, baseGravada, iva, total: baseAntesIva + iva };
  }

  /**
   * Totales con los demás valores del documento: otros impuestos, cargos, descuentos globales y
   * redondeo del proveedor (cbc:PayableRoundingAmount). Todos en centavos.
   */
  function totalesConAjustes(calc, ajustes) {
    const a = { otrosImpuestos: 0, cargos: 0, descuentos: 0, redondeo: 0, ...(ajustes || {}) };
    for (const k of ['otrosImpuestos', 'cargos', 'descuentos']) centavos(a[k], { otrosImpuestos: 'Otros impuestos', cargos: 'Cargos', descuentos: 'Descuento global' }[k]);
    exigir(Number.isSafeInteger(a.redondeo) && Math.abs(a.redondeo) <= 100000, 'Redondeo inválido.');
    exigir(a.descuentos <= calc.baseAntesIva + a.cargos, 'El descuento global supera el valor de la factura.');
    return { ajustes: { otrosImpuestos: a.otrosImpuestos, cargos: a.cargos, descuentos: a.descuentos, redondeo: a.redondeo }, baseRetencion: calc.baseAntesIva - a.descuentos + a.cargos, total: calc.total + a.otrosImpuestos + a.cargos - a.descuentos + a.redondeo };
  }

  /** Convierte centavos de otra moneda a centavos de peso con la TRM (hasta 4 decimales). */
  function convertirMoneda(cent, trm) {
    const t = Math.round(Number(trm) * 10000);
    exigir(Number.isSafeInteger(t) && t > 0, 'La TRM no es válida.');
    return Number(dividirRedondeando(BigInt(cent) * BigInt(t), 10000n));
  }
  /** Factura en otra moneda → ítems y ajustes en pesos. Cada línea queda como un ítem por su neto. */
  function convertirDocumento({ items, ajustes, moneda, trm, total, iva }) {
    const c = calcularFactura(items);
    const enMoneda = (v) => `${moneda} ${formatoPesos(v, true).replace('$ ', '')}`;
    const nuevos = c.lineas.map((l) => ({ descripcion: `${l.descripcion || ''} (${enMoneda(l.neto)})`.trim().slice(0, 300), cantidadMil: 1000, valorUnitario: convertirMoneda(l.neto, trm), descuento: 0, ivaPpm: l.ivaPpm, ivaTipo: l.ivaTipo, ...(l.ivaTipo === 'gravado' && l.baseIva !== l.neto ? { baseIva: convertirMoneda(l.baseIva, trm) } : {}) }));
    const aj = ajustes ? Object.fromEntries(Object.entries(ajustes).map(([k, v]) => [k, v < 0 ? -convertirMoneda(-v, trm) : convertirMoneda(v, trm)])) : undefined;
    const cc = calcularFactura(nuevos);
    const valorMoneda = { total: total ?? totalesConAjustes(c, ajustes).total, iva: iva ?? c.iva };
    // El total en pesos es el de la factura por la TRM; los centavos de convertir línea por línea van al redondeo
    const enPesos = convertirMoneda(valorMoneda.total, trm);
    const con = { ...aj, redondeo: ((aj && aj.redondeo) || 0) + enPesos - totalesConAjustes(cc, aj).total };
    return { items: nuevos, ajustes: con, iva: cc.iva, total: enPesos, moneda, trm: Number(trm), valorMoneda };
  }

  /**
   * De lo leído en un XML (arken-pay-xml.js) a los datos que se registran, siempre en pesos. Si el
   * documento está en otra moneda y no trae la TRM, devuelve faltaTrm para que se pida.
   */
  function documentoDesdeXml(x, trmDada) {
    const items = x.items.map(({ neto, ...it }) => it);
    const ajustes = x.ajustes && Object.values(x.ajustes).some(Boolean) ? x.ajustes : undefined;
    if (!x.moneda || x.moneda === 'COP') return { items, ajustes, moneda: 'COP', total: x.totales.total, iva: x.totales.iva, totalesXml: { total: x.totales.total, iva: x.totales.iva } };
    const trm = Number(trmDada || x.trm || 0);
    if (!(trm > 0)) return { items, ajustes, moneda: x.moneda, faltaTrm: true, total: x.totales.total, iva: x.totales.iva, valorMoneda: { total: x.totales.total, iva: x.totales.iva } };
    return convertirDocumento({ items, ajustes, moneda: x.moneda, trm, total: x.totales.total, iva: x.totales.iva });
  }

  /** Valor de la UVT del año de la fecha, desde los parámetros del estado (null si no está). */
  function uvtPara(estado, fecha) {
    const anio = Number(String(fecha).slice(0, 4));
    const fila = estado.parametros.uvt.find((u) => u.anio === anio);
    return fila ? fila.valor : null;
  }
  /** La UVT del año o, si aún no está registrada, la última anterior marcada como provisional. */
  function uvtVigente(estado, fecha) {
    const anio = Number(String(fecha).slice(0, 4));
    const filas = estado.parametros.uvt.filter((u) => u.anio <= anio).sort((a, b) => b.anio - a.anio);
    return filas.length ? { valor: filas[0].valor, anio: filas[0].anio, provisional: filas[0].anio !== anio } : null;
  }

  /** De una lista con «desde», la fila que rige en la fecha (o la más antigua, si es anterior a todas). */
  function vigenteEn(filas, fecha) {
    const o = [...filas].sort((a, b) => (a.desde < b.desde ? 1 : a.desde > b.desde ? -1 : 0));
    return o.find((x) => x.desde <= fecha) || o[o.length - 1] || null;
  }
  const conceptoVigente = (estado, codigo, fecha) => vigenteEn(estado.parametros.conceptosRetencion.filter((c) => c.codigo === codigo), fecha);
  const reteIvaVigente = (estado, fecha) => vigenteEn(estado.parametros.reteIva, fecha);
  /** Un concepto por código, con lo que rige en la fecha: para listas y desplegables. */
  function conceptosVigentes(estado, fecha) {
    return [...new Set(estado.parametros.conceptosRetencion.map((c) => c.codigo))].map((k) => conceptoVigente(estado, k, fecha));
  }
  const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const mismoMunicipio = (a, b) => {
    const n = (x) => normalizar(x).replace(/ d ?c$/, '').replace(/^santafe de /, '');
    return n(a) === n(b);
  };
  /** Tarifa de ReteICA de la empresa en el municipio donde se presta el servicio (null si no hay). */
  function tarifaIca(estado, empresaId, municipio, fecha) {
    const emp = estado.empresas[empresaId];
    if (!emp) return null;
    const donde = municipio || emp.municipio;
    const t = vigenteEn(estado.parametros.ica.filter((x) => x.empresaId === empresaId && mismoMunicipio(x.municipio, donde) && x.desde <= fecha), fecha);
    if (t) return t;
    return mismoMunicipio(donde, emp.municipio) && emp.icaPpm ? { ppm: emp.icaPpm, baseUvt: 0, municipio: emp.municipio } : null;
  }
  /** Régimen simple: por el nombre del régimen o la responsabilidad O-47 del RUT. */
  const esRegimenSimple = (emp) => !!emp && (/\bsimple\b/i.test(emp.regimen || '') || /O-?47\b/i.test(emp.responsabilidades || ''));

  /**
   * Sugiere las retenciones que el cliente practicará sobre la factura. Es una estimación: las
   * definitivas son las que el cliente aplica al pagar y certifica. Con empresaId (y proyectoId) toma
   * el régimen y la tarifa de ICA del municipio de la obra; icaPpm solo se usa sin empresaId.
   */
  function sugerirRetenciones(estado, { clienteId, empresaId, proyectoId, fecha, baseAntesIva, iva, conceptoRetencion, icaPpm }) {
    const cliente = estado.clientes[clienteId];
    exigir(cliente, 'Cliente no encontrado.');
    const avisos = [];
    const res = [];
    const emp = estado.empresas[empresaId];
    const simple = esRegimenSimple(emp);
    const u = uvtVigente(estado, fecha);
    const uvt = u ? u.valor : 0;
    if (!u) avisos.push(`No hay UVT registrada para ${String(fecha).slice(0, 4)}: no se verifican las bases mínimas.`);
    else if (u.provisional) avisos.push(`Falta la UVT de ${String(fecha).slice(0, 4)}: uso la de ${u.anio} (${formatoPesos(u.valor)}) de forma provisional. Regístrela en Configuración › Parámetros.`);
    const c = conceptoRetencion ? conceptoVigente(estado, conceptoRetencion, fecha) : null;
    if (simple && (cliente.retieneRenta || cliente.retieneIca)) avisos.push(`${emp.razonSocial} es del régimen simple: no se le retiene renta ni ICA (art. 911 E.T.). El ReteIVA sí puede aplicar.`);
    if (cliente.retieneRenta && conceptoRetencion && !simple) {
      if (!c) avisos.push(`Concepto de retención ${conceptoRetencion} no existe.`);
      else {
        const base = c.baseUvt * uvt;
        if (baseAntesIva >= base) res.push({ tipo: 'renta', concepto: c.codigo, base: baseAntesIva, ppm: c.ppm, valor: redondearAPeso(aplicarTarifa(baseAntesIva, c.ppm)) });
        else avisos.push(`La base (${formatoPesos(baseAntesIva)}) no alcanza el mínimo de ${c.baseUvt} UVT para ${c.nombre}.`);
      }
    }
    if (cliente.retieneIva && iva > 0) {
      const r = reteIvaVigente(estado, fecha);
      const base = (c && c.clase === 'bienes' ? r.baseUvtBienes : r.baseUvtServicios) * uvt;
      if (baseAntesIva >= base) res.push({ tipo: 'iva', concepto: 'RETEIVA', base: iva, ppm: r.ppm, valor: redondearAPeso(aplicarTarifa(iva, r.ppm)) });
    }
    if (cliente.retieneIca && !simple) {
      const pro = estado.proyectos[proyectoId];
      const donde = (pro && pro.municipio) || (emp && emp.municipio) || '';
      const t = emp ? tarifaIca(estado, empresaId, donde, fecha) : icaPpm > 0 ? { ppm: icaPpm, baseUvt: 0 } : null;
      if (!t) {
        if (emp) avisos.push(`No hay tarifa de ReteICA de ${emp.razonSocial} para ${donde}: no la calculo. Regístrela en Configuración › Parámetros.`);
      } else if (baseAntesIva >= t.baseUvt * uvt) res.push({ tipo: 'ica', concepto: 'RETEICA', base: baseAntesIva, ppm: t.ppm, valor: redondearAPeso(aplicarTarifa(baseAntesIva, t.ppm)) });
      else avisos.push(`La base no alcanza el mínimo de ${t.baseUvt} UVT del ReteICA de ${donde}.`);
    }
    return { retenciones: res, avisos };
  }

  /* ═══════════════  Estado y eventos  ═══════════════ */
  function crearEstado() {
    return {
      version: VERSION_ESQUEMA,
      seq: 0,
      ultimoHash: '',
      iniciado: false,
      recuperacion: null,
      usuarios: {},
      empresas: {},
      resoluciones: {},
      clientes: {},
      proyectos: {},
      facturas: {},
      notas: {},
      recaudos: {},
      movimientosBanco: {},
      periodosCerrados: {},
      parametros: JSON.parse(JSON.stringify(PARAMETROS_INICIALES)),
      // índices
      idx: { cufe: {}, numero: {}, notaNumero: {}, cude: {}, docCliente: {}, codigoProyecto: {}, correo: {}, refBanco: {} },
      // clienteId → { total, porProyecto: {proyectoId|'': centavos}, cajas: {'empresaId|proyectoId': centavos} }
      saldosFavor: {},
      facturasDescartadas: {}, // registros anulados por error de digitación: quedan a la vista, sin efecto
      notasDescartadas: {},
      resolucionesDescartadas: {},
      cuarentena: [], // eventos que no cumplen las reglas: quedan en la bitácora, sin efecto
      requiereActualizar: false, // hay eventos de una versión más nueva: solo consulta
      bitacora: [], // resumen legible de cada evento
    };
  }

  const ordenar = (x) => {
    if (Array.isArray(x)) return x.map(ordenar);
    if (x && typeof x === 'object') {
      const o = {};
      for (const k of Object.keys(x).sort()) if (x[k] !== undefined) o[k] = ordenar(x[k]);
      return o;
    }
    return x;
  };
  /** Serialización canónica de un evento para el hash encadenado. */
  function canonico(ev) {
    return JSON.stringify(ordenar({ seq: ev.seq, id: ev.id, tipo: ev.tipo, fecha: ev.fecha, usuario: ev.usuario, datos: ev.datos, hashPrevio: ev.hashPrevio || '' }));
  }
  async function sha256Hex(texto) {
    const datos = new TextEncoder().encode(texto);
    const h = await globalThis.crypto.subtle.digest('SHA-256', datos);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function hashEvento(ev) {
    return sha256Hex(canonico(ev));
  }
  /** Arma el siguiente evento de la cadena: número, enlace con el anterior y su hash. */
  async function sellarEvento(estado, { tipo, datos, usuario, fecha, id }) {
    const ev = { seq: estado.seq + 1, id: id || nuevoId('ev'), tipo, fecha: fecha || new Date().toISOString(), usuario: usuario || '', datos: { ...JSON.parse(JSON.stringify(datos || {})), esquema: VERSION_ESQUEMA }, hashPrevio: estado.ultimoHash || '' };
    ev.hash = await hashEvento(ev);
    return ev;
  }

  /** Verifica que la cadena de eventos esté completa y sin alteraciones. */
  async function verificarCadena(eventos) {
    let previo = '';
    for (let i = 0; i < eventos.length; i++) {
      const ev = eventos[i];
      if (ev.seq !== i + 1) return { ok: false, en: ev.seq, motivo: `Falta el evento ${i + 1} o está fuera de orden.` };
      if ((ev.hashPrevio || '') !== previo) return { ok: false, en: ev.seq, motivo: `El evento ${ev.seq} no enlaza con el anterior.` };
      const h = await hashEvento(ev);
      if (h !== ev.hash) return { ok: false, en: ev.seq, motivo: `El evento ${ev.seq} fue alterado.` };
      previo = ev.hash;
    }
    return { ok: true, eventos: eventos.length, ultimoHash: previo };
  }

  /* --- contraseñas: PBKDF2-SHA256 --- */
  const ITERACIONES = 210000;
  const aHex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  const deHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
  async function derivarClave(clave, salHex, iteraciones = ITERACIONES) {
    const sal = salHex ? deHex(salHex) : globalThis.crypto.getRandomValues(new Uint8Array(16));
    const llave = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveBits']);
    const bits = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iteraciones }, llave, 256);
    return `pbkdf2$${iteraciones}$${aHex(sal)}$${aHex(bits)}`;
  }
  async function verificarClave(clave, guardada) {
    const [alg, it, sal, h] = String(guardada || '').split('$');
    if (alg !== 'pbkdf2') return false;
    const d = await derivarClave(clave, sal, Number(it));
    const otro = d.split('$')[3];
    let dif = 0;
    for (let i = 0; i < h.length; i++) dif |= h.charCodeAt(i) ^ otro.charCodeAt(i);
    return dif === 0 && h.length === otro.length;
  }
  /** Código de recuperación: 25 caracteres (unos 120 bits) en grupos de 5, sin letras confusas. */
  const ALFABETO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  function generarCodigoRecuperacion() {
    let c = '';
    while (c.length < 25) {
      for (const x of globalThis.crypto.getRandomValues(new Uint8Array(32))) {
        if (x < 248 && c.length < 25) c += ALFABETO_CODIGO[x % 31]; // 248 = 8 × 31: sin sesgo
      }
    }
    return c.match(/.{5}/g).join('-');
  }
  const normalizarCodigo = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  function validarClaveNueva(clave) {
    const s = String(clave || '');
    exigir(s.length >= 10, 'La contraseña debe tener al menos 10 caracteres.');
    exigir(/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(s) && /\d/.test(s), 'La contraseña debe combinar letras y números.');
  }

  function nuevoId(prefijo) {
    const b = globalThis.crypto.getRandomValues(new Uint8Array(9));
    return (prefijo ? prefijo + '_' : '') + aHex(b);
  }

  /* --- utilidades de validación --- */
  const texto = (v, nombre, max = 300) => {
    const s = String(v ?? '').trim();
    exigir(s.length > 0, `${nombre} es obligatorio.`, 'falta');
    exigir(s.length <= max, `${nombre} es demasiado largo.`);
    return s;
  };
  const opcional = (v, max = 500) => {
    const s = String(v ?? '').trim();
    exigir(s.length <= max, 'Texto demasiado largo.');
    return s;
  };
  const centavos = (v, nombre, { min = 0, permitirCero = true } = {}) => {
    exigir(Number.isSafeInteger(v), `${nombre}: valor inválido.`);
    exigir(v >= min && (permitirCero || v !== 0), `${nombre}: valor fuera de rango.`);
    return v;
  };
  const fecha = (v, nombre) => {
    exigir(esFecha(v), `${nombre}: fecha inválida (use AAAA-MM-DD).`);
    return v;
  };
  const ppm = (v, nombre) => {
    exigir(Number.isSafeInteger(v) && v >= 0 && v <= MILLON_N, `${nombre}: tarifa inválida.`);
    return v;
  };
  const MILLON_N = 1000000;
  /** Fecha de un movimiento: con las reglas de hoy no puede ser posterior al día en que se registra. */
  const fechaMov = (ev, v, nombre) => {
    fecha(v, nombre);
    if (estricto(ev)) exigir(v <= hoyColombia(Date.parse(ev.fecha)), `${nombre}: no puede ser una fecha futura (${v}).`, 'fecha');
    return v;
  };
  const motivoDe = (d, nombre) => {
    const m = texto(d.motivo, nombre || 'Motivo', 500);
    return m;
  };
  /** Dos nombres de la misma cuenta: iguales sin tildes ni signos, o con el mismo final de número. */
  function mismaCuenta(a, b) {
    const x = normalizar(a), y = normalizar(b);
    if (x === y) return true;
    const n = (s) => (s.replace(/\D/g, '').match(/\d{4}$/) || [''])[0];
    return !!n(x) && n(x) === n(y) && x.split(' ')[0] === y.split(' ')[0];
  }

  function exigirPeriodoAbierto(e, f) {
    exigir(!e.periodosCerrados[periodoDe(f)], `El período ${periodoDe(f)} está cerrado. Pida a un aprobador que lo reabra.`, 'periodo');
  }

  /* --- saldos --- */
  function totalesFactura(f) {
    const nc = f.notasCredito.reduce((s, n) => s + n.valor, 0);
    const nd = f.notasDebito.reduce((s, n) => s + n.valor, 0);
    const aplicado = f.aplicaciones.filter((a) => !a.reversado).reduce((s, a) => s + a.valor, 0);
    const retenido = f.retenciones.filter((r) => !r.reversado).reduce((s, r) => s + r.valor, 0);
    const favor = f.saldoFavorAplicado.reduce((s, a) => s + a.valor, 0);
    const saldo = f.total + nd - nc - aplicado - retenido - favor;
    const garantiaPendiente = Math.max(0, Math.min(f.retencionGarantia || 0, saldo));
    return { notasCredito: nc, notasDebito: nd, recaudado: aplicado, retenido, saldoFavorAplicado: favor, saldo, garantiaPendiente, saldoExigible: saldo - garantiaPendiente };
  }

  /**
   * Lo que falta por cobrar de la factura, partido por fecha: el saldo corriente vence en su fecha y
   * la garantía en la de liberación. Una garantía sin fecha de liberación no está vencida.
   */
  function partesExigibles(f, corte) {
    const t = corte ? totalesAlCorte(f, corte) : totalesFactura(f);
    const out = [];
    if (t.saldoExigible > 0) out.push({ clase: 'saldo', valor: t.saldoExigible, vence: f.fechaVencimiento });
    if (t.garantiaPendiente > 0) out.push({ clase: 'garantia', valor: t.garantiaPendiente, vence: f.fechaLiberacionGarantia || null });
    return out;
  }
  const vencidoDe = (f, hoy) => partesExigibles(f).reduce((s, p) => s + (p.vence && p.vence < hoy ? p.valor : 0), 0);

  function estadoFactura(f, hoy) {
    const t = totalesFactura(f);
    if (f.descartada) return 'descartada';
    if (f.anulada) return 'anulada';
    if (t.saldo === 0) return 'pagada';
    if (t.saldo < 0) return 'saldo_a_favor';
    if (f.radian.reclamo && !f.radian.aceptada) return 'en_reclamo';
    if (hoy && vencidoDe(f, hoy) > 0) return 'vencida';
    if (t.saldoExigible <= 0 && t.garantiaPendiente > 0) return 'garantia';
    if (t.recaudado + t.retenido + t.saldoFavorAplicado > 0) return 'con_abonos';
    if (f.radian.aceptada) return 'aceptada';
    return 'registrada';
  }
  const NOMBRE_ESTADO = {
    registrada: 'Registrada',
    aceptada: 'Aceptada',
    con_abonos: 'Con abonos',
    garantia: 'Solo garantía pendiente',
    pagada: 'Pagada',
    vencida: 'Vencida',
    en_reclamo: 'En reclamo',
    anulada: 'Anulada',
    descartada: 'Registro anulado',
    saldo_a_favor: 'Pagada de más',
  };

  /* --- anticipos y saldos a favor ---
   * Cada peso a favor está en una «caja»: la empresa que lo recibió y el proyecto del anticipo (vacío
   * si es un saldo a favor general). La plata de una empresa no paga facturas de otra. La caja con
   * empresa vacía guarda lo registrado antes de llevar esta separación, cuando no se puede deducir. */
  function moverCaja(e, clienteId, empresaId, proyectoId, valor) {
    const s = (e.saldosFavor[clienteId] = e.saldosFavor[clienteId] || { total: 0, porProyecto: {}, cajas: {} });
    const p = proyectoId || '';
    const k = `${empresaId || ''}|${p}`;
    exigir((s.cajas[k] || 0) + valor >= 0, 'El saldo a favor del cliente no alcanza.');
    s.cajas[k] = (s.cajas[k] || 0) + valor;
    s.porProyecto[p] = (s.porProyecto[p] || 0) + valor;
    s.total += valor;
  }
  /** Cajas de donde se puede tomar: la de la empresa, la de empresa sin definir y, si es libre, todas. */
  function cajasPara(e, clienteId, empresaId, proyectoId, libre) {
    const s = e.saldosFavor[clienteId];
    if (!s) return [];
    const p = proyectoId || '';
    const orden = (emp) => (emp === (empresaId || '') ? 0 : emp === '' ? 1 : 2);
    return Object.entries(s.cajas)
      .map(([k, v]) => ({ empresaId: k.slice(0, k.indexOf('|')), proyectoId: k.slice(k.indexOf('|') + 1), valor: v }))
      .filter((c) => c.valor > 0 && c.proyectoId === p && (libre || orden(c.empresaId) < 2))
      .sort((a, b) => orden(a.empresaId) - orden(b.empresaId));
  }
  /** Lo que un cliente tiene a favor en un proyecto ('' = saldo general), para una empresa o en total. */
  function saldoFavorDisponible(e, clienteId, proyectoId, empresaId) {
    return cajasPara(e, clienteId, empresaId, proyectoId, empresaId === undefined).reduce((s, c) => s + c.valor, 0);
  }
  /** Descuenta un valor de las cajas y devuelve de cuáles salió, para poder devolverlo exacto. */
  function tomarDeCajas(e, clienteId, empresaId, proyectoId, valor, libre) {
    const de = [];
    let falta = valor;
    for (const c of cajasPara(e, clienteId, empresaId, proyectoId, libre)) {
      if (!falta) break;
      const v = Math.min(c.valor, falta);
      moverCaja(e, clienteId, c.empresaId, c.proyectoId, -v);
      de.push({ empresaId: c.empresaId, proyectoId: c.proyectoId, valor: v });
      falta -= v;
    }
    exigir(!falta, 'El saldo a favor del cliente no alcanza.');
    return de;
  }
  const facturaDe = (e, id) => e.facturas[id] || e.facturasDescartadas[id];

  /** Lo que se le aplicó a la factura desde anticipos o saldos a favor y no se ha devuelto. */
  function favorVigente(f) {
    const porCaja = {};
    for (const a of f.saldoFavorAplicado) if (a.clase !== 'caja') for (const c of a.cajas || []) {
      const k = `${c.empresaId}|${c.proyectoId}`;
      porCaja[k] = porCaja[k] || { empresaId: c.empresaId, proyectoId: c.proyectoId, valor: 0 };
      porCaja[k].valor += a.valor < 0 ? -c.valor : c.valor;
    }
    return Object.values(porCaja).filter((c) => c.valor > 0);
  }
  /** Plata recibida por la factura que una nota crédito pasó al saldo a favor del cliente. */
  const cajaDevuelta = (f) => -f.saldoFavorAplicado.filter((a) => a.clase === 'caja').reduce((s, a) => s + a.valor, 0);

  /* ═══════════════  Aplicación de eventos  ═══════════════
   * aplicar(estado, evento) valida y muta el estado. Si la regla no se cumple, lanza ErrorNegocio y
   * el estado queda igual: la validación completa ocurre antes de cualquier cambio.
   */
  /** Reglas de roles: una combinación sin control exige una excepción escrita, que queda a la vista. */
  function validarRoles(ev, roles, d) {
    if (!estricto(ev)) return;
    const inc = rolesIncompatibles(roles);
    if (inc.length) exigir(String(d.excepcion || '').trim().length >= 5, `Esa persona ${inc[0]}: escriba por qué se acepta esa excepción.`, 'excepcion');
  }

  /**
   * Qué se devuelve cuando una nota crédito baja la factura por debajo de lo ya cubierto: primero los
   * anticipos aplicados (vuelven a su caja), luego la plata recibida (queda a favor del cliente). En
   * una anulación total se reversan también las retenciones.
   */
  function planDevolucion(f, t, valor, anula) {
    const retenciones = anula ? t.retenido : 0;
    let sobra = valor - t.saldo - retenciones;
    const favor = [];
    for (const c of favorVigente(f)) {
      if (sobra <= 0) break;
      const v = Math.min(c.valor, sobra);
      favor.push({ empresaId: c.empresaId, proyectoId: c.proyectoId, valor: v });
      sobra -= v;
    }
    const caja = Math.max(0, Math.min(sobra, t.recaudado - cajaDevuelta(f)));
    sobra -= caja;
    exigir(sobra <= 0, `Faltan ${formatoPesos(Math.max(0, sobra))} por devolver, que corresponden a retenciones. Si la factura queda sin efecto, use la nota de anulación (concepto 2).`);
    return { favor, caja, retenciones };
  }

  /** Deshace la conciliación de un recaudo: también la de los demás recaudos y movimientos del grupo. */
  function soltarConciliacion(e, r) {
    if (!r.conciliado) return 0;
    const g = r.conciliado;
    const movs = g.movimientoIds || [g.movimientoId];
    const recs = g.recaudoIds || [r.id];
    for (const m of movs) if (e.movimientosBanco[m]) e.movimientosBanco[m].recaudoId = null;
    for (const x of recs) if (e.recaudos[x]) e.recaudos[x].conciliado = null;
    return movs.length;
  }

  const MANEJADORES = {
    'sistema.iniciado'(e, ev) {
      exigir(!e.iniciado && ev.seq === 1, 'El sistema ya fue iniciado.');
      return () => {
        e.iniciado = true;
        e.nombreInstalacion = opcional(ev.datos.nombre, 120);
        if (ev.datos.recuperacionHash) e.recuperacion = { hash: ev.datos.recuperacionHash, fecha: ev.fecha };
        return 'Se inició ARKEN PAY.';
      };
    },

    // Código de recuperación del administrador: se guarda solo su huella PBKDF2. Definirlo de nuevo
    // invalida el anterior.
    'sistema.recuperacion_definida'(e, ev) {
      exigir(/^pbkdf2\$/.test(ev.datos.recuperacionHash || ''), 'Código de recuperación inválido.');
      return () => {
        e.recuperacion = { hash: ev.datos.recuperacionHash, fecha: ev.fecha, por: ev.usuario };
        return 'Se definió un código de recuperación nuevo; el anterior dejó de servir.';
      };
    },

    // Un administrador que olvidó su contraseña la restablece con el código de recuperación. El
    // programa verifica el código antes de emitir el evento; el código usado se reemplaza por uno nuevo.
    'usuario.clave_recuperada'(e, ev) {
      const d = ev.datos;
      exigir(e.recuperacion, 'Esta instalación no tiene código de recuperación.');
      const u = e.usuarios[d.id];
      exigir(u && u.activo && u.roles.includes('administrador'), 'Solo un administrador activo recupera su contraseña con el código; los demás usuarios se la piden al administrador.');
      exigir(/^pbkdf2\$/.test(d.claveHash || ''), 'Contraseña inválida.');
      exigir(/^pbkdf2\$/.test(d.recuperacionHash || '') && d.recuperacionHash !== e.recuperacion.hash, 'Falta el código de recuperación nuevo.');
      return () => {
        u.claveHash = d.claveHash;
        u.debeCambiarClave = false;
        e.recuperacion = { hash: d.recuperacionHash, fecha: ev.fecha, por: u.id };
        return `Usuario ${u.usuario} restableció su contraseña con el código de recuperación (se generó un código nuevo).`;
      };
    },

    'usuario.creado'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.usuarios[id], 'El usuario ya existe.');
      const usuario = texto(d.usuario, 'Usuario', 60).toLowerCase();
      exigir(/^[a-z0-9._-]{3,60}$/.test(usuario), 'El usuario solo admite letras, números, punto, guion y guion bajo (mínimo 3).');
      exigir(!Object.values(e.usuarios).some((u) => u.usuario === usuario), 'Ese nombre de usuario ya está en uso.');
      const roles = Array.isArray(d.roles) ? d.roles : [];
      exigir(roles.length > 0 && roles.every((r) => ROLES[r]), 'Roles inválidos.');
      exigir(/^pbkdf2\$/.test(d.claveHash || ''), 'Falta la contraseña.');
      // El primer usuario (creado al iniciar) debe ser administrador.
      const primero = Object.keys(e.usuarios).length === 0;
      if (primero) exigir(roles.includes('administrador'), 'El primer usuario debe ser administrador.');
      validarRoles(ev, roles, d);
      return () => {
        e.usuarios[id] = { id, usuario, nombre: texto(d.nombre, 'Nombre', 120), correo: opcional(d.correo, 120), roles, claveHash: d.claveHash, activo: true, debeCambiarClave: !!d.debeCambiarClave, creado: ev.fecha, excepcion: opcional(d.excepcion, 300) };
        return `Usuario ${usuario} creado (${roles.map((r) => ROLES[r]).join(', ')}).${d.excepcion ? ` Excepción de roles: ${d.excepcion}` : ''}`;
      };
    },

    'usuario.actualizado'(e, ev) {
      const d = ev.datos;
      const u = e.usuarios[d.id];
      exigir(u, 'Usuario no encontrado.');
      if (d.roles) exigir(d.roles.length && d.roles.every((r) => ROLES[r]), 'Roles inválidos.');
      if (d.id === ev.usuario) exigir(d.activo !== false && (!d.roles || d.roles.includes('administrador')), 'No puede desactivarse ni quitarse el rol de administrador a sí mismo.');
      if (d.roles && estricto(ev)) {
        validarRoles(ev, d.roles, d);
        const nuevos = d.roles.filter((r) => !u.roles.includes(r));
        exigir(d.id !== ev.usuario || !nuevos.some((r) => r === 'facturacion' || r === 'tesoreria'), 'Un administrador no se asigna a sí mismo facturación ni tesorería: eso lo hace otro administrador.');
      }
      return () => {
        const antes = { roles: u.roles, activo: u.activo, nombre: u.nombre };
        if (d.roles) {
          u.roles = d.roles;
          u.excepcion = opcional(d.excepcion, 300);
        }
        if (typeof d.activo === 'boolean') u.activo = d.activo;
        if (d.nombre) u.nombre = texto(d.nombre, 'Nombre', 120);
        if (d.correo !== undefined) u.correo = opcional(d.correo, 120);
        if (d.claveHash) {
          u.claveHash = d.claveHash;
          u.debeCambiarClave = true;
        }
        return `Usuario ${u.usuario} actualizado. Antes: ${JSON.stringify(antes)}.${d.roles && d.excepcion ? ` Excepción de roles: ${d.excepcion}` : ''}`;
      };
    },

    'usuario.clave_cambiada'(e, ev) {
      const u = e.usuarios[ev.usuario];
      exigir(u && ev.datos.id === ev.usuario, 'Cada usuario cambia solo su propia contraseña.');
      exigir(/^pbkdf2\$/.test(ev.datos.claveHash || ''), 'Contraseña inválida.');
      return () => {
        u.claveHash = ev.datos.claveHash;
        u.debeCambiarClave = false;
        return `Usuario ${u.usuario} cambió su contraseña.`;
      };
    },

    'empresa.registrada'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.empresas[id], 'La empresa ya existe.');
      const nit = limpiarNit(d.nit);
      exigir(nit.length >= 5, 'NIT inválido.');
      exigir(Number(d.dv) === digitoVerificacion(nit), `El dígito de verificación del NIT ${nit} es ${digitoVerificacion(nit)}.`);
      exigir(!Object.values(e.empresas).some((x) => x.nit === nit), 'Ya hay una empresa con ese NIT.');
      return () => {
        e.empresas[id] = {
          id,
          nit,
          dv: digitoVerificacion(nit),
          razonSocial: texto(d.razonSocial, 'Razón social', 200),
          regimen: opcional(d.regimen, 60),
          responsabilidades: opcional(d.responsabilidades, 200),
          ciiu: opcional(d.ciiu, 20),
          municipio: opcional(d.municipio, 80) || 'Bogotá D.C.',
          icaPpm: d.icaPpm ? ppm(d.icaPpm, 'Tarifa ICA') : 0,
          conceptoRetencion: opcional(d.conceptoRetencion, 20),
          declarante: d.declarante !== false,
          activa: true,
        };
        return `Empresa ${e.empresas[id].razonSocial} (NIT ${nit}-${e.empresas[id].dv}) registrada.`;
      };
    },

    'empresa.actualizada'(e, ev) {
      const d = ev.datos;
      const x = e.empresas[d.id];
      exigir(x, 'Empresa no encontrada.');
      if (d.icaPpm !== undefined) ppm(d.icaPpm, 'Tarifa ICA');
      return () => {
        for (const k of ['razonSocial', 'regimen', 'responsabilidades', 'ciiu', 'municipio', 'conceptoRetencion']) if (d[k] !== undefined) x[k] = opcional(d[k], 200);
        if (d.icaPpm !== undefined) x.icaPpm = d.icaPpm;
        if (typeof d.declarante === 'boolean') x.declarante = d.declarante;
        if (typeof d.activa === 'boolean') x.activa = d.activa;
        return `Empresa ${x.razonSocial} actualizada.`;
      };
    },

    // El NIT solo se corrige antes de usarse: con facturas registradas ya identifica documentos fiscales
    'empresa.nit_corregido'(e, ev) {
      const d = ev.datos;
      const x = e.empresas[d.id];
      exigir(x, 'Empresa no encontrada.');
      const nit = limpiarNit(d.nit);
      exigir(nit.length >= 5, 'NIT inválido.');
      exigir(Number(d.dv) === digitoVerificacion(nit), `El dígito de verificación del NIT ${nit} es ${digitoVerificacion(nit)}.`);
      exigir(!Object.values(e.empresas).some((y) => y.nit === nit), 'Ya hay una empresa con ese NIT.');
      exigir(!Object.values(e.facturas).some((f) => f.empresaId === x.id), 'La empresa ya tiene facturas registradas: su NIT no se puede cambiar.');
      const motivo = motivoDe(d);
      return () => {
        const antes = `${x.nit}-${x.dv}`;
        x.nit = nit;
        x.dv = digitoVerificacion(nit);
        return `NIT de ${x.razonSocial} corregido: ${antes} → ${nit}-${x.dv}. Motivo: ${motivo}`;
      };
    },

    'resolucion.registro_anulado'(e, ev) {
      const x = e.resoluciones[ev.datos.resolucionId];
      exigir(x, 'Resolución no encontrada.');
      exigir(!Object.values(e.facturas).some((f) => f.resolucionId === x.id), 'La resolución ya tiene facturas registradas: no se puede anular.');
      const motivo = motivoDe(ev.datos);
      return () => {
        e.resolucionesDescartadas[x.id] = { ...x, descartada: { motivo, por: ev.usuario, fecha: ev.fecha } };
        delete e.resoluciones[x.id];
        return `Registro de la resolución ${x.numero} (${x.prefijo || 'sin prefijo'} ${x.desde}–${x.hasta}) anulado. Motivo: ${motivo}`;
      };
    },

    'resolucion.registrada'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.resoluciones[id], 'La resolución ya existe.');
      exigir(e.empresas[d.empresaId], 'Empresa no encontrada.');
      const desde = Number(d.desde),
        hasta = Number(d.hasta);
      exigir(Number.isSafeInteger(desde) && Number.isSafeInteger(hasta) && desde > 0 && hasta >= desde, 'Rango de numeración inválido.');
      fecha(d.fecha, 'Fecha de la resolución');
      fecha(d.vigenciaDesde, 'Vigencia desde');
      fecha(d.vigenciaHasta, 'Vigencia hasta');
      exigir(d.vigenciaHasta >= d.vigenciaDesde, 'La vigencia termina antes de empezar.');
      const prefijo = opcional(d.prefijo, 4).toUpperCase();
      exigir(/^[A-Z0-9]{0,4}$/.test(prefijo), 'El prefijo admite hasta 4 letras o números.');
      const solapa = Object.values(e.resoluciones).some((r) => r.empresaId === d.empresaId && r.prefijo === prefijo && !(hasta < r.desde || desde > r.hasta));
      exigir(!solapa, 'El rango se cruza con otra resolución del mismo prefijo.');
      return () => {
        e.resoluciones[id] = { id, empresaId: d.empresaId, numero: texto(d.numero, 'Número de resolución', 40), fecha: d.fecha, prefijo, desde, hasta, vigenciaDesde: d.vigenciaDesde, vigenciaHasta: d.vigenciaHasta, tipo: d.tipo || 'autorizacion' };
        return `Resolución ${d.numero}: prefijo ${prefijo || '(sin prefijo)'} del ${desde} al ${hasta}.`;
      };
    },

    'parametro.registrado'(e, ev) {
      const d = ev.datos;
      exigir(['uvt', 'conceptoRetencion', 'reteIva', 'ica'].includes(d.clase), 'Parámetro desconocido.');
      // Rige desde la fecha que se diga; las versiones viejas no la pedían y valía desde ese día
      const desde = d.desde || hoyColombia(Date.parse(ev.fecha));
      if (d.clase !== 'uvt') fecha(desde, 'Rige desde');
      const uvt = (v, n) => exigir(Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100000, `${n}: base en UVT inválida.`);
      if (d.clase === 'uvt') {
        exigir(Number.isSafeInteger(d.anio) && d.anio >= 2000 && d.anio <= 2100, 'Año inválido.');
        centavos(d.valor, 'Valor UVT', { min: 1 });
        if (estricto(ev)) exigir(d.valor >= 1000000 && d.valor <= 50000000, 'El valor de la UVT no es razonable: revise los ceros.');
      }
      if (d.clase === 'conceptoRetencion') {
        texto(d.codigo, 'Código', 20);
        texto(d.nombre, 'Nombre', 200);
        ppm(d.ppm, 'Tarifa');
        uvt(d.baseUvt, d.codigo);
      }
      if (d.clase === 'reteIva') ppm(d.ppm, 'Tarifa ReteIVA');
      if (d.clase === 'ica') {
        exigir(e.empresas[d.empresaId], 'Empresa no encontrada.');
        texto(d.municipio, 'Municipio', 80);
        ppm(d.ppm, 'Tarifa ReteICA');
        exigir(d.ppm <= 50000, 'La tarifa de ReteICA no puede superar 50 por mil.');
        uvt(d.baseUvt || 0, 'ReteICA');
      }
      return () => {
        const p = e.parametros;
        const poner = (lista, igual, fila) => {
          // Un valor registrado sin fecha (versiones viejas) rige de ahí en adelante, sin que lo pisen
          // las filas de fábrica posteriores
          if (!d.desde) for (let k = lista.length - 1; k >= 0; k--) if (igual(lista[k]) && lista[k].deFabrica && lista[k].desde > fila.desde) lista.splice(k, 1);
          const i = lista.findIndex((x) => igual(x) && x.desde === fila.desde);
          if (i >= 0) lista[i] = fila;
          else lista.push(fila);
        };
        if (d.clase === 'uvt') {
          const i = p.uvt.findIndex((u) => u.anio === d.anio);
          const fila = { anio: d.anio, valor: d.valor, fuente: opcional(d.fuente) };
          if (i >= 0) p.uvt[i] = fila;
          else p.uvt.push(fila);
          p.uvt.sort((a, b) => a.anio - b.anio);
          return `UVT ${d.anio}: ${formatoPesos(d.valor)}.`;
        }
        if (d.clase === 'conceptoRetencion') {
          const previo = conceptoVigente(e, d.codigo, desde);
          poner(p.conceptosRetencion, (c) => c.codigo === d.codigo, { codigo: d.codigo, nombre: d.nombre, ppm: d.ppm, baseUvt: Number(d.baseUvt), clase: d.tipoConcepto === 'bienes' || (!d.tipoConcepto && previo && previo.clase === 'bienes') ? 'bienes' : 'servicios', desde, fuente: opcional(d.fuente) });
          return `Concepto de retención ${d.codigo}: ${formatoTarifa(d.ppm)} con base de ${d.baseUvt} UVT, desde el ${desde}.`;
        }
        if (d.clase === 'ica') {
          poner(p.ica, (x) => x.empresaId === d.empresaId && mismoMunicipio(x.municipio, d.municipio), { empresaId: d.empresaId, municipio: String(d.municipio).trim(), ppm: d.ppm, baseUvt: Number(d.baseUvt || 0), desde, fuente: opcional(d.fuente) });
          return `ReteICA de ${e.empresas[d.empresaId].razonSocial} en ${d.municipio}: ${formatoTarifa(d.ppm)} desde el ${desde}.`;
        }
        const previo = reteIvaVigente(e, desde);
        const base = (v, a) => (v === undefined || v === '' ? a : Number(v));
        poner(p.reteIva, () => true, { desde, ppm: d.ppm, baseUvtServicios: base(d.baseUvtServicios, previo.baseUvtServicios), baseUvtBienes: base(d.baseUvtBienes, previo.baseUvtBienes), fuente: opcional(d.fuente) });
        return `ReteIVA: ${formatoTarifa(d.ppm)} desde el ${desde}.`;
      };
    },

    'cliente.registrado'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.clientes[id], 'El cliente ya existe.');
      const tipoDoc = d.tipoDocumento || 'NIT';
      exigir(['NIT', 'CC', 'CE', 'PAS', 'NIT_EXT', 'TI', 'PEP', 'PPT'].includes(tipoDoc), 'Tipo de documento inválido.');
      const doc = tipoDoc === 'NIT' ? limpiarNit(d.documento) : texto(d.documento, 'Documento', 30);
      exigir(doc.length >= 3, 'Documento inválido.');
      if (tipoDoc === 'NIT') exigir(Number(d.dv) === digitoVerificacion(doc), `El dígito de verificación del NIT ${doc} es ${digitoVerificacion(doc)}.`);
      const clave = tipoDoc + ':' + doc;
      exigir(!e.idx.docCliente[clave], 'Ya existe un cliente con ese documento.');
      const plazo = Number(d.plazoDias ?? 30);
      exigir(Number.isInteger(plazo) && plazo >= 0 && plazo <= 365, 'Plazo de pago inválido.');
      return () => {
        e.clientes[id] = {
          id,
          tipoDocumento: tipoDoc,
          documento: doc,
          dv: tipoDoc === 'NIT' ? digitoVerificacion(doc) : null,
          razonSocial: texto(d.razonSocial, 'Razón social', 200),
          retieneRenta: !!d.retieneRenta,
          retieneIva: !!d.retieneIva,
          retieneIca: !!d.retieneIca,
          granEmpresa: !!d.granEmpresa,
          municipio: opcional(d.municipio, 80),
          direccion: opcional(d.direccion, 200),
          plazoDias: plazo,
          contactos: Array.isArray(d.contactos) ? d.contactos.slice(0, 10).map((c) => ({ nombre: opcional(c.nombre, 120), correo: opcional(c.correo, 120), telefono: opcional(c.telefono, 40) })) : [],
          autorizacionDatos: !!d.autorizacionDatos,
          activo: true,
        };
        e.idx.docCliente[clave] = id;
        return `Cliente ${e.clientes[id].razonSocial} (${tipoDoc} ${doc}) registrado.`;
      };
    },

    'cliente.actualizado'(e, ev) {
      const d = ev.datos;
      const c = e.clientes[d.id];
      exigir(c, 'Cliente no encontrado.');
      if (d.plazoDias !== undefined) exigir(Number.isInteger(Number(d.plazoDias)) && d.plazoDias >= 0 && d.plazoDias <= 365, 'Plazo de pago inválido.');
      return () => {
        const cambios = [];
        for (const k of ['razonSocial', 'municipio', 'direccion']) if (d[k] !== undefined && d[k] !== c[k]) cambios.push(`${k}: «${c[k]}» → «${(c[k] = opcional(d[k], 200))}»`);
        for (const k of ['retieneRenta', 'retieneIva', 'retieneIca', 'granEmpresa', 'activo', 'autorizacionDatos'])
          if (typeof d[k] === 'boolean' && d[k] !== c[k]) {
            cambios.push(`${k}: ${c[k]} → ${d[k]}`);
            c[k] = d[k];
          }
        if (d.plazoDias !== undefined && Number(d.plazoDias) !== c.plazoDias) {
          cambios.push(`plazo: ${c.plazoDias} → ${d.plazoDias} días`);
          c.plazoDias = Number(d.plazoDias);
        }
        if (Array.isArray(d.contactos)) c.contactos = d.contactos.slice(0, 10);
        return `Cliente ${c.razonSocial} actualizado. ${cambios.join('; ')}`;
      };
    },

    'cliente.documento_corregido'(e, ev) {
      const d = ev.datos;
      const c = e.clientes[d.id];
      exigir(c, 'Cliente no encontrado.');
      const tipo = d.tipoDocumento || c.tipoDocumento;
      exigir(['NIT', 'CC', 'CE', 'PAS', 'NIT_EXT', 'TI', 'PEP', 'PPT'].includes(tipo), 'Tipo de documento inválido.');
      const doc = tipo === 'NIT' ? limpiarNit(d.documento) : texto(d.documento, 'Documento', 30);
      exigir(doc.length >= 3, 'Documento inválido.');
      if (tipo === 'NIT') exigir(Number(d.dv) === digitoVerificacion(doc), `El dígito de verificación del NIT ${doc} es ${digitoVerificacion(doc)}.`);
      const clave = tipo + ':' + doc;
      exigir(!e.idx.docCliente[clave], 'Ya existe un cliente con ese documento.');
      const motivo = motivoDe(d);
      return () => {
        const antes = `${c.tipoDocumento} ${c.documento}`;
        delete e.idx.docCliente[`${c.tipoDocumento}:${c.documento}`];
        c.tipoDocumento = tipo;
        c.documento = doc;
        c.dv = tipo === 'NIT' ? digitoVerificacion(doc) : null;
        e.idx.docCliente[clave] = c.id;
        return `Documento de ${c.razonSocial} corregido: ${antes} → ${tipo} ${doc}. Motivo: ${motivo}`;
      };
    },

    'proyecto.registrado'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.proyectos[id], 'El proyecto ya existe.');
      const codigo = texto(d.codigo, 'Código', 30).toUpperCase();
      exigir(!e.idx.codigoProyecto[codigo], 'Ya existe un proyecto con ese código.');
      exigir(e.clientes[d.clienteId], 'Cliente no encontrado.');
      const valor = d.valorContratado ? centavos(d.valorContratado, 'Valor contratado') : 0;
      const gar = d.garantiaPpm ? ppm(d.garantiaPpm, 'Retención de garantía') : 0;
      if (d.anticipoPactado) centavos(d.anticipoPactado, 'Anticipo pactado');
      if (d.empresaId) exigir(e.empresas[d.empresaId], 'Empresa no encontrada.');
      if (estricto(ev) && d.fechaInicio && d.fechaFin) exigir(d.fechaFin >= d.fechaInicio, 'El proyecto termina antes de empezar.');
      return () => {
        e.proyectos[id] = {
          id,
          codigo,
          nombre: texto(d.nombre, 'Nombre', 200),
          clienteId: d.clienteId,
          empresaId: d.empresaId || '',
          contrato: opcional(d.contrato, 80),
          valorContratado: valor,
          anticipoPactado: d.anticipoPactado || 0,
          garantiaPpm: gar,
          centroCosto: opcional(d.centroCosto, 40),
          municipio: opcional(d.municipio, 80),
          // Antes no se preguntaba y el avance se medía contra el total con IVA
          valorIncluyeIva: d.valorIncluyeIva !== false,
          conceptoRetencion: opcional(d.conceptoRetencion, 20),
          fechaInicio: d.fechaInicio && esFecha(d.fechaInicio) ? d.fechaInicio : '',
          fechaFin: d.fechaFin && esFecha(d.fechaFin) ? d.fechaFin : '',
          estado: 'activo',
        };
        e.idx.codigoProyecto[codigo] = id;
        return `Proyecto ${codigo} · ${e.proyectos[id].nombre} registrado.`;
      };
    },

    'proyecto.actualizado'(e, ev) {
      const d = ev.datos;
      const p = e.proyectos[d.id];
      exigir(p, 'Proyecto no encontrado.');
      if (d.estado) exigir(['activo', 'suspendido', 'terminado', 'liquidado'].includes(d.estado), 'Estado inválido.');
      if (d.valorContratado !== undefined) centavos(d.valorContratado, 'Valor contratado');
      if (estricto(ev)) {
        if (d.anticipoPactado !== undefined) centavos(d.anticipoPactado, 'Anticipo pactado');
        if (d.garantiaPpm !== undefined) ppm(d.garantiaPpm, 'Retención de garantía');
        if (d.empresaId) exigir(e.empresas[d.empresaId], 'Empresa no encontrada.');
        const ini = d.fechaInicio === undefined ? p.fechaInicio : d.fechaInicio;
        const fin = d.fechaFin === undefined ? p.fechaFin : d.fechaFin;
        if (ini && fin) exigir(fin >= ini, 'El proyecto termina antes de empezar.');
      }
      return () => {
        const antes = { nombre: p.nombre, valorContratado: p.valorContratado, estado: p.estado };
        for (const k of ['nombre', 'contrato', 'centroCosto', 'conceptoRetencion', 'municipio']) if (d[k] !== undefined) p[k] = opcional(d[k], 200);
        if (typeof d.valorIncluyeIva === 'boolean') p.valorIncluyeIva = d.valorIncluyeIva;
        if (d.empresaId !== undefined && estricto(ev)) p.empresaId = d.empresaId;
        for (const k of ['valorContratado', 'anticipoPactado', 'garantiaPpm']) if (d[k] !== undefined) p[k] = d[k];
        for (const k of ['fechaInicio', 'fechaFin']) if (d[k] !== undefined) p[k] = d[k] && esFecha(d[k]) ? d[k] : '';
        if (d.estado) p.estado = d.estado;
        return `Proyecto ${p.codigo} actualizado. Antes: ${JSON.stringify(antes)}.`;
      };
    },

    'factura.registrada'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.facturas[id], 'La factura ya existe.');
      const empresa = e.empresas[d.empresaId];
      exigir(empresa, 'Empresa emisora no encontrada.');
      const cliente = e.clientes[d.clienteId];
      exigir(cliente, 'Cliente no encontrado.');
      exigir(cliente.activo, 'El cliente está inactivo.');
      const proyecto = e.proyectos[d.proyectoId];
      exigir(proyecto, 'Toda factura debe asignarse a un proyecto.');
      exigir(proyecto.clienteId === d.clienteId, `El proyecto ${proyecto.codigo} es de otro cliente.`);
      fechaMov(ev, d.fechaEmision, 'Fecha de emisión');
      fecha(d.fechaVencimiento, 'Fecha de vencimiento');
      exigir(d.fechaVencimiento >= d.fechaEmision, 'La factura vence antes de emitirse.');
      exigirPeriodoAbierto(e, d.fechaEmision);
      const prefijo = opcional(d.prefijo, 4).toUpperCase();
      const numero = Number(d.numero);
      exigir(Number.isSafeInteger(numero) && numero > 0, 'Número de factura inválido.');
      const res = e.resoluciones[d.resolucionId];
      exigir(res && res.empresaId === d.empresaId, 'Resolución de facturación no encontrada para la empresa.');
      exigir(res.prefijo === prefijo, `El prefijo ${prefijo || '(vacío)'} no corresponde a la resolución ${res.numero} (${res.prefijo || 'sin prefijo'}).`);
      exigir(numero >= res.desde && numero <= res.hasta, `El número ${numero} está fuera del rango autorizado (${res.desde}–${res.hasta}).`);
      exigir(d.fechaEmision >= res.vigenciaDesde && d.fechaEmision <= res.vigenciaHasta, `La resolución ${res.numero} no estaba vigente el ${d.fechaEmision}.`);
      const claveNum = `${d.empresaId}:${prefijo}:${numero}`;
      exigir(!e.idx.numero[claveNum], `La factura ${prefijo}${numero} ya está registrada.`);
      const cufe = String(d.cufe || '').trim().toLowerCase();
      exigir(/^[0-9a-f]{96}$/.test(cufe), 'El CUFE debe tener 96 caracteres hexadecimales (SHA-384).');
      exigir(!e.idx.cufe[cufe], 'Ese CUFE ya está registrado.');
      const moneda = opcional(d.moneda, 3).toUpperCase() || 'COP';
      if (estricto(ev)) {
        exigir(d.ambiente !== 'pruebas', 'Este XML es del ambiente de PRUEBAS de la DIAN: no es una factura válida y no se registra.', 'pruebas');
        if (moneda !== 'COP') {
          exigir(Number(d.trm) > 0 && Number(d.trm) < 1000000, `La factura está en ${moneda}: indique la TRM para registrarla en pesos.`, 'trm');
          exigir(d.valorMoneda && Number.isSafeInteger(d.valorMoneda.total) && d.valorMoneda.total > 0, `Falta el valor de la factura en ${moneda}.`);
        }
      }
      const calc = calcularFactura(d.items);
      const con = totalesConAjustes(calc, d.ajustes);
      // Si el XML trae totales, deben coincidir con los ítems (tolerancia: 1 peso por redondeo del proveedor)
      if (d.totalesXml) {
        const tol = 100;
        exigir(Math.abs(d.totalesXml.total - con.total) <= tol, `El total del XML (${formatoPesos(d.totalesXml.total)}) no cuadra con los ítems (${formatoPesos(con.total)}).`, 'cuadre');
      }
      const total = d.totalesXml ? d.totalesXml.total : con.total;
      if (estricto(ev)) {
        exigir(total > 0, 'La factura no tiene valor.');
        if (moneda !== 'COP') {
          const esperado = convertirMoneda(d.valorMoneda.total, d.trm);
          exigir(Math.abs(esperado - total) <= 100, `El total en pesos (${formatoPesos(total)}) no corresponde a ${moneda} ${formatoPesos(d.valorMoneda.total, true).replace('$ ', '')} con la TRM ${d.trm}.`, 'trm');
        }
      }
      const iva = d.totalesXml && Number.isSafeInteger(d.totalesXml.iva) ? d.totalesXml.iva : calc.iva;
      const retenciones = Array.isArray(d.retencionesEsperadas) ? d.retencionesEsperadas : [];
      retenciones.forEach((r) => {
        exigir(['renta', 'iva', 'ica'].includes(r.tipo), 'Tipo de retención inválido.');
        centavos(r.valor, 'Retención');
      });
      const totalRet = retenciones.reduce((s, r) => s + r.valor, 0);
      const amort = d.amortizacionAnticipo ? centavos(d.amortizacionAnticipo, 'Amortización del anticipo') : 0;
      const garantia = d.retencionGarantia ? centavos(d.retencionGarantia, 'Retención de garantía') : 0;
      exigir(totalRet + amort + garantia <= total, 'Las retenciones, el anticipo y la garantía superan el total de la factura.');
      if (amort > 0) {
        const emp = estricto(ev) ? d.empresaId : undefined;
        const disp = saldoFavorDisponible(e, d.clienteId, d.proyectoId, emp) + saldoFavorDisponible(e, d.clienteId, '', emp);
        exigir(disp >= amort, `El cliente solo tiene ${formatoPesos(disp)} de anticipo disponible para amortizar.`);
      }
      return () => {
        const f = {
          id,
          empresaId: d.empresaId,
          clienteId: d.clienteId,
          proyectoId: d.proyectoId,
          resolucionId: d.resolucionId,
          prefijo,
          numero,
          consecutivo: `${prefijo}${numero}`,
          cufe,
          fechaEmision: d.fechaEmision,
          horaEmision: opcional(d.horaEmision, 20),
          fechaVencimiento: d.fechaVencimiento,
          formaPago: d.formaPago === 'contado' ? 'contado' : 'credito',
          medioPago: opcional(d.medioPago, 40),
          moneda,
          trm: d.trm ? Number(d.trm) : null,
          valorMoneda: moneda !== 'COP' && d.valorMoneda ? { total: d.valorMoneda.total, iva: d.valorMoneda.iva || 0 } : null,
          // Registrada por una versión vieja sin convertir a pesos: hay que anularla y volverla a registrar
          sinConvertir: moneda !== 'COP' && !estricto(ev),
          ordenCompra: opcional(d.ordenCompra, 60),
          observaciones: opcional(d.observaciones, 1000),
          lineas: calc.lineas,
          subtotal: calc.subtotal,
          descuentos: calc.descuentos,
          baseAntesIva: calc.baseAntesIva,
          ajustes: con.ajustes,
          baseRetencion: con.baseRetencion,
          iva,
          total,
          retencionesEsperadas: retenciones,
          amortizacionAnticipo: amort,
          retencionGarantia: garantia,
          fechaLiberacionGarantia: d.fechaLiberacionGarantia && esFecha(d.fechaLiberacionGarantia) ? d.fechaLiberacionGarantia : '',
          netoEsperado: total - totalRet - amort - garantia,
          xmlHash: opcional(d.xmlHash, 64),
          adjuntos: Array.isArray(d.adjuntos) ? d.adjuntos.slice(0, 20) : [],
          origen: d.origen === 'xml' ? 'xml' : 'manual',
          notasCredito: [],
          notasDebito: [],
          aplicaciones: [],
          retenciones: [],
          saldoFavorAplicado: [],
          radian: { eventos: [], aceptada: false, reclamo: false },
          anulada: false,
          registradaPor: ev.usuario,
          registradaEl: ev.fecha,
          reclasificaciones: [],
        };
        if (amort > 0) {
          const libre = !estricto(ev);
          const dePro = Math.min(cajasPara(e, d.clienteId, d.empresaId, d.proyectoId, libre).reduce((s, c) => s + c.valor, 0), amort);
          const cajas = [];
          if (dePro) cajas.push(...tomarDeCajas(e, d.clienteId, d.empresaId, d.proyectoId, dePro, libre));
          if (amort - dePro) cajas.push(...tomarDeCajas(e, d.clienteId, d.empresaId, '', amort - dePro, libre));
          f.saldoFavorAplicado.push({ valor: amort, fecha: d.fechaEmision, evento: ev.id, motivo: 'Amortización de anticipo', cajas });
        }
        e.facturas[id] = f;
        e.idx.numero[claveNum] = id;
        e.idx.cufe[cufe] = id;
        return `Factura ${f.consecutivo} a ${cliente.razonSocial} por ${formatoPesos(total)} (proyecto ${proyecto.codigo}${f.valorMoneda ? `; ${moneda} ${formatoPesos(f.valorMoneda.total, true).replace('$ ', '')} a TRM ${d.trm}` : ''}).`;
      };
    },

    /* Un error de digitación (número, valor, cliente) no se arregla con una nota crédito, que es un
     * documento fiscal: se anula el REGISTRO. Lo hace otra persona, con motivo, y la factura sale de
     * las cuentas pero queda visible. El número y el CUFE quedan libres para registrarla bien. */
    'factura.registro_anulado'(e, ev) {
      const d = ev.datos;
      const f = e.facturas[d.facturaId];
      exigir(f, 'Factura no encontrada.');
      const motivo = motivoDe(d);
      exigir(f.registradaPor !== ev.usuario, 'Quien registró la factura no puede anular su registro: lo hace otro aprobador.');
      exigir(!f.notasCredito.length && !f.notasDebito.length, 'La factura tiene notas: anule primero el registro de las notas.');
      exigir(!f.aplicaciones.some((a) => !a.reversado) && !f.retenciones.some((x) => !x.reversado), 'La factura tiene pagos o retenciones: reverse primero esos recaudos.');
      exigir(!f.saldoFavorAplicado.some((a) => a.motivo !== 'Amortización de anticipo' || a.fecha !== f.fechaEmision), 'La factura tiene saldos a favor aplicados después de registrada: no se puede anular el registro. Use una nota crédito.');
      exigirPeriodoAbierto(e, f.fechaEmision);
      return () => {
        for (const c of favorVigente(f)) moverCaja(e, f.clienteId, c.empresaId, c.proyectoId, c.valor);
        f.descartada = { motivo, por: ev.usuario, fecha: ev.fecha };
        e.facturasDescartadas[f.id] = f;
        delete e.facturas[f.id];
        delete e.idx.numero[`${f.empresaId}:${f.prefijo}:${f.numero}`];
        delete e.idx.cufe[f.cufe];
        return `Registro de la factura ${f.consecutivo} por ${formatoPesos(f.total)} anulado. Motivo: ${motivo}`;
      };
    },

    'nota.registro_anulado'(e, ev) {
      const d = ev.datos;
      const n = e.notas[d.notaId];
      exigir(n, 'Nota no encontrada.');
      const f = e.facturas[n.facturaId];
      const motivo = motivoDe(d);
      exigir(!f.anulada || n.concepto === '2', 'La factura está anulada: anule primero el registro de la nota que la anuló.');
      exigir(!f.anticipoLiberado, 'Esta anulación se registró con una versión anterior y ya devolvió el anticipo: no se puede deshacer.');
      exigir(n.registradaPor !== ev.usuario, 'Quien registró la nota no puede anular su registro.');
      exigirPeriodoAbierto(e, n.fecha);
      const t = totalesFactura(f);
      if (n.clase === 'debito') exigir(t.saldo - n.valor >= 0, 'La factura ya se pagó con el valor de la nota débito: reverse primero ese pago.');
      const devueltos = f.saldoFavorAplicado.filter((a) => a.notaId === n.id);
      const reqs = {};
      for (const a of devueltos) for (const c of a.cajas) reqs[`${c.empresaId}|${c.proyectoId}`] = (reqs[`${c.empresaId}|${c.proyectoId}`] || 0) + c.valor;
      const cajas = (e.saldosFavor[f.clienteId] || { cajas: {} }).cajas;
      for (const [k, v] of Object.entries(reqs)) exigir((cajas[k] || 0) >= v, 'El saldo que devolvió esta nota ya se usó en otra factura: deshaga primero esa aplicación.');
      return () => {
        for (const a of devueltos) for (const c of a.cajas) moverCaja(e, f.clienteId, c.empresaId, c.proyectoId, -c.valor);
        f.saldoFavorAplicado = f.saldoFavorAplicado.filter((a) => a.notaId !== n.id);
        for (const x of f.retenciones) if (x.porNota === n.id && !e.recaudos[x.recaudoId].reversado) {
          x.reversado = false;
          delete x.porNota;
          delete x.reversadoEl;
        }
        for (const r of Object.values(e.recaudos)) for (const x of r.retenciones) if (x.porNota === n.id) delete x.porNota;
        if (n.concepto === '2' && n.clase === 'credito') {
          f.anulada = false;
          delete f.anuladaEl;
        }
        for (const k of ['notasCredito', 'notasDebito']) f[k] = f[k].filter((x) => x.id !== n.id);
        e.notasDescartadas[n.id] = { ...n, descartada: { motivo, por: ev.usuario, fecha: ev.fecha } };
        delete e.notas[n.id];
        delete e.idx.cude[n.cude];
        delete e.idx.notaNumero[`${f.empresaId}:${n.clase}:${n.prefijo}:${n.numero}`];
        return `Registro de la nota ${n.clase} ${n.prefijo}${n.numero} de la factura ${f.consecutivo} anulado. Motivo: ${motivo}`;
      };
    },

    'factura.garantia_liberada'(e, ev) {
      const d = ev.datos;
      const f = e.facturas[d.facturaId];
      exigir(f, 'Factura no encontrada.');
      exigir(f.retencionGarantia > 0, 'La factura no tiene retención de garantía.');
      fecha(d.fecha, 'Fecha en que se puede cobrar la garantía');
      exigir(d.fecha >= f.fechaEmision, 'La garantía no puede cobrarse antes de emitir la factura.');
      return () => {
        const antes = f.fechaLiberacionGarantia;
        f.fechaLiberacionGarantia = d.fecha;
        return `Garantía de la factura ${f.consecutivo}: se cobra desde el ${d.fecha}${antes ? ` (antes: ${antes})` : ''}.`;
      };
    },

    /** Agrega un soporte (PDF, XML, comprobante) a algo ya registrado. No quita ni cambia los que hay. */
    'soporte.agregado'(e, ev) {
      const d = ev.datos;
      const donde = { factura: () => facturaDe(e, d.id), nota: () => e.notas[d.id], recaudo: () => e.recaudos[d.id] }[d.de];
      exigir(donde, 'Documento desconocido.');
      const x = donde();
      exigir(x, 'No se encontró a qué pertenece el soporte.');
      exigir(d.adjunto && /^[0-9a-f]{64}$/.test(d.adjunto.hash || ''), 'Archivo inválido.');
      const nombre = texto(d.adjunto.nombre, 'Nombre del archivo', 200);
      exigir((x.adjuntos || []).length < 40, 'Ya hay 40 soportes en este registro.');
      exigir(!(x.adjuntos || []).some((a) => a.hash === d.adjunto.hash), 'Ese archivo ya está adjunto.');
      return () => {
        x.adjuntos = [...(x.adjuntos || []), { hash: d.adjunto.hash, nombre, tipo: opcional(d.adjunto.tipo, 80), por: ev.usuario, fecha: ev.fecha }];
        return `Soporte «${nombre}» agregado a ${d.de === 'factura' ? `la factura ${x.consecutivo}` : d.de === 'nota' ? `la nota ${x.prefijo}${x.numero}` : `el recaudo de ${formatoPesos(x.valor)} del ${x.fecha}`}.`;
      };
    },

    'factura.reclasificada'(e, ev) {
      const d = ev.datos;
      const f = e.facturas[d.facturaId];
      exigir(f, 'Factura no encontrada.');
      const p = e.proyectos[d.proyectoId];
      exigir(p && p.clienteId === f.clienteId, 'El proyecto nuevo debe ser del mismo cliente.');
      exigir(p.id !== f.proyectoId, 'La factura ya está en ese proyecto.');
      if (estricto(ev)) exigirPeriodoAbierto(e, f.fechaEmision);
      texto(d.motivo, 'Motivo de la reclasificación');
      exigir(f.registradaPor !== ev.usuario, 'Quien registró la factura no puede aprobar su reclasificación.');
      return () => {
        const antes = e.proyectos[f.proyectoId].codigo;
        f.reclasificaciones.push({ de: f.proyectoId, a: p.id, motivo: d.motivo, por: ev.usuario, fecha: ev.fecha });
        f.proyectoId = p.id;
        return `Factura ${f.consecutivo} pasó del proyecto ${antes} al ${p.codigo}. Motivo: ${d.motivo}`;
      };
    },

    'factura.evento_radian'(e, ev) {
      const d = ev.datos;
      const f = e.facturas[d.facturaId];
      exigir(f, 'Factura no encontrada.');
      const TIPOS = { '030': 'Acuse de recibo', '031': 'Reclamo', '032': 'Recibo del bien o servicio', '033': 'Aceptación expresa', '034': 'Aceptación tácita' };
      exigir(TIPOS[d.codigo], 'Evento RADIAN desconocido.');
      fechaMov(ev, d.fecha, 'Fecha del evento');
      exigir(!f.radian.eventos.some((x) => x.codigo === d.codigo), `El evento ${TIPOS[d.codigo]} ya está registrado.`);
      if (d.codigo === '033' || d.codigo === '034') exigir(!f.radian.reclamo, 'La factura tiene un reclamo: no puede aceptarse.');
      if (d.codigo === '031') exigir(!f.radian.aceptada, 'La factura ya fue aceptada.');
      if (estricto(ev)) {
        exigir(!f.anulada, 'La factura está anulada.');
        exigir(d.fecha >= f.fechaEmision, 'El evento no puede ser anterior a la factura.');
        // Orden del RADIAN: acuse (030) → recibo del bien (032) → aceptación (033/034) o reclamo (031)
        const previo = { '032': '030', '033': '032', '034': '032', '031': '030' }[d.codigo];
        const ant = previo && f.radian.eventos.find((x) => x.codigo === previo);
        if (previo) {
          exigir(ant, `Primero registre «${TIPOS[previo]}»: el RADIAN exige ese orden.`, 'orden_radian');
          exigir(d.fecha >= ant.fecha, `«${TIPOS[d.codigo]}» no puede ser anterior a «${TIPOS[previo]}» (${ant.fecha}).`);
        }
        if (d.codigo === '034') exigir(d.fecha >= sumarHabiles(ant.fecha, 3), `La aceptación tácita opera 3 días hábiles después del recibo del bien o servicio: desde el ${sumarHabiles(ant.fecha, 3)}.`);
      }
      return () => {
        f.radian.eventos.push({ codigo: d.codigo, nombre: TIPOS[d.codigo], fecha: d.fecha, cude: opcional(d.cude, 96), detalle: opcional(d.detalle, 500) });
        if (d.codigo === '033' || d.codigo === '034') f.radian.aceptada = true;
        if (d.codigo === '031') f.radian.reclamo = true;
        return `Factura ${f.consecutivo}: ${TIPOS[d.codigo]} (${d.fecha}).`;
      };
    },

    'nota.registrada'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.notas[id], 'La nota ya existe.');
      exigir(['credito', 'debito'].includes(d.clase), 'Clase de nota inválida.');
      const f = e.facturas[d.facturaId];
      exigir(f, 'La nota debe referirse a una factura registrada.');
      exigir(!f.anulada, 'La factura ya está anulada.');
      fechaMov(ev, d.fecha, 'Fecha de la nota');
      exigir(d.fecha >= f.fechaEmision, 'La nota no puede ser anterior a la factura.');
      exigirPeriodoAbierto(e, d.fecha);
      const valor = centavos(d.valor, 'Valor de la nota', { min: 1 });
      const cude = String(d.cude || '').trim().toLowerCase();
      exigir(/^[0-9a-f]{96}$/.test(cude), 'El CUDE debe tener 96 caracteres hexadecimales.');
      exigir(!e.idx.cude[cude], 'Ese CUDE ya está registrado.');
      const claveNum = `${f.empresaId}:${d.clase}:${opcional(d.prefijo, 6).toUpperCase()}:${d.numero}`;
      exigir(!e.idx.notaNumero[claveNum], 'Esa nota ya está registrada.');
      // Códigos de corrección DIAN (Anexo técnico 1.9): crédito 1-6, débito 1-4
      const concepto = String(d.concepto || '');
      exigir(d.clase === 'credito' ? /^[1-6]$/.test(concepto) : /^[1-4]$/.test(concepto), 'Concepto de corrección DIAN inválido.');
      const anula = d.clase === 'credito' && concepto === '2';
      const t = totalesFactura(f);
      const tope = f.total + t.notasDebito - t.notasCredito;
      let plan = null;
      if (!estricto(ev)) {
        if (d.clase === 'credito') exigir(valor <= t.saldo, 'La nota crédito supera el saldo de la factura.');
        if (anula) exigir(valor === t.saldo && t.recaudado === 0, 'Una anulación (concepto 2) debe ser por el total y sobre una factura sin recaudos.');
      } else {
        const u = e.usuarios[ev.usuario];
        if (anula) {
          exigir(u.roles.includes('aprobador'), 'La nota que anula la factura la registra un aprobador.', 'permiso');
          exigir(f.registradaPor !== ev.usuario, 'Quien registró la factura no puede registrar su anulación: lo hace otro aprobador.', 'permiso');
          exigir(valor === tope, `Una anulación (concepto 2) debe ser por el total de la factura: ${formatoPesos(tope)}.`);
        } else exigir(u.roles.includes('facturacion'), 'Las notas las registra facturación; el aprobador solo registra la que anula la factura.', 'permiso');
        if (d.iva !== undefined) exigir(Number.isSafeInteger(d.iva) && d.iva >= 0 && d.iva < valor, 'El IVA de la nota no es válido.');
        if (d.clase === 'credito') {
          exigir(valor <= tope, `La nota crédito (${formatoPesos(valor)}) supera lo que queda de la factura (${formatoPesos(tope)}).`);
          plan = planDevolucion(f, t, valor, anula);
        }
      }
      return () => {
        const n = {
          id,
          clase: d.clase,
          facturaId: f.id,
          prefijo: opcional(d.prefijo, 6).toUpperCase(),
          numero: String(d.numero),
          cude,
          fecha: d.fecha,
          concepto,
          descripcion: opcional(d.descripcion, 500),
          valor,
          iva: d.iva || 0,
          xmlHash: opcional(d.xmlHash, 64),
          adjuntos: Array.isArray(d.adjuntos) ? d.adjuntos.slice(0, 20) : [],
          registradaPor: ev.usuario,
        };
        e.notas[id] = n;
        e.idx.cude[cude] = id;
        e.idx.notaNumero[claveNum] = id;
        (d.clase === 'credito' ? f.notasCredito : f.notasDebito).push(n);
        let extra = '';
        if (plan) {
          for (const c of plan.favor) moverCaja(e, f.clienteId, c.empresaId, c.proyectoId, c.valor);
          const vf = plan.favor.reduce((s, c) => s + c.valor, 0);
          if (vf) f.saldoFavorAplicado.push({ valor: -vf, fecha: d.fecha, evento: ev.id, notaId: id, motivo: 'Anticipo devuelto por nota crédito', cajas: plan.favor });
          if (plan.caja) {
            moverCaja(e, f.clienteId, f.empresaId, '', plan.caja);
            f.saldoFavorAplicado.push({ valor: -plan.caja, fecha: d.fecha, evento: ev.id, notaId: id, clase: 'caja', motivo: 'Pago que pasó a saldo a favor por nota crédito', cajas: [{ empresaId: f.empresaId, proyectoId: '', valor: plan.caja }] });
          }
          if (plan.retenciones)
            for (const x of f.retenciones) if (!x.reversado) {
              Object.assign(x, { reversado: true, reversadoEl: d.fecha, porNota: id });
              const y = e.recaudos[x.recaudoId].retenciones.find((z) => z.id === x.id);
              if (y) y.porNota = id;
            }
          n.devuelto = { anticipo: vf, saldoFavor: plan.caja, retenciones: plan.retenciones || 0 };
          if (vf) extra += ` ${formatoPesos(vf)} volvieron al anticipo del cliente.`;
          if (plan.caja) extra += ` ${formatoPesos(plan.caja)} ya pagados quedaron como saldo a favor del cliente.`;
          if (plan.retenciones) extra += ` Se reversaron retenciones por ${formatoPesos(plan.retenciones)}.`;
        } else if (anula) {
          // Regla vieja: la nota era por el saldo y el anticipo se quedaba consumido. Se devuelve aquí,
          // sin tocar las sumas de la factura, que ya cuadran.
          for (const c of favorVigente(f)) moverCaja(e, f.clienteId, c.empresaId, c.proyectoId, c.valor);
          f.anticipoLiberado = true;
        }
        if (anula) {
          f.anulada = true;
          f.anuladaEl = d.fecha;
        }
        return `Nota ${d.clase} ${n.prefijo}${n.numero} por ${formatoPesos(valor)} a la factura ${f.consecutivo}${anula ? ' (anulación)' : ''}.${extra}`;
      };
    },

    'recaudo.registrado'(e, ev) {
      const d = ev.datos;
      const id = texto(d.id, 'Identificador');
      exigir(!e.recaudos[id], 'El recaudo ya existe.');
      const cliente = e.clientes[d.clienteId];
      exigir(cliente, 'Cliente no encontrado.');
      fechaMov(ev, d.fecha, 'Fecha del recaudo');
      exigirPeriodoAbierto(e, d.fecha);
      const valor = centavos(d.valor, 'Valor recibido');
      texto(d.cuenta, 'Cuenta bancaria', 80);
      const aplic = Array.isArray(d.aplicaciones) ? d.aplicaciones : [];
      const rets = Array.isArray(d.retenciones) ? d.retenciones : [];
      exigir(valor > 0 || rets.length > 0, 'El recaudo debe tener un valor recibido o retenciones.');
      // Por factura: lo aplicado + lo retenido no puede superar su saldo
      const porFactura = {};
      for (const a of aplic) {
        const f = e.facturas[a.facturaId];
        exigir(f && f.clienteId === d.clienteId, 'Una de las facturas no es de este cliente.');
        exigir(!f.anulada, `La factura ${f.consecutivo} está anulada.`);
        centavos(a.valor, `Valor aplicado a ${f.consecutivo}`, { min: 1 });
        porFactura[f.id] = (porFactura[f.id] || 0) + a.valor;
      }
      for (const r of rets) {
        const f = e.facturas[r.facturaId];
        exigir(f && f.clienteId === d.clienteId, 'Una retención es de una factura de otro cliente.');
        exigir(['renta', 'iva', 'ica'].includes(r.tipo), 'Tipo de retención inválido.');
        centavos(r.valor, 'Retención', { min: 1 });
        if (r.ppm !== undefined) ppm(r.ppm, 'Tarifa de la retención');
        porFactura[f.id] = (porFactura[f.id] || 0) + r.valor;
      }
      const empresas = [...new Set(Object.keys(porFactura).map((x) => e.facturas[x].empresaId))];
      const activas = Object.values(e.empresas).filter((x) => x.activa);
      const pro = e.proyectos[d.proyectoId];
      const empresaId = d.empresaId || (empresas.length === 1 ? empresas[0] : '') || (pro && pro.empresaId) || (activas.length === 1 ? activas[0].id : '');
      if (estricto(ev)) {
        exigir(empresas.length <= 1, 'Las facturas son de empresas distintas: registre un pago por cada empresa.');
        exigir(e.empresas[empresaId], 'Indique qué empresa recibió el pago.', 'empresa');
        exigir(!empresas.length || empresas[0] === empresaId, 'Las facturas son de otra empresa.');
        for (const fid of Object.keys(porFactura)) exigir(d.fecha >= e.facturas[fid].fechaEmision, `El pago (${d.fecha}) es anterior a la factura ${e.facturas[fid].consecutivo} (${e.facturas[fid].fechaEmision}). Si fue un anticipo, regístrelo como anticipo.`, 'fecha');
        const igual = !d.confirmaRepetido && Object.values(e.recaudos).find((x) => !x.reversado && x.clienteId === d.clienteId && x.fecha === d.fecha && x.valor === valor && valor > 0 && mismaCuenta(x.cuenta, d.cuenta) && !(x.referencia && d.referencia && x.referencia !== String(d.referencia).trim()));
        exigir(!igual, `Ya hay un pago de este cliente por ${formatoPesos(valor)} del ${d.fecha} en esa cuenta. Si es otro pago distinto, confírmelo o escriba su referencia.`, 'repetido');
      }
      for (const [fid, v] of Object.entries(porFactura)) {
        const t = totalesFactura(e.facturas[fid]);
        exigir(v <= t.saldo, `A la factura ${e.facturas[fid].consecutivo} se le aplican ${formatoPesos(v)} y su saldo es ${formatoPesos(t.saldo)}.`);
      }
      const aplicado = aplic.reduce((s, a) => s + a.valor, 0);
      exigir(aplicado <= valor, `Se aplican ${formatoPesos(aplicado)} y solo se recibieron ${formatoPesos(valor)}.`);
      const excedente = valor - aplicado;
      if (excedente > 0) exigir(['anticipo', 'saldo_favor'].includes(d.destinoExcedente), `Quedan ${formatoPesos(excedente)} sin aplicar: indique si es un anticipo o un saldo a favor del cliente.`);
      if (d.proyectoId) exigir(e.proyectos[d.proyectoId] && e.proyectos[d.proyectoId].clienteId === d.clienteId, 'El proyecto no es de este cliente.');
      if (d.referencia) {
        const k = `${d.cuenta}:${d.referencia}`;
        exigir(!e.idx.refBanco[k], `Ya hay un recaudo con la referencia ${d.referencia} en esa cuenta.`);
      }
      return () => {
        const r = {
          id,
          clienteId: d.clienteId,
          empresaId,
          proyectoId: d.proyectoId || '',
          fecha: d.fecha,
          valor,
          cuenta: d.cuenta,
          medio: opcional(d.medio, 40),
          referencia: opcional(d.referencia, 80),
          observaciones: opcional(d.observaciones, 500),
          aplicaciones: aplic.map((a) => ({ facturaId: a.facturaId, valor: a.valor })),
          retenciones: rets.map((x) => ({ facturaId: x.facturaId, tipo: x.tipo, base: x.base || 0, ppm: x.ppm || 0, valor: x.valor, certificado: null })),
          excedente,
          destinoExcedente: excedente > 0 ? d.destinoExcedente : '',
          reversado: false,
          conciliado: null,
          registradoPor: ev.usuario,
          adjuntos: Array.isArray(d.adjuntos) ? d.adjuntos.slice(0, 20) : [],
        };
        r.retenciones.forEach((x, i) => (x.id = `${id}#r${i}`));
        e.recaudos[id] = r;
        if (r.referencia) e.idx.refBanco[`${r.cuenta}:${r.referencia}`] = id;
        for (const a of r.aplicaciones) e.facturas[a.facturaId].aplicaciones.push({ recaudoId: id, valor: a.valor, fecha: r.fecha, reversado: false });
        for (const x of r.retenciones) e.facturas[x.facturaId].retenciones.push({ ...x, recaudoId: id, fecha: r.fecha, reversado: false });
        if (excedente > 0) moverCaja(e, r.clienteId, empresaId, r.destinoExcedente === 'anticipo' ? r.proyectoId : '', excedente);
        return `Recaudo de ${formatoPesos(valor)} de ${cliente.razonSocial} (${r.aplicaciones.length} factura(s)${excedente ? `, ${formatoPesos(excedente)} como ${r.destinoExcedente === 'anticipo' ? 'anticipo' : 'saldo a favor'}` : ''}).`;
      };
    },

    'recaudo.reversado'(e, ev) {
      const d = ev.datos;
      const r = e.recaudos[d.recaudoId];
      exigir(r, 'Recaudo no encontrado.');
      exigir(!r.reversado, 'El recaudo ya fue reversado.');
      texto(d.motivo, 'Motivo de la reversión');
      exigir(r.registradoPor !== ev.usuario, 'Quien registró el recaudo no puede aprobar su reversión.');
      fechaMov(ev, d.fecha, 'Fecha de la reversión');
      if (estricto(ev)) exigir(d.fecha >= r.fecha, `La reversión no puede ser anterior al pago (${r.fecha}).`);
      exigirPeriodoAbierto(e, d.fecha);
      const k = r.destinoExcedente === 'anticipo' ? r.proyectoId : '';
      // Si una nota crédito pasó parte de este pago al saldo a favor, esa parte también se recoge
      const recoger = [];
      for (const fid of new Set(r.aplicaciones.map((a) => a.facturaId))) {
        const f = facturaDe(e, fid);
        const queda = totalesFactura(f).recaudado - f.aplicaciones.filter((a) => a.recaudoId === r.id && !a.reversado).reduce((s, a) => s + a.valor, 0);
        const v = cajaDevuelta(f) - queda;
        if (v > 0) recoger.push({ f, valor: v });
      }
      const pide = {};
      if (r.excedente > 0) pide[k] = r.excedente;
      for (const x of recoger) pide[''] = (pide[''] || 0) + x.valor;
      const libre = !estricto(ev);
      for (const [p, v] of Object.entries(pide)) exigir(cajasPara(e, r.clienteId, r.empresaId, p, libre).reduce((s, c) => s + c.valor, 0) >= v, 'El anticipo o saldo a favor de este recaudo ya se usó: reverse primero esas aplicaciones.');
      return () => {
        r.reversado = { motivo: d.motivo, por: ev.usuario, fecha: d.fecha };
        for (const f of [...Object.values(e.facturas), ...Object.values(e.facturasDescartadas)])
          for (const a of [...f.aplicaciones, ...f.retenciones]) if (a.recaudoId === r.id && !a.reversado) Object.assign(a, { reversado: true, reversadoEl: d.fecha });
        if (r.excedente > 0) tomarDeCajas(e, r.clienteId, r.empresaId, k, r.excedente, libre);
        for (const x of recoger) {
          const cajas = tomarDeCajas(e, r.clienteId, r.empresaId, '', x.valor, libre);
          x.f.saldoFavorAplicado.push({ valor: x.valor, fecha: d.fecha, evento: ev.id, clase: 'caja', motivo: 'Saldo a favor retirado por la reversión del pago', cajas });
        }
        // La referencia queda libre para registrar el pago bien, y el movimiento del banco vuelve a estar por conciliar
        const ref = `${r.cuenta}:${r.referencia}`;
        if (r.referencia && e.idx.refBanco[ref] === r.id) delete e.idx.refBanco[ref];
        soltarConciliacion(e, r);
        return `Recaudo de ${formatoPesos(r.valor)} del ${r.fecha} reversado. Motivo: ${d.motivo}`;
      };
    },

    'saldo_favor.aplicado'(e, ev) {
      const d = ev.datos;
      const f = e.facturas[d.facturaId];
      exigir(f, 'Factura no encontrada.');
      exigir(!f.anulada, 'La factura está anulada.');
      const valor = centavos(d.valor, 'Valor', { min: 1 });
      fechaMov(ev, d.fecha, 'Fecha');
      exigirPeriodoAbierto(e, d.fecha);
      if (estricto(ev)) exigir(d.fecha >= f.fechaEmision, 'No se puede aplicar antes de la fecha de la factura.');
      const libre = !estricto(ev);
      const k = d.desde === 'anticipo' ? f.proyectoId : '';
      exigir(cajasPara(e, f.clienteId, f.empresaId, k, libre).reduce((s, c) => s + c.valor, 0) >= valor, `El cliente no tiene ${formatoPesos(valor)} ${d.desde === 'anticipo' ? 'de anticipo en este proyecto' : 'de saldo a favor'}${Object.keys(e.empresas).length > 1 ? ` con ${e.empresas[f.empresaId].razonSocial}` : ''}.`);
      exigir(valor <= totalesFactura(f).saldo, 'El valor supera el saldo de la factura.');
      return () => {
        const cajas = tomarDeCajas(e, f.clienteId, f.empresaId, k, valor, libre);
        f.saldoFavorAplicado.push({ valor, fecha: d.fecha, evento: ev.id, motivo: d.desde === 'anticipo' ? 'Amortización de anticipo' : 'Saldo a favor', cajas });
        return `${formatoPesos(valor)} de ${d.desde === 'anticipo' ? 'anticipo' : 'saldo a favor'} aplicados a la factura ${f.consecutivo}.`;
      };
    },

    'retencion.certificada'(e, ev) {
      const d = ev.datos;
      const r = e.recaudos[d.recaudoId];
      exigir(r, 'Recaudo no encontrado.');
      const x = r.retenciones.find((y) => y.id === d.retencionId);
      exigir(x, 'Retención no encontrada.');
      exigir(!x.certificado, 'Esa retención ya tiene certificado.');
      fechaMov(ev, d.fecha, 'Fecha del certificado');
      if (estricto(ev)) exigir(!r.reversado && !x.porNota, 'Esa retención fue reversada.');
      return () => {
        x.certificado = { fecha: d.fecha, numero: opcional(d.numero, 60), periodo: opcional(d.periodo, 20), archivo: opcional(d.archivo, 200) };
        const fr = facturaDe(e, x.facturaId).retenciones.find((y) => y.id === x.id);
        if (fr) fr.certificado = x.certificado;
        return `Certificado de retención ${x.tipo} de ${formatoPesos(x.valor)} recibido.`;
      };
    },

    'banco.movimientos_importados'(e, ev) {
      const d = ev.datos;
      texto(d.cuenta, 'Cuenta', 80);
      exigir(Array.isArray(d.movimientos) && d.movimientos.length > 0 && d.movimientos.length <= 5000, 'Movimientos inválidos.');
      for (const m of d.movimientos) {
        texto(m.id, 'Identificador del movimiento');
        fecha(m.fecha, 'Fecha del movimiento');
        exigir(Number.isSafeInteger(m.valor), 'Valor de movimiento inválido.');
      }
      return () => {
        let nuevos = 0;
        for (const m of d.movimientos) {
          if (e.movimientosBanco[m.id]) continue;
          e.movimientosBanco[m.id] = { id: m.id, cuenta: d.cuenta, fecha: m.fecha, valor: m.valor, descripcion: opcional(m.descripcion, 300), referencia: opcional(m.referencia, 80), recaudoId: null };
          nuevos++;
        }
        return `${nuevos} movimientos bancarios importados de ${d.cuenta} (${d.movimientos.length - nuevos} ya existían).`;
      };
    },

    // Un pago con un movimiento, varios pagos en una sola consignación, o un pago que llegó en partes.
    // La diferencia solo se acepta si es la comisión del banco y se declara.
    'banco.conciliado'(e, ev) {
      const d = ev.datos;
      const movs = [...new Set(d.movimientoIds || [d.movimientoId])].map((x) => e.movimientosBanco[x]);
      const recs = [...new Set(d.recaudoIds || [d.recaudoId])].map((x) => e.recaudos[x]);
      exigir(movs.length && recs.length && movs.every(Boolean) && recs.every(Boolean), 'Movimiento o recaudo no encontrado.');
      exigir(movs.every((m) => !m.recaudoId) && recs.every((r) => !r.conciliado), 'Ya está conciliado.');
      exigir(recs.every((r) => !r.reversado), 'El recaudo está reversado.');
      const vm = movs.reduce((s, m) => s + m.valor, 0);
      const vr = recs.reduce((s, r) => s + r.valor, 0);
      const comision = d.comision || 0;
      if (estricto(ev)) {
        exigir(movs.length === 1 || recs.length === 1, 'Concilie un movimiento con varios pagos, o un pago con varios movimientos, pero no varios con varios.');
        exigir(movs.every((m) => m.valor > 0) && vr > 0, 'Solo se concilian ingresos.');
        for (const r of recs) for (const m of movs) exigir(mismaCuenta(m.cuenta, r.cuenta), `El pago entró a «${r.cuenta}» y el movimiento es de «${m.cuenta}».`, 'cuenta');
        exigir(Number.isSafeInteger(comision) && comision >= 0 && comision <= Math.round(vr * 0.1), 'La comisión del banco no puede superar el 10 % del pago.');
      }
      exigir(vm === vr - comision, `El banco (${formatoPesos(vm)}) y lo registrado (${formatoPesos(vr)}${comision ? ` menos ${formatoPesos(comision)} de comisión` : ''}) no son del mismo valor.`);
      return () => {
        for (const m of movs) m.recaudoId = recs[0].id;
        for (const r of recs) r.conciliado = { movimientoId: movs[0].id, movimientoIds: movs.map((m) => m.id), recaudoIds: recs.map((x) => x.id), comision, por: ev.usuario, fecha: ev.fecha };
        return `${recs.length > 1 ? `${recs.length} recaudos por ${formatoPesos(vr)} conciliados` : `Recaudo de ${formatoPesos(vr)} conciliado`} con ${movs.length > 1 ? `${movs.length} movimientos` : `el movimiento del ${movs[0].fecha}`}${comision ? ` (comisión del banco: ${formatoPesos(comision)})` : ''}.`;
      };
    },

    'banco.conciliacion_deshecha'(e, ev) {
      const r = e.recaudos[ev.datos.recaudoId];
      exigir(r && r.conciliado, 'Ese recaudo no está conciliado.');
      const motivo = motivoDe(ev.datos);
      return () => {
        soltarConciliacion(e, r);
        return `Conciliación del recaudo de ${formatoPesos(r.valor)} del ${r.fecha} deshecha. Motivo: ${motivo}`;
      };
    },

    'periodo.cerrado'(e, ev) {
      const p = ev.datos.periodo;
      exigir(/^\d{4}-\d{2}$/.test(p), 'Período inválido (AAAA-MM).');
      exigir(!e.periodosCerrados[p], 'El período ya está cerrado.');
      if (estricto(ev)) exigir(Number(p.slice(5)) >= 1 && Number(p.slice(5)) <= 12 && p < periodoDe(hoyColombia(Date.parse(ev.fecha))), 'Solo se cierran meses que ya terminaron.');
      return () => {
        e.periodosCerrados[p] = { por: ev.usuario, fecha: ev.fecha };
        return `Período ${p} cerrado.`;
      };
    },
    'periodo.reabierto'(e, ev) {
      const p = ev.datos.periodo;
      exigir(e.periodosCerrados[p], 'El período no está cerrado.');
      texto(ev.datos.motivo, 'Motivo');
      return () => {
        delete e.periodosCerrados[p];
        return `Período ${p} reabierto. Motivo: ${ev.datos.motivo}`;
      };
    },
  };

  /** Valida el evento contra el estado y lo aplica. Lanza ErrorNegocio si no procede. */
  function aplicar(e, ev) {
    exigir(ev && typeof ev === 'object', 'Evento inválido.');
    exigir(ev.seq === e.seq + 1, `Evento fuera de orden (${ev.seq}; se esperaba ${e.seq + 1}).`, 'orden');
    const m = MANEJADORES[ev.tipo];
    exigir(m, `Tipo de evento desconocido: ${ev.tipo}.`);
    if (ev.tipo !== 'sistema.iniciado') exigir(e.iniciado, 'El sistema no ha sido iniciado.');
    // Autorización: el primer administrador se crea en el evento 2, sin usuario previo
    const arranque = (ev.tipo === 'usuario.creado' && Object.keys(e.usuarios).length === 0) || ev.tipo === 'sistema.iniciado' || ev.tipo === 'usuario.clave_recuperada';
    if (!arranque) {
      const u = e.usuarios[ev.usuario];
      exigir(u && u.activo, 'Usuario no autorizado.', 'permiso');
      exigir(puede(u, ev.tipo), `El rol de ${u.usuario} no permite «${ev.tipo}».`, 'permiso');
    }
    exigir(ev.datos && typeof ev.datos === 'object', 'Evento sin datos.');
    const confirmar = m(e, ev);
    let resumen;
    try {
      resumen = confirmar() + (ev.datos.via === 'arko' ? ' · vía ARKO' : '');
    } catch (err) {
      err.parcial = true; // el estado pudo quedar a medias: quien llama debe reconstruirlo
      throw err;
    }
    e.seq = ev.seq;
    e.ultimoHash = ev.hash || '';
    e.bitacora.push({ seq: ev.seq, fecha: ev.fecha, usuario: ev.usuario, tipo: ev.tipo, resumen, hash: ev.hash || '' });
    return resumen;
  }

  /** Comprueba si un evento se puede aplicar sin modificar el estado real. */
  function probar(e, ev) {
    const copia = clonarEstado(e);
    return aplicar(copia, ev);
  }

  function clonarEstado(e) {
    return typeof structuredClone === 'function' ? structuredClone(e) : JSON.parse(JSON.stringify(e));
  }

  /** Reconstruye el estado. Se detiene en el primer evento que no cumpla las reglas. */
  function reconstruir(eventos) {
    const e = crearEstado();
    for (const ev of eventos) aplicar(e, ev);
    return e;
  }

  /**
   * Aplica un evento que YA está en la bitácora. Si no cumple las reglas, no detiene el programa: lo
   * deja en cuarentena (visible y sin efecto) y sigue. Si lo escribió una versión más nueva, el
   * programa queda en solo consulta hasta que se actualice.
   */
  function aplicarTolerante(e, ev) {
    exigir(ev && ev.seq === e.seq + 1, `Evento fuera de orden (${ev && ev.seq}; se esperaba ${e.seq + 1}).`, 'orden');
    const nuevo = !MANEJADORES[ev.tipo] || Number((ev.datos && ev.datos.esquema) || 1) > VERSION_ESQUEMA;
    if (nuevo) e.requiereActualizar = true;
    try {
      return aplicar(e, ev);
    } catch (err) {
      if (err.parcial) throw err;
      return apartar(e, ev, err.message);
    }
  }
  function apartar(e, ev, motivo) {
    e.cuarentena.push({ seq: ev.seq, tipo: ev.tipo, usuario: ev.usuario, fecha: ev.fecha, motivo });
    e.seq = ev.seq;
    e.ultimoHash = ev.hash || '';
    const resumen = `NO SE APLICÓ «${ev.tipo}»: ${motivo}`;
    e.bitacora.push({ seq: ev.seq, fecha: ev.fecha, usuario: ev.usuario, tipo: ev.tipo, resumen, hash: ev.hash || '', cuarentena: true });
    return resumen;
  }
  function reconstruirTolerante(eventos) {
    const dañinos = new Map(); // fallaron a mitad de camino: se apartan sin intentarlos
    for (;;) {
      const e = crearEstado();
      let otraVez = false;
      for (const ev of eventos) {
        if (dañinos.has(ev.seq)) apartar(e, ev, dañinos.get(ev.seq));
        else
          try {
            aplicarTolerante(e, ev);
          } catch (err) {
            if (!err.parcial) throw err;
            dañinos.set(ev.seq, err.message);
            otraVez = true;
            break;
          }
      }
      if (!otraVez) return e;
    }
  }

  /* ═══════════════  Consultas  ═══════════════ */
  const TRAMOS = [
    { clave: 'por_vencer', nombre: 'Por vencer', desde: -Infinity, hasta: 0 },
    { clave: 'd1_30', nombre: '1-30 días', desde: 1, hasta: 30 },
    { clave: 'd31_60', nombre: '31-60 días', desde: 31, hasta: 60 },
    { clave: 'd61_90', nombre: '61-90 días', desde: 61, hasta: 90 },
    { clave: 'd91_180', nombre: '91-180 días', desde: 91, hasta: 180 },
    { clave: 'd181_360', nombre: '181-360 días', desde: 181, hasta: 360 },
    { clave: 'mas_360', nombre: 'Más de 360 días', desde: 361, hasta: Infinity },
  ];
  const tramoDe = (dias) => TRAMOS.find((t) => dias >= t.desde && dias <= t.hasta).clave;

  const pasa = (f, filtro) => (!filtro.clienteId || f.clienteId === filtro.clienteId) && (!filtro.proyectoId || f.proyectoId === filtro.proyectoId) && (!filtro.empresaId || f.empresaId === filtro.empresaId);

  /** Cartera por edades al corte. La garantía retenida se cuenta por su fecha de liberación. */
  function carteraPorEdades(e, corte, filtro = {}) {
    const filas = {};
    const totales = Object.fromEntries(TRAMOS.map((t) => [t.clave, 0]));
    totales.total = 0;
    totales.vencido = 0;
    for (const f of Object.values(e.facturas)) {
      if ((f.anulada && (!f.anuladaEl || f.anuladaEl <= corte)) || f.fechaEmision > corte || !pasa(f, filtro)) continue;
      const partes = partesExigibles(f, corte);
      if (!partes.length) continue;
      const fila = (filas[f.clienteId] = filas[f.clienteId] || { clienteId: f.clienteId, ...Object.fromEntries(TRAMOS.map((x) => [x.clave, 0])), total: 0, vencido: 0, facturas: [] });
      let saldo = 0, atraso = 0;
      for (const p of partes) {
        const dias = p.vence ? diasEntre(p.vence, corte) : 0;
        const tr = tramoDe(dias);
        fila[tr] += p.valor;
        totales[tr] += p.valor;
        if (dias > 0) {
          fila.vencido += p.valor;
          totales.vencido += p.valor;
        }
        saldo += p.valor;
        atraso = Math.max(atraso, dias);
      }
      fila.total += saldo;
      totales.total += saldo;
      fila.facturas.push({ facturaId: f.id, saldo, diasVencida: atraso });
    }
    return { corte, tramos: TRAMOS, filas: Object.values(filas).sort((a, b) => b.total - a.total), totales };
  }

  /**
   * Totales de una factura con los movimientos hasta la fecha de corte. Un pago reversado después del
   * corte sigue contando en él: un informe viejo da siempre lo mismo.
   */
  function totalesAlCorte(f, corte) {
    if (!corte) return totalesFactura(f);
    const alCorte = (l) => l.filter((a) => a.fecha <= corte).map((a) => (a.reversado && a.reversadoEl && a.reversadoEl > corte ? { ...a, reversado: false } : a));
    return totalesFactura({ ...f, notasCredito: alCorte(f.notasCredito), notasDebito: alCorte(f.notasDebito), aplicaciones: alCorte(f.aplicaciones), retenciones: alCorte(f.retenciones), saldoFavorAplicado: alCorte(f.saldoFavorAplicado) });
  }

  /** Cifras de un período. Una reversión resta en el mes en que se hizo, no en el del pago. */
  function resumenGeneral(e, { desde, hasta, hoy, ...filtro }) {
    const en = (f) => f >= desde && f <= hasta;
    const o = { facturado: 0, base: 0, iva: 0, notasCredito: 0, notasDebito: 0, ivaNotas: 0, recaudado: 0, retenido: 0, recibido: 0, porCobrar: 0, vencido: 0, facturas: 0 };
    for (const f of Object.values(e.facturas)) {
      if (!pasa(f, filtro)) continue;
      if (en(f.fechaEmision)) {
        o.facturado += f.total;
        o.base += f.baseAntesIva;
        o.iva += f.iva;
        o.facturas++;
      }
      for (const n of f.notasCredito) if (en(n.fecha)) {
        o.notasCredito += n.valor;
        o.ivaNotas -= n.iva || 0;
      }
      for (const n of f.notasDebito) if (en(n.fecha)) {
        o.notasDebito += n.valor;
        o.ivaNotas += n.iva || 0;
      }
      const mov = (l) => l.reduce((s, a) => s + (en(a.fecha) ? a.valor : 0) - (a.reversado && a.reversadoEl && en(a.reversadoEl) ? a.valor : 0), 0);
      o.recaudado += mov(f.aplicaciones);
      o.retenido += mov(f.retenciones);
      if (f.anulada) continue;
      for (const p of partesExigibles(f)) {
        o.porCobrar += p.valor;
        if (p.vence && p.vence < hoy) o.vencido += p.valor;
      }
    }
    // Lo que entró al banco, con anticipos y saldos a favor incluidos
    for (const r of Object.values(e.recaudos)) {
      if ((filtro.empresaId && r.empresaId !== filtro.empresaId) || (filtro.clienteId && r.clienteId !== filtro.clienteId) || filtro.proyectoId) continue;
      if (en(r.fecha)) o.recibido += r.valor;
      if (r.reversado && en(r.reversado.fecha)) o.recibido -= r.valor;
    }
    return { ...o, facturadoNeto: o.facturado - o.notasCredito + o.notasDebito, dso: dso(e, hoy, filtro) };
  }

  /** Días promedio de cobro (DSO) de los últimos 90 días: cartera / ventas del período × días. */
  function dso(e, hoy, filtro = {}) {
    const desde = sumarDias(hoy, -90);
    let ventas = 0,
      cartera = 0;
    for (const f of Object.values(e.facturas)) {
      if (f.anulada || !pasa(f, filtro)) continue;
      if (f.fechaEmision > desde && f.fechaEmision <= hoy) ventas += f.total;
      const t = totalesFactura(f);
      if (t.saldo > 0) cartera += t.saldo;
    }
    return ventas > 0 ? Math.round((cartera / ventas) * 90) : null;
  }

  function resumenProyectos(e, filtro = {}) {
    return Object.values(e.proyectos).filter((p) => !filtro.clienteId || p.clienteId === filtro.clienteId).map((p) => {
      const o = { facturado: 0, notas: 0, recaudado: 0, retenido: 0, favor: 0, porCobrar: 0, garantia: 0, avance: 0 };
      for (const f of Object.values(e.facturas)) {
        if (f.proyectoId !== p.id || !pasa(f, filtro)) continue;
        o.facturado += f.total;
        const t = totalesFactura(f);
        o.notas += t.notasCredito - t.notasDebito;
        o.recaudado += t.recaudado;
        o.retenido += t.retenido;
        if (!f.anulada) o.favor += t.saldoFavorAplicado;
        // El avance se mide igual que el contrato: con IVA o sin IVA
        const iva = (l) => l.reduce((s, n) => s + (n.iva || 0), 0);
        o.avance += f.total - (t.notasCredito - t.notasDebito) - (p.valorIncluyeIva ? 0 : f.iva - iva(f.notasCredito) + iva(f.notasDebito));
        if (!f.anulada && t.saldo > 0) {
          o.porCobrar += t.saldo;
          o.garantia += t.garantiaPendiente;
        }
      }
      return {
        proyectoId: p.id,
        codigo: p.codigo,
        nombre: p.nombre,
        clienteId: p.clienteId,
        valorContratado: p.valorContratado,
        valorIncluyeIva: p.valorIncluyeIva,
        facturado: o.facturado,
        notasNetas: o.notas,
        facturadoNeto: o.facturado - o.notas,
        avance: o.avance,
        pctFacturado: p.valorContratado ? o.avance / p.valorContratado : null,
        recaudado: o.recaudado,
        retenido: o.retenido,
        anticipoAmortizado: o.favor,
        anticipoDisponible: saldoFavorDisponible(e, p.clienteId, p.id, filtro.empresaId),
        porCobrar: o.porCobrar,
        garantiaRetenida: o.garantia,
        porFacturar: p.valorContratado ? p.valorContratado - o.avance : null,
      };
    });
  }

  function vencimientosProximos(e, hoy, dias, filtro = {}) {
    const lim = sumarDias(hoy, dias);
    return Object.values(e.facturas)
      .filter((f) => !f.anulada && pasa(f, filtro) && totalesFactura(f).saldoExigible > 0 && f.fechaVencimiento >= hoy && f.fechaVencimiento <= lim)
      .sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1));
  }

  /** Huecos de numeración por resolución (números del rango usado que no están registrados). */
  function controlNumeracion(e, hoy, filtro = {}) {
    const out = [];
    for (const r of Object.values(e.resoluciones)) {
      if (filtro.empresaId && r.empresaId !== filtro.empresaId) continue;
      const nums = Object.values(e.facturas)
        .filter((f) => f.resolucionId === r.id)
        .map((f) => f.numero)
        .sort((a, b) => a - b);
      const huecos = [];
      for (let i = 1; i < nums.length; i++) for (let n = nums[i - 1] + 1; n < nums[i] && huecos.length < 200; n++) huecos.push(n);
      const usados = nums.length ? nums[nums.length - 1] - r.desde + 1 : 0;
      const total = r.hasta - r.desde + 1;
      const disponibles = total - usados;
      const diasVig = diasEntre(hoy, r.vigenciaHasta);
      const alertas = [];
      if (disponibles <= Math.max(10, Math.floor(total * 0.1))) alertas.push(`Quedan ${disponibles} números en la resolución ${r.numero}.`);
      if (diasVig < 0) alertas.push(`La resolución ${r.numero} venció el ${r.vigenciaHasta}.`);
      else if (diasVig <= 30) alertas.push(`La resolución ${r.numero} vence en ${diasVig} días.`);
      out.push({ resolucionId: r.id, numero: r.numero, prefijo: r.prefijo, desde: r.desde, hasta: r.hasta, ultimo: nums[nums.length - 1] || null, registradas: nums.length, huecos, disponibles, alertas });
    }
    return out;
  }

  function retencionesPendientesCertificado(e) {
    const out = [];
    for (const r of Object.values(e.recaudos)) {
      if (r.reversado) continue;
      for (const x of r.retenciones) if (!x.certificado && !x.porNota) out.push({ ...x, recaudoId: r.id, clienteId: r.clienteId, fecha: r.fecha });
    }
    return out;
  }

  /** Alertas de pago a mipymes (Ley 2024 de 2020): plazo máximo de 60 días para grandes empresas. */
  function alertasPlazoLegal(e, hoy, plazoMax = 60) {
    return Object.values(e.facturas)
      .filter((f) => !f.anulada && e.clientes[f.clienteId].granEmpresa && totalesFactura(f).saldoExigible > 0 && diasEntre(f.fechaEmision, hoy) > plazoMax)
      .map((f) => ({ facturaId: f.id, dias: diasEntre(f.fechaEmision, hoy) }));
  }

  function estadoCuentaCliente(e, clienteId, hasta, empresaId) {
    const movs = [];
    const RET = { renta: 'Retención en la fuente', iva: 'ReteIVA', ica: 'ReteICA' };
    for (const f of Object.values(e.facturas)) {
      if (f.clienteId !== clienteId || (empresaId && f.empresaId !== empresaId)) continue;
      movs.push({ fecha: f.fechaEmision, tipo: 'Factura', doc: f.consecutivo, cargo: f.total, abono: 0, facturaId: f.id });
      for (const n of f.notasDebito) movs.push({ fecha: n.fecha, tipo: 'Nota débito', doc: n.prefijo + n.numero, cargo: n.valor, abono: 0 });
      for (const n of f.notasCredito) movs.push({ fecha: n.fecha, tipo: 'Nota crédito', doc: n.prefijo + n.numero, cargo: 0, abono: n.valor });
      const conReverso = (a, tipo) => {
        movs.push({ fecha: a.fecha, tipo, doc: f.consecutivo, cargo: 0, abono: a.valor });
        if (a.reversado) movs.push({ fecha: a.reversadoEl || a.fecha, tipo: `Reversión: ${tipo.toLowerCase()}`, doc: f.consecutivo, cargo: a.valor, abono: 0 });
      };
      for (const a of f.aplicaciones) conReverso(a, 'Pago');
      for (const x of f.retenciones) conReverso(x, RET[x.tipo]);
      for (const a of f.saldoFavorAplicado) movs.push({ fecha: a.fecha, tipo: a.motivo, doc: f.consecutivo, cargo: a.valor < 0 ? -a.valor : 0, abono: a.valor > 0 ? a.valor : 0 });
    }
    movs.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
    let saldo = 0;
    const filas = movs.filter((m) => !hasta || m.fecha <= hasta).map((m) => ({ ...m, saldo: (saldo += m.cargo - m.abono) }));
    const sf = e.saldosFavor[clienteId];
    const favor = sf ? Object.entries(sf.cajas).filter(([k]) => !empresaId || k.startsWith(empresaId + '|') || k.startsWith('|')).reduce((s, [, v]) => s + v, 0) : 0;
    return { filas, saldo, saldoFavor: favor };
  }

  /** Sugerencia de aplicación: facturas más antiguas primero. */
  function sugerirAplicacion(e, clienteId, valor, proyectoId, empresaId) {
    const facts = Object.values(e.facturas)
      .filter((f) => f.clienteId === clienteId && !f.anulada && (!proyectoId || f.proyectoId === proyectoId) && (!empresaId || f.empresaId === empresaId))
      .map((f) => ({ f, saldo: totalesFactura(f).saldo }))
      .filter((x) => x.saldo > 0)
      .sort((a, b) => (a.f.fechaVencimiento < b.f.fechaVencimiento ? -1 : a.f.fechaVencimiento > b.f.fechaVencimiento ? 1 : a.f.numero - b.f.numero));
    let resto = valor;
    const out = [];
    for (const { f, saldo } of facts) {
      if (resto <= 0) break;
      const v = Math.min(saldo, resto);
      out.push({ facturaId: f.id, valor: v });
      resto -= v;
    }
    return { aplicaciones: out, excedente: resto };
  }

  /**
   * Cruza los recaudos sin conciliar con los movimientos del banco. «seguras»: una sola pareja posible.
   * «grupos»: varios pagos que suman un movimiento, o varios movimientos que suman un pago.
   */
  function parejasBanco(e, dias = 5) {
    const recs = Object.values(e.recaudos).filter((r) => !r.reversado && !r.conciliado && r.valor > 0);
    const movs = Object.values(e.movimientosBanco).filter((m) => !m.recaudoId && m.valor > 0);
    const cerca = (m, r) => mismaCuenta(m.cuenta, r.cuenta) && Math.abs(diasEntre(m.fecha, r.fecha)) <= dias;
    const todos = recs.map((r) => {
      const c = movs.filter((m) => m.valor === r.valor && cerca(m, r));
      const ref = r.referencia ? c.filter((m) => m.referencia === r.referencia) : [];
      return { r, c: ref.length === 1 ? ref : c };
    });
    const usos = {};
    todos.forEach((x) => x.c.forEach((m) => (usos[m.id] = (usos[m.id] || 0) + 1)));
    const seguras = todos.filter((x) => x.c.length === 1 && usos[x.c[0].id] === 1);
    const solos = todos.filter((x) => !x.c.length).map((x) => x.r);
    const libres = movs.filter((m) => !usos[m.id]);
    // Combinación única de 2 a 4 partes que suma exacto (con pocas opciones, para no inventar parejas)
    const combinar = (partes, meta) => {
      const halladas = [];
      const buscar = (i, suma, lleva) => {
        if (halladas.length > 1) return;
        if (suma === meta && lleva.length > 1) return void halladas.push(lleva);
        if (suma >= meta || lleva.length === 4) return;
        for (let k = i; k < partes.length; k++) buscar(k + 1, suma + partes[k].valor, [...lleva, partes[k]]);
      };
      if (partes.length <= 14) buscar(0, 0, []);
      return halladas.length === 1 ? halladas[0] : null;
    };
    const grupos = [];
    const usado = new Set();
    for (const m of libres) {
      const g = combinar(solos.filter((r) => !usado.has(r.id) && cerca(m, r)), m.valor);
      if (g) {
        grupos.push({ movs: [m], recs: g });
        [m, ...g].forEach((x) => usado.add(x.id));
      }
    }
    for (const r of solos) {
      if (usado.has(r.id)) continue;
      const g = combinar(libres.filter((m) => !usado.has(m.id) && cerca(m, r)), r.valor);
      if (g) {
        grupos.push({ movs: g, recs: [r] });
        [r, ...g].forEach((x) => usado.add(x.id));
      }
    }
    return { recs, movs, seguras, grupos, dudosas: todos.filter((x) => x.c.length && !seguras.includes(x)), sin: todos.filter((x) => !x.c.length && !usado.has(x.r.id)) };
  }

  /** Avisos de datos o parámetros que alguien debe atender. Cada uno: { clase, texto, nivel, ids? }. */
  function alertasDatos(e, hoy) {
    const out = [];
    const anio = Number(hoy.slice(0, 4));
    if (!uvtPara(e, hoy)) out.push({ clase: 'uvt', nivel: 'malo', anio, texto: `Falta la UVT de ${anio}: las bases mínimas se calculan con la del año anterior.` });
    else if (hoy.slice(5, 7) === '12' && !uvtPara(e, `${anio + 1}-01-01`)) out.push({ clase: 'uvt', nivel: 'aviso', anio: anio + 1, texto: `Registre la UVT de ${anio + 1} cuando la DIAN expida la resolución definitiva.` });
    const sinConv = Object.values(e.facturas).filter((f) => f.sinConvertir);
    if (sinConv.length) out.push({ clase: 'moneda', nivel: 'malo', ids: sinConv.map((f) => f.id), texto: `${sinConv.length === 1 ? `La factura ${sinConv[0].consecutivo} está` : `${sinConv.length} facturas están`} en otra moneda y se sumó como si fueran pesos (versión anterior). Un aprobador debe anular su registro para volverla a registrar con la TRM.` });
    if (e.cuarentena.length) out.push({ clase: 'cuarentena', nivel: 'malo', texto: `${e.cuarentena.length === 1 ? 'Un registro de la bitácora no cumple' : `${e.cuarentena.length} registros de la bitácora no cumplen`} las reglas y no se ${e.cuarentena.length === 1 ? 'tuvo' : 'tuvieron'} en cuenta. Revíselos en la Bitácora.` });
    const riesgo = Object.values(e.usuarios).filter((u) => u.activo && rolesIncompatibles(u.roles).length);
    if (riesgo.length) out.push({ clase: 'roles', nivel: 'aviso', texto: `${riesgo.map((u) => u.nombre).join(', ')} ${riesgo.length === 1 ? 'tiene' : 'tienen'} roles que se controlan entre sí (${rolesIncompatibles(riesgo[0].roles)[0]}).` });
    return out;
  }

  /* ═══════════════  Exportación CSV (Excel en español)  ═══════════════ */
  function csv(filas, columnas) {
    const esc = (v) => {
      let s = v === null || v === undefined ? '' : String(v);
      // Excel ejecuta como fórmula lo que empieza por = + - @: un nombre de cliente no debe poder hacerlo
      if (/^[=+\-@\t\r]/.test(s) && !/^-?[\d.,]+$/.test(s)) s = "'" + s;
      return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const lineas = [columnas.map((c) => esc(c.titulo)).join(';')];
    for (const f of filas) lineas.push(columnas.map((c) => esc(typeof c.valor === 'function' ? c.valor(f) : f[c.valor])).join(';'));
    return '﻿' + lineas.join('\r\n');
  }
  /** Centavos a número para Excel en configuración regional colombiana (coma decimal, sin miles). */
  const numExcel = (c) => (c / 100).toFixed(2).replace('.', ',');

  return {
    VERSION_ESQUEMA,
    ErrorNegocio,
    ROLES,
    PERMISOS,
    ROLES_INCOMPATIBLES,
    rolesIncompatibles,
    PARAMETROS_INICIALES,
    TRAMOS,
    NOMBRE_ESTADO,
    // dinero
    aplicarTarifa,
    redondearAPeso,
    aCentavos,
    aCentavosXml,
    aPpm,
    formatoPesos,
    formatoTarifa,
    numExcel,
    // identificación y fechas
    digitoVerificacion,
    limpiarNit,
    esFecha,
    diasEntre,
    sumarDias,
    hoyColombia,
    esHabil,
    sumarHabiles,
    normalizar,
    mismoMunicipio,
    mismaCuenta,
    // cálculo
    calcularFactura,
    sugerirRetenciones,
    uvtPara,
    uvtVigente,
    conceptoVigente,
    conceptosVigentes,
    reteIvaVigente,
    tarifaIca,
    esRegimenSimple,
    totalesConAjustes,
    convertirMoneda,
    convertirDocumento,
    documentoDesdeXml,
    // eventos
    crearEstado,
    aplicar,
    probar,
    reconstruir,
    aplicarTolerante,
    reconstruirTolerante,
    apartar,
    clonarEstado,
    canonico,
    hashEvento,
    sellarEvento,
    verificarCadena,
    nuevoId,
    puede,
    // claves
    derivarClave,
    verificarClave,
    validarClaveNueva,
    generarCodigoRecuperacion,
    normalizarCodigo,
    // consultas
    totalesFactura,
    totalesAlCorte,
    partesExigibles,
    vencidoDe,
    facturaDe,
    saldoFavorDisponible,
    parejasBanco,
    alertasDatos,
    estadoFactura,
    carteraPorEdades,
    resumenGeneral,
    resumenProyectos,
    vencimientosProximos,
    controlNumeracion,
    retencionesPendientesCertificado,
    alertasPlazoLegal,
    estadoCuentaCliente,
    sugerirAplicacion,
    csv,
  };
});
