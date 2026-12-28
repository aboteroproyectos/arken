/* ARKEN PAY · ARKO, el asistente
 *
 * Entiende lo que el usuario pide con sus palabras, pregunta lo que falta, muestra un resumen y solo
 * registra cuando el usuario confirma. También consulta, arma informes, redacta cobros, explica y abre
 * pantallas. Funciona completo en el equipo: reglas y vocabulario propios, sin internet y sin IA.
 *
 * Reglas que no se negocian:
 *  1. Nada se registra sin un resumen y un «confirmar» del usuario.
 *  2. ARKO actúa con el usuario que ingresó: mismos permisos, mismo doble control, mismas validaciones
 *     (los eventos pasan por el núcleo, igual que los de los formularios) y quedan «vía ARKO».
 *  3. No crea ni cambia usuarios, contraseñas ni códigos de recuperación, y no borra nada.
 *  4. Lo que supone (un IVA, una fecha, unas retenciones) se ve en el resumen antes de guardar.
 *
 * No toca la pantalla: responde con bloques ({t:'texto'|'tabla'|'kv'|'ops'|'copiar'}) que pinta el panel.
 */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./arken-pay-nucleo.js'), require('./arko-lenguaje.js'), require('./arko-saber.js'));
  else raiz.Arko = fabrica(raiz.ArkenPayNucleo, raiz.ArkoLenguaje, raiz.ArkoSaber);
})(typeof self !== 'undefined' ? self : this, function (N, L, SABER) {
  'use strict';
  const $p = (c) => N.formatoPesos(c || 0);
  const { norma, bonita } = L;
  const RET = { renta: 'Retención en la fuente', iva: 'ReteIVA', ica: 'ReteICA' };
  const suma = (l, f) => l.reduce((s, x) => s + f(x), 0);
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const mayus = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  /* ═══════════ Vocabulario para corregir errores de digitación ═══════════ */
  const VOCAB = [
    ...new Set(
      `factura facturas facturado facturada facturadas facturados facturar facturamos facturacion facture factureme registra registrar registre registrame registro registra registrado registrada
      pago pagos pagar pagado pagada pagadas pagados pagaron abono abonos abonar abonaron recaudo recaudos recaudado recaudamos recaudar cobro cobros cobrar cobrado cobrada cobradas cobramos cobranza
      cliente clientes proyecto proyectos cartera vencida vencidas vencido vencidos vencen vence vencio vencimiento vencimientos retencion retenciones certificado certificados conciliar concilia conciliacion conciliados
      nota notas credito debito anular anula anulada anuladas anulacion reversar reversa reverso reversion reclasificar reclasifica saldo saldos favor anticipo anticipos amortizar amortiza aplicar aplica
      transferencia consignacion consigno consignaron cheque efectivo cuanto cuanta cuantos cuantas cuenta cuentas cual cuales quien quienes como cuando donde debe deben deuda deudas deudores
      resolucion resoluciones numeracion periodo periodos cierra cerrar cierre reabre reabrir empresa empresas usuario usuarios contrasena bitacora reporte reportes informe informes exporta exportar descarga descargar excel
      crear crea nuevo nueva agrega agregar ingresa ingresar abrir abre muestra muestrame mostrar lista listado listar compara comparar comparado resumen pendiente pendientes ayuda ayudame garantia
      acuse aceptacion aceptada acepto reclamo reclamos expresa tacita recibido recibo recibimos cambia cambiar modifica modificar actualiza actualizar plazo correo telefono direccion contrato contratado
      suspendido terminado liquidado activo confirmar confirma cancelar cancela cancelo valor fecha referencia retefuente reteiva reteica digito verificacion calcula calcular calculame simula
      mayor mayores menor menores ultimo ultima ultimos ultimas proximo proximos proxima proximas semana trimestre semestre pasado pasada configuracion tablero redacta redactar mensaje carta recordatorio
      obra obras hoja carga cargar cobra cobre cobrarle vender venta ventas entrar entrada entro entraron servicio servicios anteriores anterior siguiente primero primera segundo segunda tercero tercera cuarto
      enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre lunes martes miercoles jueves viernes sabado domingo manana mismo misma quiero necesito puedes puede tiene tienen total totales
      millones millon pesos dinero banco bancos bancolombia davivienda extracto extractos movimiento movimientos datos municipio fuente dian radian cufe cude concepto conceptos registrar hacer hicimos hizo estado estados
      emitida emitidas emitimos emitio emitir incluido excluido exento menos sobre desde hasta entre durante porque para significa sirve funciona funcionan grande grandes empezar nuevos nuevas buenos buenas tardes noches gracias
      empresa registro registros digitada digitado equivocada equivocado error gerente gerencia ejecutivo mejor mejores mensual liberar libera promedios porcentaje generado generamos rapido tarde pagador pagadores entrar entrara compara comparativo simple regimen trm dolares
      medio medios precio codigo codigos nombre numero numeros faltan falta faltante faltantes promedio dias tarda tardan demora vieja viejas antigua antiguas nunca siempre todos todas ninguna ninguno solo solamente ahora mejor`
        .split(/\s+/)
        .filter(Boolean),
    ),
  ];
  const EN_VOCAB = new Set(VOCAB);
  // Palabras corrientes que no cambian lo que se pide. Lo que no está aquí ni en el vocabulario ni en los
  // nombres registrados es algo que ARKO no conoce: entonces pregunta, en vez de contestar otra cosa.
  const CONOCIDAS = new Set(
    `a al algo algun alguna algunas alguno algunos alla ahi ahora ano anos antes aparte aqui arko asi aun aunque ayer antier anteayer bien bueno cada casi caso casos como completo completa con contra corrido corte cosa cosas creo cual cualquier dame dar das dan de debia debo decir deje del demas dentro despues detalle detalles dia dias dice dicen digame digo dime dio donde dos el ella ellas ellos en entonces entregar era eran eres es esa esas ese eso esos esta estaba estaban estabamos estamos estan estar estas este esto estos favor falta fecha fin final fue fueron fuera grandes gran ha haber habia hace hacen haga hago han has hasta hay haya he hecho hoy igual importe incluye informacion ir junto la las le les lo los llego llegaron luego mas mayoria me mejorar menos mes meses mi mia mio mira mire mis momento mucha muchas mucho muchos muy nada ni no nos nosotros nuestra nuestras nuestro nuestros o oiga ojala otra otras otro otros oye para parte pasa pasada pero persona personas poca pocas poco pocos podria por pues puedo que queda quedan quedo quede quiera quisiera quiero saben saber sabe se sea sean segun ser seria si sido siguen sin sino sobre somos son soy su sus tal tambien tampoco tan tanta tantas tanto te tener tenia tengo tenga toca toda todavia todo tu tus ultimamente un una unas uno unos usted ustedes va vale valen valor valores vamos van varias varios veces ver vez vieron vista voy y ya yo
    corriente actual actuales adeuda adeudan atraso atrasos atrasada atrasadas atrasado atrasados mora moroso morosos moras abierta abiertas cerrada cerradas cerrado cerrados hacen habiles practicado practicadas practicaron retenido retenidos retenidas retuvo retuvieron retienen retiene descontaron descontado disponible disponibles facturaron facture vendimos vendido compran compra compraron comprado mayoritario principales principal peores peor situacion rango ranking orden ordenadas ordenados alto altas altos altas bajo bajas grande monto montos suma suman sumar general global detallado detallada completos completas cifras cifra numero resultado resultados balance panorama novedades alertas consolidado gestion historial historico quedaron quedado pagando pagaran pagara deuden mirar revisar revisa revise consultar consulta conocer cobradas cobrarlas cobrarles incluido incluida incluyendo ejemplo favor porfa porfavor gracias rapido urgente reciente recientes recientemente vigente vigentes activos activas inactivos inactivas garantias retegarantia mensuales anual anuales semanal semanales diario trimestral semestral bimestre primer tercer`.split(/\s+/),
  );
  const cacheCorr = new Map();
  function corregirPalabra(w) {
    if (w.length < 5 || /[^a-zñ]/.test(w) || EN_VOCAB.has(w)) return w;
    if (cacheCorr.has(w)) return cacheCorr.get(w);
    const tope = w.length >= 8 ? 2 : 1;
    let mejor = w;
    let dist = tope + 1;
    for (const v of VOCAB) {
      if (Math.abs(v.length - w.length) > tope || v.length < 5) continue;
      const d = L.distancia(w, v);
      if (d < dist) [mejor, dist] = [v, d];
    }
    if (cacheCorr.size > 2000) cacheCorr.clear();
    cacheCorr.set(w, mejor);
    return mejor;
  }
  // Palabras de la orden que no deben confundirse con el nombre de un cliente o un proyecto
  const DE_ORDEN = new Set(VOCAB);
  const SIN_NOMBRE = new Set(VOCAB.filter((w) => !/^(municipio|banco|empresa|servicios|obras)$/.test(w)));

  const BANCOS = 'bancolombia|davivienda|bbva|banco de bogota|banco de occidente|banco popular|banco av villas|av villas|banco caja social|caja social|scotiabank colpatria|scotiabank|colpatria|itau|banco agrario|bancoomeva|gnb sudameris|banco falabella|banco pichincha|bancamia|nequi|daviplata|banco santander|lulo bank|nubank|nu bank|banco finandina|citibank';
  const MEDIOS = [[/\btransf\w*|\bgiro\b|\bgiraron\b|\bgiro\b/, 'Transferencia'], [/\bconsign\w*/, 'Consignación'], [/\bcheque\b/, 'Cheque'], [/\bpse\b/, 'PSE'], [/\befectivo\b/, 'Efectivo']];
  const CONCEPTOS_NOTA = {
    credito: [['1', 'Devolución parcial'], ['2', 'Anulación de la factura'], ['3', 'Rebaja o descuento'], ['4', 'Ajuste de precio'], ['5', 'Descuento por pronto pago'], ['6', 'Descuento por volumen']],
    debito: [['1', 'Intereses'], ['2', 'Gastos por cobrar'], ['3', 'Cambio del valor'], ['4', 'Otros']],
  };
  const EVENTOS_RADIAN = [['030', 'Acuse de recibo'], ['032', 'Recibo del bien o servicio'], ['033', 'Aceptación expresa'], ['034', 'Aceptación tácita'], ['031', 'Reclamo']];
  const VISTAS = [
    ['tablero', 'Tablero', /\b(tablero|inicio|principal|dashboard)\b/],
    ['facturas', 'Facturas', /\bfacturas?\b/],
    ['recaudos', 'Recaudos', /\b(recaudos?|pagos?|cobros?)\b/],
    ['cartera', 'Cartera', /\bcartera\b/],
    ['proyectos', 'Proyectos', /\bproyectos?\b/],
    ['clientes', 'Clientes', /\bclientes?\b/],
    ['retenciones', 'Retenciones', /\b(retenciones|certificados)\b/],
    ['conciliacion', 'Conciliación', /\b(conciliacion|banco|extractos?)\b/],
    ['reportes', 'Reportes', /\b(reportes?|informes?|numeracion)\b/],
    ['bitacora', 'Bitácora', /\b(bitacora|auditoria|historial)\b/],
    ['configuracion', 'Configuración', /\b(configuracion|ajustes|parametros|usuarios?|resolucion(es)?|empresas?|uvt|conexion)\b/],
  ];

  /* ═══════════ Bloques de respuesta ═══════════ */
  const txt = (texto, nivel) => ({ t: 'texto', texto: texto.replace(/\.\.(?=\s|$)/g, '.'), nivel: nivel || '' });
  // «Este mes se facturaron…», pero «En noviembre de 2026 se facturaron…»
  const enPeriodo = (r) => (/^(este|esta|hoy|ayer|antier|anteayer|del|el|la|los|las|desde|entre)\b/.test(r.nombre) ? mayus(r.nombre) : 'En ' + r.nombre);
  const ops = (lista, clase) => ({ t: 'ops', ops: lista, clase: clase || '' });
  const kv = (titulo, filas) => ({ t: 'kv', titulo, filas });

  function crear(dep) {
    const E = () => dep.estado();
    const yo = () => dep.usuario();
    const hoy = () => dep.hoy();
    const app = dep.app || {};
    const memoria = dep.memoria || { get: (k, d) => d, set() {} };

    let ctx = null; // solicitud en curso: {a, d, pide, texto}
    let cola = []; // documentos adjuntos por procesar
    let luego = null; // «…y otro del Roble por 2 millones»
    let ultimaConsulta = null; // {k, q} para «¿y el mes pasado?»
    let ultimaTabla = null; // para «en Excel»
    let rec = {}; // de qué se habló: {facturaId, clienteId, proyectoId}

    const cli = (id) => E().clientes[id];
    const pro = (id) => E().proyectos[id];
    const fac = (id) => E().facturas[id];
    const facX = (id) => N.facturaDe(E(), id) || { consecutivo: '—' };
    const nCli = (id) => (cli(id) ? cli(id).razonSocial : '—');
    const nPro = (id) => (pro(id) ? `${pro(id).codigo} · ${pro(id).nombre}` : '—');
    const tot = (f) => N.totalesFactura(f);
    const est = (f) => N.estadoFactura(f, hoy());
    const vencidoDe = (f) => N.vencidoDe(f, hoy());
    const facturas = () => Object.values(E().facturas);
    const puede = (tipo) => N.puede(yo(), tipo);
    const empresasActivas = () => Object.values(E().empresas).filter((x) => x.activa !== false);
    const varias = () => empresasActivas().length > 1;
    const nEmp = (id) => (E().empresas[id] ? E().empresas[id].razonSocial : '—');
    /** La empresa elegida arriba en la pantalla: las consultas se limitan a ella, igual que las pantallas. */
    const empVista = () => { const x = dep.empresa ? dep.empresa() : ''; return x && E().empresas[x] ? x : undefined; };
    const fE = (q) => ({ clienteId: q.cliente, proyectoId: q.proyecto, empresaId: q.empresa || empVista() });
    const rol = (...r) => yo().roles.some((x) => r.includes(x));
    const alias = () => memoria.get('alias', {}) || {};

    /* ═══════════ Analizar una frase ═══════════ */
    function analizar(raw, sinContexto) {
      const crudo = String(raw || '').slice(0, 4000);
      const t = L.numerosATexto(crudo);
      const p = { raw: crudo, t, sinContexto: !!sinContexto };
      let m;
      let libre = ' ' + t + ' '; // lo que va quedando sin interpretar: de ahí sale el valor en pesos
      const quitar = (s) => {
        if (s) libre = libre.replace(s, ' ~ ');
      };

      // CUFE o CUDE: 96 hexadecimales
      if ((m = /\b[0-9a-f]{96}\b/.exec(t.replace(/(?<=[0-9a-f]{20,})\s+(?=[0-9a-f]{20,})/g, '')))) p.cufe = m[0];
      libre = libre.replace(/\b[0-9a-f]{20,}\b/g, ' ~ ');
      const base = libre;

      if ((m = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(crudo))) p.correo = m[0].replace(/\.$/, '');
      if (p.correo) quitar(p.correo.toLowerCase());
      // NIT o cédula
      if ((m = /\b(?:nit|n\.i\.t\.?|rut)\s*(?:no\.?|numero|n°|#|es|:)?\s*(\d[\d.]{4,14}\d)(?:\s*-\s*(\d))?(?!\d)/.exec(t)) || (m = /\b(\d{3}\.?\d{3}\.?\d{3})\s*-\s*(\d)\b/.exec(t))) {
        p.doc = { tipo: 'NIT', numero: N.limpiarNit(m[1]), dv: m[2] === undefined ? null : Number(m[2]) };
        quitar(m[0]);
      } else if ((m = /\b(?:cc|cedula(?: de ciudadania)?|c\.c\.?)\s*(?:no\.?|numero|#|es|:)?\s*(\d[\d.]{4,13}\d)/.exec(t))) {
        p.doc = { tipo: 'CC', numero: N.limpiarNit(m[1]), dv: null };
        quitar(m[0]);
      }
      if ((m = /\b(?:tel(?:efono)?|cel(?:ular)?|movil)\.?(?:\s+(?:de|del)\s+.{2,60}?)?\s*(?:es|:|a|por)?\s*(\+?\d[\d -]{5,14}\d)/.exec(t))) {
        p.telefono = m[1].trim();
        quitar(m[0]);
      }
      // Referencia del banco: se lee del texto original para no perder ceros ni mayúsculas
      if ((m = /\b(?:ref(?:erencia)?|comprobante|soporte)\.?\s*(?:bancaria\s*)?(?:es|no\.?|numero|n[uú]mero|#|:)?\s*([A-Za-z]{0,6}-?\d[\w-]*)/i.exec(crudo))) {
        p.referencia = m[1];
        quitar(new RegExp(`\\b(ref(erencia)?|comprobante|soporte)\\.?\\s*(bancaria\\s*)?(es|no\\.?|numero|#|:)?\\s*${m[1].toLowerCase()}`));
      }
      // Fechas y plazos
      // Lo que vence mira hacia adelante: «qué vence en enero» en diciembre es el enero que viene
      const adelante = /\b(vence|vencen|venceran|vencera|vencimientos?|por vencer|vencerse|van? a entrar|van? a pagar|proyecci\w*|pronostico|entrara|entraran|esperamos)\b/.test(t) || (!!ultimaConsulta && ultimaConsulta.k === 'vencen' && !sinContexto && t.split(' ').length <= 5);
      p.periodo = L.periodo(t, hoy(), adelante);
      p.fechaMala = L.fechaInvalida(libre, hoy());
      if ((m = /\b(?:plazo|a|credito a|credito de|pago a|vence a|vence en)\s*(?:de pago\s*)?(?:de|es|a|:)?\s*(\d{1,3}) dias?\b/.exec(t))) {
        p.plazo = Number(m[1]);
        quitar(m[0]);
      } else if (/\b(de contado|contado|pago inmediato)\b/.test(t)) p.plazo = 0;
      let paraFecha = t;
      if ((m = /\b(?:venc\w*|vto)\b\s*(?:es|sera|:|el|para el)?\s*(.+)$/.exec(t))) {
        const v = L.fecha(m[1].slice(0, 30), hoy(), true) || L.fecha('el ' + m[1].slice(0, 30), hoy(), true);
        if (v && !/^\s*(este|esta|la|en)\b/.test(m[1])) {
          p.vence = v.iso;
          paraFecha = t.slice(0, m.index);
        }
      }
      if (!p.periodo && (m = new RegExp(`\\b(?:cierr\\w*|cerrar|reabr\\w*|abrir)\\b.*?\\b${L.RE_MES}`).exec(t))) p.periodo = L.periodo('de ' + t.slice(m.index + m[0].length - m[1].length), hoy());
      const fe = L.fecha(paraFecha, hoy());
      if (fe) {
        p.fecha = fe.iso;
        quitar(fe.txt);
      }
      if (p.vence) quitar(L.fecha(t.slice(paraFecha.length), hoy(), true)?.txt);
      if (p.periodo) quitar(p.periodo.txt);
      libre = libre.replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ~ ');

      // Cuenta bancaria
      const usadas = cuentasUsadas();
      const ct = usadas.find((c) => (' ' + L.palabras(t).join(' ') + ' ').includes(' ' + L.palabras(c).join(' ') + ' '));
      if (ct) p.cuenta = ct;
      else if ((m = new RegExp(`\\b(${BANCOS})\\b(?:\\s+(?:cuenta\\s+)?(?:de\\s+)?(?:ahorros|corriente)?\\s*(?:no\\.?\\s*|terminada en\\s*|numero\\s*)?([\\d][\\d-]{2,17})(?!\\s*(?:mil|millon|de pesos|pesos)|[.,]?\\d))?`).exec(norma(crudo)))) {
        const parecidas = usadas.filter((c) => norma(c).includes(m[1]));
        p.cuenta = !m[2] && parecidas.length === 1 ? parecidas[0] : tituloBanco(m[1]) + (m[2] ? ' ' + m[2] : '');
        p.bancoEn = new RegExp(`\\b(?:a|al|en|por|cuenta|banco|desde)\\s+(?:la\\s+)?(?:cuenta\\s+(?:de\\s+)?)?${m[1]}`).test(norma(crudo));
        if (m[2]) libre = libre.replace(new RegExp(`\\b${m[2]}\\b`), ' ~ ');
      }
      if (ct) for (const w of L.palabras(ct)) if (/\d{3}/.test(w)) quitar(w);
      p.medio = (MEDIOS.find(([re]) => re.test(t)) || [])[1];

      // Tarifas y retenciones dichas
      p.ret = {};
      for (const [k, re] of [
        ['iva', 'rete ?iva|retencion (?:de|del|por) iva'],
        ['ica', 'rete ?ica|retencion (?:de|del|por) ica'],
        ['renta', 'rete ?fuente|retencion en la fuente|rte ?fte|retencion (?:de|por) renta'],
      ]) {
        m = new RegExp(`\\b(?:${re})\\s*(?:de|por|es|fue|:)?\\s*\\$?(\\d[\\d.]*)(?!\\s*%)(?![\\d.]*\\s*por mil)`).exec(libre);
        if (m && L.cifra(m[1]) >= 100) {
          p.ret[k] = L.aCent(L.cifra(m[1]));
          quitar(m[0]);
        }
      }
      if (/\bsin (?:ninguna )?retencion(es)?\b|\bno (?:me |nos |hubo |hicieron |le )?(?:retuvo|retuvieron|retencion(es)?|descontaron|aplicaron retencion\w*)\b/.test(t)) p.sinRet = true;
      if (/\bcon (?:las |sus )?retencion(es)?(?: esperadas| de ley)?\b/.test(t) && !Object.keys(p.ret).length) p.conRet = true;
      if (/\biva incluido|incluido el iva|incluye (?:el )?iva|con (?:el )?iva\b/.test(t)) p.iva = { modo: 'incluido', ppm: 190000 };
      else if (/\b(sin iva|excluid[oa]s?(?: de iva)?|no lleva iva)\b/.test(t)) p.iva = { modo: 'excluido', ppm: 0 };
      else if (/\bexent[oa]s?\b/.test(t)) p.iva = { modo: 'exento', ppm: 0 };
      else if (/\b(mas|\+) (?:el )?iva\b|\biva (?:del? )?\d{1,2} ?%|\biva aparte|antes de iva\b/.test(t)) p.iva = { modo: 'mas', ppm: 190000 };
      if (p.iva && p.iva.ppm && /\b(?:iva (?:del? )?5 ?%|5 ?% de iva|iva incluido del 5)/.test(t)) p.iva.ppm = 50000;
      if ((m = /\b(?:garantia|retencion de garantia|retegarantia)\s*(?:de|del|:)?\s*(\d+(?:[.,]\d+)?) ?%/.exec(t)) || (m = /(\d+(?:[.,]\d+)?) ?% de (?:retencion de )?garantia/.exec(t))) p.garantiaPpm = N.aPpm(m[1]);
      if ((m = /(\d+(?:[.,]\d+)?)\s*(?:por mil|‰|x mil)/.exec(norma(crudo)))) p.porMil = N.aPpm(m[1], 'pormil');
      if ((m = /(\d+(?:[.,]\d+)?) ?%/.exec(t))) p.porciento = N.aPpm(m[1].replace('.', ','));
      libre = libre.replace(/\d+(?:[.,]\d+)? ?(?:%|por mil|‰)/g, ' ~ ');

      // Proyectos y clientes
      const e = E();
      if (varias()) {
        const x = L.claro(L.entidades(base, empresasActivas(), (y) => y.razonSocial, (y) => [y.nit], DE_ORDEN).filter((y) => y.s >= 0.5));
        if (x) p.empresaId = x.id;
        else {
          // «a nombre de Beta»: basta la palabra que solo tiene esa empresa
          const dichas = new Set(L.palabras(t));
          const ajenas = new Set(Object.values(e.clientes).flatMap((c) => L.palabras(c.razonSocial)));
          const suyas = empresasActivas().filter((y) => L.palabras(y.razonSocial).some((w) => w.length >= 4 && dichas.has(w) && !EN_VOCAB.has(w) && !CONOCIDAS.has(w) && !ajenas.has(w) && !empresasActivas().some((z) => z.id !== y.id && L.palabras(z.razonSocial).includes(w))));
          if (suyas.length === 1) p.empresaId = suyas[0].id;
        }
      }
      const quitarAlias = ' ' + L.palabras(t).join(' ') + ' ';
      for (const [k, v] of Object.entries(alias())) {
        if (!quitarAlias.includes(` ${k} `)) continue;
        if (v.tipo === 'cliente' && cli(v.id)) p.clienteId = v.id;
        if (v.tipo === 'proyecto' && pro(v.id)) p.proyectoId = v.id;
      }
      p.clientes = L.entidades(base, Object.values(e.clientes), (c) => c.razonSocial, (c) => [c.documento.length >= 6 && c.documento], DE_ORDEN);
      p.proyectos = L.entidades(base, Object.values(e.proyectos), (x) => x.nombre, (x) => [x.codigo, x.contrato && x.contrato.length >= 4 && x.contrato], DE_ORDEN);
      // «el municipio», «al banco»: palabras de uso común que también son nombre de cliente
      if (!p.clientes.length && /\b(el|la|al|del|los|las|a|de) (municipio|banco|empresa|servicios|obras)\b/.test(t)) p.clientes = L.entidades(base, Object.values(e.clientes), (c) => c.razonSocial, null, SIN_NOMBRE).filter((c) => c.s >= 0.4);
      if (p.doc && p.doc.tipo === 'NIT') {
        const c = Object.values(e.clientes).find((x) => x.documento === p.doc.numero);
        if (c) p.clienteId = c.id;
      }
      // Un banco nombrado como cuenta («a Bancolombia») no es el cliente
      if (p.cuenta && p.bancoEn) p.clientes = p.clientes.filter((c) => !norma(p.cuenta).includes(L.palabras(c.x.razonSocial)[0]));
      if (!p.clienteId) {
        const c = L.claro(p.clientes);
        if (c) p.clienteId = c.id;
        else p.dudaCliente = p.clientes.filter((x) => p.clientes[0].s - x.s < 0.12).slice(0, 6).map((x) => x.x.id);
      }
      if (!p.proyectoId) {
        let lista = p.proyectos;
        if (p.clienteId && lista.length > 1 && !lista[0].clave) {
          const del = lista.filter((x) => x.x.clienteId === p.clienteId);
          if (del.length) lista = del;
        }
        const x = L.claro(lista);
        if (x && (lista[0].clave || lista[0].s >= 0.5)) p.proyectoId = x.id;
        else if (lista.length > 1 && lista[0].s >= 0.5) p.dudaProyecto = lista.filter((y) => lista[0].s - y.s < 0.12).slice(0, 6).map((y) => y.x.id);
      }
      for (const x of Object.values(e.proyectos)) if (/\d/.test(x.codigo)) libre = libre.replace(norma(x.codigo), ' ~ ');

      // Facturas: por prefijo conocido («FE-12», «fe 12») o tras la palabra factura («factura 12, 13 y 14»)
      const nums = [];
      const prefijos = [...new Set([...Object.values(e.resoluciones).map((r) => r.prefijo), ...facturas().map((f) => f.prefijo)])].filter(Boolean).map(norma);
      if (prefijos.length)
        for (const x of t.matchAll(new RegExp(`(?<![a-z0-9])(${prefijos.map((s) => s.replace(/\W/g, '')).join('|')})[\\s-]?0*(\\d{1,9})(?![\\d.,]*\\d| ?%)((?:\\s*(?:,|y|e)\\s*\\d{1,9}(?![\\d.,/]*\\d|\\s*(?:mil|millon|pesos|dias|de )))*)`, 'g'))) {
          nums.push([x[1].toUpperCase(), Number(x[2])]);
          for (const y of x[3].match(/\d+/g) || []) nums.push([x[1].toUpperCase(), Number(y)]);
          quitar(x[0]);
        }
      if (!nums.length)
        for (const x of t.matchAll(/\b(?:facturas?|fact|fra|fac)\.?\s*(?:de venta\s*|electronica\s*)?(?:numeros?|nro\.?|no\.?|#|n°)?\s*(?:([a-z]{1,4})[\s-]?)?(\d{1,9})(?![\d.,]*\d| ?%| (?:mil|millon|pesos|dias))((?:\s*(?:,|y|e)\s*\d{1,9}(?![\d.,/]*\d|\s*(?:mil|millon|pesos|dias|de )))*)/g)) {
          if (x[1] && /^(de|por|a|al|la|el|con|para|del|y|no|en|es|son|mas|hace|los|las|dia)$/.test(x[1])) continue;
          const existe = facturas().some((f) => f.numero === Number(x[2]));
          if (Number(x[2]) >= 100000 && !existe && !x[1]) continue; // es un valor, no un número de factura
          nums.push([x[1] ? x[1].toUpperCase() : null, Number(x[2])]);
          for (const y of x[3].match(/\d+/g) || []) nums.push([x[1] ? x[1].toUpperCase() : null, Number(y)]);
          quitar(x[0]);
        }
      // «pagaron la 11», «la 10 y la 11»: solo si esa factura existe
      if (!nums.length)
        for (const x of t.matchAll(/(?<!\ba )\blas? (\d{1,6})((?:\s*(?:,|y)\s*\d{1,6}(?![\d.,/]*\d|\s*(?:mil|millon|pesos|dias|de )))*)(?![\d.,]*\d|\s*(?:%|mil|millon|pesos|dias|semanas|meses|cuotas?|facturas|de la))/g)) {
          const ns = [x[1], ...(x[2].match(/\d+/g) || [])].map(Number);
          if (!ns.every((n) => facturas().some((f) => f.numero === n))) continue;
          nums.push(...ns.map((n) => [null, n]));
          quitar(x[0]);
        }
      p.numeros = nums;
      p.facturas = [];
      p.sinRegistrar = [];
      p.dudaFactura = [];
      for (const [pre, n] of nums) {
        let c = facturas().filter((f) => f.numero === n && (pre === null || f.prefijo === pre));
        if (c.length > 1 && p.clienteId) c = c.filter((f) => f.clienteId === p.clienteId);
        if (c.length === 1) p.facturas.push(c[0].id);
        else if (c.length > 1) p.dudaFactura.push(...c.map((f) => f.id));
        else p.sinRegistrar.push((pre || '') + n);
      }
      p.facturas = [...new Set(p.facturas)];

      // «esa factura», «ese cliente», «regístrale»
      if (!sinContexto) {
        if (!p.facturas.length && !nums.length && rec.facturaId && fac(rec.facturaId) && /\b(esa|esta|dicha|la misma|aquella) factura\b|\b(anulala|reversala|abrela|muestramela|pagaron esa|la pagaron|ya la pag\w+|le registro|registrale)\b/.test(t)) p.facturas = [rec.facturaId];
        if (!p.clienteId && !p.dudaCliente.length && rec.clienteId && /\b(ese|este|dicho|el mismo|mismo) cliente\b|\b(le|les) (cobr|escrib|debe|pag)|\b(registrale|cobrale|redactale|creale|escribele|cambiale|nos debe|me debe)\b/.test(t)) p.clienteId = rec.clienteId;
        if (!p.proyectoId && rec.proyectoId && /\b(ese|este|dicho|el mismo|mismo) (proyecto|obra)\b/.test(t)) p.proyectoId = rec.proyectoId;
      }

      // Valor en pesos: lo que queda después de quitar todo lo demás
      const montos = [];
      for (const x of libre.matchAll(/(\$)?(\d[\d.]*)(?![\d%])(?=(\s*pesos)?)/g)) {
        const v = L.cifra(x[2]);
        if (v === null) continue;
        if (!x[1] && !x[3] && v < 1000) continue;
        const antes = libre.slice(Math.max(0, x.index - 28), x.index);
        montos.push({ v: L.aCent(v), antes, peso: (x[1] || x[3] ? 2 : 0) + (/\b(por|de|valor|total|pago|abono|son|fueron|a)\s*(de|por|:|es)?\s*\$?$/.test(antes) ? 1 : 0) });
      }
      p.montos = montos;
      if (montos.length) {
        const o = [...montos].sort((a, b) => b.peso - a.peso);
        p.monto = o[0].v;
        // Dos valores igual de probables: no se escoge uno, se pregunta
        const iguales = [...new Set(o.filter((x) => x.peso === o[0].peso).map((x) => x.v))];
        if (iguales.length > 1) p.dudaMonto = iguales.slice(0, 4);
      }
      p.libre = libre;
      p.meses = [...t.matchAll(new RegExp(`\\b${L.RE_MES}(?:\\s+(?:de |del )?(\\d{4}))?\\b`, 'g'))].map((x) => x[0]);
      if ((m = /\b(\d{1,3}) (?:facturas|clientes|proyectos|mayores|mas|ultim\w+|primer\w+|peores)/.exec(t)) || (m = /\b(?:top|los|las|ultimos|ultimas|primeros|primeras) (\d{1,3})\b(?! (?:dias|semanas|meses))/.exec(t))) p.n = Number(m[1]);

      // Texto corregido para reconocer la intención
      p.c = t.split(' ').map((w) => (w.length >= 5 ? w.replace(/[a-zñ]+/g, corregirPalabra) : { pgo: 'pago', paog: 'pago', ntoa: 'nota' }[w] || w)).join(' ');
      p.pregunta = /[¿?]/.test(crudo) || /^(?:y |hola |arko |oye |por favor |dime |ve |quiero saber )*(cuant[oa]s?|cual(es)?|que|quien(es)?|como|cuando|donde|hay(?! que)|tengo|tenemos|debe|deben)\b/.test(p.c);
      return p;
    }
    const tituloBanco = (b) => b.replace(/\b\w/g, (x) => x.toUpperCase()).replace(/ De /g, ' de ').replace('Bbva', 'BBVA').replace('Av Villas', 'AV Villas').replace('Gnb', 'GNB').replace('Itau', 'Itaú');
    const cuentasUsadas = () => {
      const c = {};
      for (const r of Object.values(E().recaudos)) c[r.cuenta] = (c[r.cuenta] || 0) + 1;
      for (const m of Object.values(E().movimientosBanco)) c[m.cuenta] = c[m.cuenta] || 0;
      return Object.keys(c).sort((a, b) => c[b] - c[a]);
    };

    /** Texto que sigue a una palabra en el original, hasta el siguiente dato. */
    const CORTE = '(?=\\s*(?:[,;.]\\s|[,;]|$|\\s(?:con|nit|cc|c[eé]dula|plazo|correo|tel[eé]fono|celular|direcci[oó]n|municipio|ciudad|c[oó]digo|valor|por valor|contrato|garant[ií]a|cliente|del cliente|para el cliente|para|que|y (?:nit|plazo|correo|retiene)|a \\d|de \\d|por \\$?\\d|\\$|retiene|empieza|motivo)\\b))';
    const tras = (raw, re) => {
      const m = new RegExp(`(?:${re})\\s*(?:es|se llama|llamad[oa]|:)?\\s*["«“]([^"»”]+)["»”]`, 'i').exec(raw) || new RegExp(`(?:${re})\\s*(?:es\\s|se llama\\s|llamad[oa]\\s|:)?\\s*(.+?)${CORTE}`, 'i').exec(raw);
      return m ? m[1].trim().replace(/[.,;]+$/, '').replace(/(\.[A-Za-z])$/, '$1.') : undefined;
    };
    const motivoDe = (raw) => {
      const m = /(?:motivo|porque|raz[oó]n|debido a(?: que)?|ya que)\s*(?:es|fue|:)?\s*(.{3,300})$/i.exec(raw);
      return m ? m[1].trim() : undefined;
    };

    /* ═══════════ Lectores de cada dato ═══════════ */
    const DUDA = (lista) => ({ duda: lista });
    const leerCliente = (s) => {
      const p = analizar(s, true);
      if (p.clienteId) return p.clienteId;
      if (p.dudaCliente.length > 1) return DUDA(p.dudaCliente.map(opCliente));
      // Aquí ya se preguntó por el cliente: cualquier palabra puede ser parte de su nombre
      const l = L.entidades(s, Object.values(E().clientes), (c) => c.razonSocial);
      if (L.claro(l)) return L.claro(l).id;
      return l.length ? DUDA(l.slice(0, 6).map((x) => opCliente(x.x.id))) : undefined;
    };
    const opCliente = (id) => ({ n: nCli(id), det: `${cli(id).tipoDocumento} ${cli(id).documento}`, valor: id });
    const opProyecto = (id) => ({ n: nPro(id), det: nCli(pro(id).clienteId), valor: id });
    const opFactura = (id) => {
      const f = fac(id);
      return { n: f.consecutivo, det: `${nCli(f.clienteId)} · saldo ${$p(tot(f).saldo)}`, valor: id };
    };
    const leerFactura = (s) => {
      const p = analizar(s, true);
      if (p.facturas.length) return p.facturas[0];
      if (p.dudaFactura.length) return DUDA(p.dudaFactura.map(opFactura));
      const n = /^\D{0,12}(\d{1,9})\D*$/.exec(p.t);
      if (n) {
        const c = facturas().filter((f) => f.numero === Number(n[1]));
        if (c.length === 1) return c[0].id;
        if (c.length) return DUDA(c.map((f) => opFactura(f.id)));
      }
      return undefined;
    };
    const leerMonto = (s) => {
      const p = analizar(s, true);
      if (p.monto) return p.monto;
      const m = /^\D*?\$?(\d[\d.,]*)\D*$/.exec(p.t);
      return m && L.cifra(m[1]) > 0 ? L.aCent(L.cifra(m[1])) : undefined;
    };
    const leerFecha = (futuro) => (s) => {
      const f = L.fecha(s, hoy(), futuro) || L.fecha('el ' + s, hoy(), futuro);
      return f ? f.iso : undefined;
    };
    const leerTexto = (max) => (s) => {
      const v = String(s).trim().replace(/^["«“]|["»”]$/g, '').trim();
      return v && v.length <= (max || 300) && !/^(si|no|ok|dale|listo)$/i.test(v) ? v : undefined;
    };
    const leerHex = (s) => {
      const v = String(s).toLowerCase().replace(/^\D*?(?:cufe|cude)\W*/, '').replace(/\s/g, '');
      return /^[0-9a-f]{96}$/.test(v) ? v : undefined;
    };
    const pistaHex = (s) => {
      const n = String(s).toLowerCase().replace(/[^0-9a-f]/g, '').length;
      return n > 40 ? `Recibí ${n} caracteres y deben ser 96: cópielo completo.` : 'Son 96 caracteres, con números y letras de la a a la f.';
    };
    const campoFecha = (n, extra) => ({ k: 'fecha', n: n || 'Fecha', alias: 'fecha|dia', preg: '¿De qué fecha es?', leer: leerFecha(false), ver: bonita, def: () => hoy(), ...extra });
    const campoFactura = (filtro, extra) => ({
      k: 'factura',
      n: 'Factura',
      alias: 'factura',
      req: true,
      preg: '¿De qué factura?',
      pista: 'Escriba el número, por ejemplo FE-12.',
      leer: leerFactura,
      ver: (v) => `${fac(v).consecutivo} · ${nCli(fac(v).clienteId)}`,
      ops: (d) =>
        facturas()
          .filter((f) => !f.anulada && (!d.cliente || f.clienteId === d.cliente) && (!filtro || filtro(f, d)))
          .sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1))
          .slice(0, 8)
          .map((f) => opFactura(f.id)),
      ...extra,
    });
    /** Con una sola empresa no se pregunta; con varias se toma la elegida en pantalla o se pregunta. */
    const unaEmpresa = () => (varias() ? empVista() : (empresasActivas()[0] || {}).id);
    const campoEmpresa = (extra) => ({
      k: 'empresa',
      n: 'Empresa',
      alias: 'empresa',
      req: () => varias(),
      preg: '¿De cuál de sus empresas?',
      ver: nEmp,
      ops: () => empresasActivas().map((x) => ({ n: x.razonSocial, det: 'NIT ' + x.nit, valor: x.id })),
      leer: (s) => { const x = L.claro(L.entidades(s, empresasActivas(), (y) => y.razonSocial, (y) => [y.nit])); return x ? x.id : undefined; },
      def: unaEmpresa,
      oculto: () => !varias(),
      ...extra,
    });
    const campoCliente = (extra) => ({
      k: 'cliente',
      n: 'Cliente',
      alias: 'cliente',
      req: true,
      preg: '¿De qué cliente?',
      pista: 'Puede escribir parte del nombre o el NIT.',
      leer: leerCliente,
      ver: nCli,
      ops: () => {
        const saldo = {};
        for (const f of facturas()) if (!f.anulada) saldo[f.clienteId] = (saldo[f.clienteId] || 0) + tot(f).saldo;
        return Object.values(E().clientes)
          .filter((c) => c.activo)
          .sort((a, b) => (saldo[b.id] || 0) - (saldo[a.id] || 0))
          .slice(0, 8)
          .map((c) => opCliente(c.id));
      },
      ...extra,
    });
    const leerProyecto = (s, d) => {
      const p = analizar(s, true);
      if (p.proyectoId) return p.proyectoId;
      if (p.dudaProyecto) return DUDA(p.dudaProyecto.map(opProyecto));
      if (d && d.cliente && p.t.length > 2) {
        const c = Object.values(E().proyectos).filter((x) => x.clienteId === d.cliente && norma(x.codigo + ' ' + x.nombre).includes(p.t));
        if (c.length === 1) return c[0].id;
      }
      return undefined;
    };
    const proyectosDe = (clienteId) => Object.values(E().proyectos).filter((x) => x.clienteId === clienteId && x.estado === 'activo');

    /* ═══════════ Acciones que registran ═══════════
     * iniciar(p) saca de la frase lo que ya se dijo · campos: lo que se pregunta o se supone ·
     * armar(d) devuelve los eventos y lo que se muestra en el resumen. */
    const ACC = {};

    /* ─────────── Pago, abono o anticipo ─────────── */
    const esperadas = (f) => (f.aplicaciones.length || f.retenciones.length ? [] : f.retencionesEsperadas.filter((r) => r.valor > 0));
    function calcularPago(d) {
      const lista = d.esAnticipo ? [] : (d.facturas && d.facturas.length ? d.facturas.map(fac) : facturas().filter((f) => f.clienteId === d.cliente && (!d.empresa || f.empresaId === d.empresa) && (!d.fecha || f.fechaEmision <= d.fecha))).filter((f) => f && !f.anulada && tot(f).saldo > 0);
      lista.sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : a.fechaVencimiento > b.fechaVencimiento ? 1 : a.numero - b.numero));
      const propias = Object.entries(d.ret || {}).filter(([, v]) => v > 0);
      let modo = d.modoRet;
      if (!modo && propias.length) modo = 'propias';
      const r = { lineas: [], avisos: [], excedente: 0 };
      const retDe = (f, i) => {
        if (modo === 'no') return [];
        if (modo === 'propias') return i === 0 ? propias.map(([tipo, valor]) => ({ ...(f.retencionesEsperadas.find((x) => x.tipo === tipo) || { base: 0, ppm: 0 }), tipo, valor })) : [];
        return esperadas(f);
      };
      let valor = d.valor;
      if (valor === undefined) valor = suma(lista.map((f, i) => [f, i]), ([f, i]) => Math.max(0, tot(f).saldoExigible - suma(retDe(f, i), (x) => x.valor)));
      if (!modo && lista.length === 1 && esperadas(lista[0]).length && valor === tot(lista[0]).saldoExigible) {
        modo = 'no';
        r.avisos.push('El valor es igual al saldo completo: entiendo que el cliente no descontó retenciones.');
      }
      let resto = valor;
      lista.forEach((f, i) => {
        if (resto <= 0 && !(modo === 'propias' && i === 0)) return;
        const t = tot(f);
        let ret = retDe(f, i);
        let falta = Math.max(0, t.saldoExigible - suma(ret, (x) => x.valor));
        if (resto < falta && ret.length && !modo) {
          r.parcial = { f, esperado: suma(ret, (x) => x.valor) };
          ret = [];
          falta = t.saldoExigible;
        }
        const apl = Math.min(resto, falta);
        r.lineas.push({ f, aplicar: apl, ret });
        resto -= apl;
      });
      // Lo que sobra cubre primero la garantía de esas mismas facturas
      for (const l of r.lineas) {
        const g = Math.min(resto, tot(l.f).garantiaPendiente);
        l.aplicar += g;
        resto -= g;
      }
      return { ...r, valor, excedente: Math.max(0, resto) };
    }
    ACC.recaudo = {
      n: 'Registrar un pago',
      ic: '💵',
      tipo: 'recaudo.registrado',
      ej: ['Constructora Andina pagó 10 millones por transferencia', 'Pagaron la factura FE-12 ayer', 'Anticipo de 20 millones para el proyecto PRY-01'],
      iniciar(p) {
        const f = p.facturas.map(fac);
        const d = { facturas: p.facturas.length ? p.facturas : undefined, empresa: p.empresaId, valor: p.dudaMonto ? undefined : p.monto, fecha: p.fecha, cuenta: p.cuenta, medio: p.medio, referencia: p.referencia, proyecto: p.proyectoId };
        d.cliente = f.length ? f[0].clienteId : p.clienteId || (p.proyectoId ? pro(p.proyectoId).clienteId : undefined);
        if (!d.cliente && p.dudaCliente && p.dudaCliente.length > 1) d._duda = { cliente: p.dudaCliente.map(opCliente) };
        if (p.dudaMonto) d._duda = { ...d._duda, valor: p.dudaMonto.map((v) => ({ n: $p(v), valor: v })) };
        if (!d.facturas && p.dudaFactura.length) d._duda = { ...d._duda, facturas: p.dudaFactura.map((id) => ({ ...opFactura(id), valor: [id] })) };
        if (p.sinRegistrar.length && !f.length && !p.dudaFactura.length) d._nota = `La factura ${p.sinRegistrar.join(', ')} no está registrada en ARKEN PAY.`;
        if (/\banticipo\b/.test(p.c) && !/\b(aplic|cruz|amortiz)/.test(p.c)) d.esAnticipo = true;
        if (Object.keys(p.ret).length) d.ret = p.ret;
        if (p.sinRet) d.modoRet = 'no';
        if (p.conRet) d.modoRet = 'esperadas';
        if (/\bsaldo a favor\b/.test(p.c)) d.destino = 'saldo_favor';
        return d;
      },
      ajustar(d, cambio) {
        if (cambio.cliente && d.facturas && d.facturas.some((id) => fac(id).clienteId !== d.cliente)) delete d.facturas;
        if (cambio.facturas && d.facturas) {
          d.cliente = fac(d.facturas[0]).clienteId;
          d.empresa = fac(d.facturas[0]).empresaId;
        }
        if (cambio.cliente && !cambio.empresa) delete d.empresa;
        if (cambio.empresa && d.facturas && d.facturas.some((id) => fac(id).empresaId !== d.empresa)) delete d.facturas;
        if (d.proyecto && pro(d.proyecto).clienteId !== d.cliente) delete d.proyecto;
        if (cambio.ret && Object.keys(d.ret || {}).length) d.modoRet = 'propias';
      },
      campos: [
        campoCliente({ preg: '¿Qué cliente pagó?' }),
        campoEmpresa({
          preg: '¿A cuál de sus empresas le pagaron?',
          def: (d) => {
            if (d.facturas && d.facturas.length) return fac(d.facturas[0]).empresaId;
            if (d.proyecto && pro(d.proyecto).empresaId) return pro(d.proyecto).empresaId;
            const es = [...new Set(facturas().filter((f) => f.clienteId === d.cliente && !f.anulada && tot(f).saldo > 0).map((f) => f.empresaId))];
            return es.length === 1 && !d.esAnticipo ? es[0] : unaEmpresa();
          },
        }),
        {
          k: 'facturas',
          n: 'Facturas',
          alias: 'facturas?',
          leer: (s) => {
            const p = analizar(s, true);
            if (/\btodas\b/.test(p.t)) return null;
            if (p.dudaFactura.length) return DUDA(p.dudaFactura.map((id) => ({ ...opFactura(id), valor: [id] })));
            return p.facturas.length ? p.facturas : undefined;
          },
          req: (d) => !d.esAnticipo && d.valor === undefined && d.facturas === undefined && !(d._duda && d._duda.valor),
          preg: '¿Qué factura pagó? También puede decirme el valor y lo aplico a las más antiguas.',
          ops: (d) => facturas().filter((f) => f.clienteId === d.cliente && (!d.empresa || f.empresaId === d.empresa) && !f.anulada && tot(f).saldo > 0).sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1)).slice(0, 8).map((f) => ({ ...opFactura(f.id), valor: [f.id] })),
          vacio: (d) => (d.valor === undefined ? { k: 'valor' } : null),
        },
        { k: 'valor', n: 'Valor recibido', alias: 'valor|monto|total|pago', leer: leerMonto, ver: $p, req: (d) => !!d.esAnticipo || !d.facturas, preg: '¿Cuánto recibió en el banco?' },
        {
          k: 'modoRet',
          n: 'Retenciones',
          req: (d) => !!calcularPago(d).parcial,
          preg: (d) => {
            const x = calcularPago(d).parcial;
            return `Es un abono: no cubre toda la factura ${x.f.consecutivo}. ¿El cliente ya descontó retenciones en este pago?`;
          },
          ops: (d) => [
            { n: 'No, es solo un abono', valor: 'no' },
            { n: `Sí, las esperadas (${$p(calcularPago(d).parcial.esperado)})`, valor: 'esperadas' },
          ],
          pista: 'Responda sí o no, o dígame los valores: «retefuente 400 mil, reteica 96.600».',
          leer: (s, d) => {
            const p = analizar(s, true);
            if (Object.keys(p.ret).length) {
              d.ret = p.ret;
              return 'propias';
            }
            return /^(no|ningun|solo)\b/.test(p.t) || p.sinRet ? 'no' : /^(si|claro|esperadas|las esperadas|con)\b/.test(p.t) ? 'esperadas' : undefined;
          },
        },
        {
          k: 'destino',
          n: 'Lo que sobra',
          ver: (v) => (v === 'anticipo' ? 'Anticipo de un proyecto' : 'Saldo a favor'),
          req: (d) => !d.esAnticipo && calcularPago(d).excedente > 0,
          preg: (d) => `Quedan ${$p(calcularPago(d).excedente)} sin aplicar a facturas. ¿Qué son?`,
          ops: () => [{ n: 'Anticipo de un proyecto', valor: 'anticipo' }, { n: 'Saldo a favor del cliente', valor: 'saldo_favor' }],
          leer: (s) => (/anticipo/.test(norma(s)) ? 'anticipo' : /favor/.test(norma(s)) ? 'saldo_favor' : undefined),
        },
        {
          k: 'proyecto',
          n: 'Proyecto del anticipo',
          alias: 'proyecto|obra',
          leer: leerProyecto,
          req: (d) => (!!d.esAnticipo || d.destino === 'anticipo') && proyectosDe(d.cliente).length > 0,
          def: (d) => {
            const ps = proyectosDe(d.cliente);
            return (d.esAnticipo || d.destino === 'anticipo') && ps.length === 1 ? ps[0].id : undefined;
          },
          preg: '¿De qué proyecto es el anticipo?',
          ops: (d) => proyectosDe(d.cliente).slice(0, 8).map((x) => opProyecto(x.id)),
        },
        {
          k: 'cuenta',
          n: 'Cuenta bancaria',
          alias: 'cuenta|banco',
          req: true,
          preg: '¿A qué cuenta entró la plata?',
          pista: 'Banco y número, por ejemplo «Bancolombia 1234».',
          leer: (s) => analizar(s, true).cuenta || leerTexto(80)(s.replace(/^\s*(?:es\s+)?(?:a|en|al)\s+(?:la\s+)?/i, '')),
          ops: () => cuentasUsadas().slice(0, 6).map((c) => ({ n: c, valor: c })),
          def: () => (cuentasUsadas().length === 1 ? cuentasUsadas()[0] : undefined),
        },
        campoFecha('Fecha del pago'),
        { k: 'medio', n: 'Medio', alias: 'medio|forma de pago', leer: (s) => (MEDIOS.find(([re]) => re.test(norma(s))) || [])[1], def: () => 'Transferencia', ver: (v) => v },
        { k: 'referencia', n: 'Referencia', alias: 'referencia|comprobante', opcional: true, preg: '¿Cuál es la referencia del banco?', leer: (s) => analizar('referencia ' + s.replace(/^\s*referencia\s*/i, ''), true).referencia || leerTexto(80)(s) },
      ],
      armar(d) {
        const c = calcularPago(d);
        const avisos = [...c.avisos];
        const aplicaciones = c.lineas.filter((l) => l.aplicar > 0).map((l) => ({ facturaId: l.f.id, valor: l.aplicar }));
        const retenciones = c.lineas.flatMap((l) => l.ret.map((x) => ({ facturaId: l.f.id, tipo: x.tipo, base: x.base || 0, ppm: x.ppm || 0, valor: x.valor })));
        const destino = d.esAnticipo ? 'anticipo' : d.destino;
        const gemelo = Object.values(E().recaudos).find((r) => !r.reversado && r.clienteId === d.cliente && r.valor === c.valor && r.fecha !== d.fecha && Math.abs(N.diasEntre(r.fecha, d.fecha)) <= 5);
        if (gemelo) avisos.push(`Ojo: ya hay un recaudo de ${$p(gemelo.valor)} de este cliente con fecha ${bonita(gemelo.fecha)}${gemelo.referencia ? `, referencia ${gemelo.referencia}` : ''}. Verifique que no sea el mismo.`);
        if (d.valor === undefined) avisos.push('Calculé el valor como el neto esperado de la factura. Si el banco muestra otro, dígamelo: «el valor es…».');
        if (destino === 'anticipo' && !d.proyecto) avisos.push('El cliente no tiene proyectos activos: el anticipo queda general del cliente.');
        return {
          eventos: [{ tipo: 'recaudo.registrado', datos: { id: N.nuevoId('rec'), clienteId: d.cliente, empresaId: d.empresa || '', fecha: d.fecha, valor: c.valor, cuenta: d.cuenta, medio: d.medio, referencia: d.referencia || '', proyectoId: d.proyecto || '', observaciones: '', aplicaciones, retenciones, destinoExcedente: c.excedente ? destino : undefined } }],
          filas: [
            ['Cliente', nCli(d.cliente)],
            ...(varias() ? [['Lo recibe', nEmp(d.empresa)]] : []),
            ['Recibido', $p(c.valor)],
            ['Fecha', bonita(d.fecha)],
            ['Cuenta', d.cuenta],
            ['Medio y referencia', `${d.medio}${d.referencia ? ' · ' + d.referencia : ' · sin referencia'}`],
            ...(c.excedente ? [[destino === 'anticipo' ? 'Queda como anticipo' : 'Queda a favor del cliente', $p(c.excedente) + (destino === 'anticipo' && d.proyecto ? ` · ${nPro(d.proyecto)}` : '')]] : []),
          ],
          tabla: c.lineas.length
            ? { cols: ['Factura', { n: 'Pago', der: 1 }, { n: 'Retenciones', der: 1 }, { n: 'Queda', der: 1 }], filas: c.lineas.map((l) => { const x = suma(l.ret, (y) => y.valor); return [l.f.consecutivo, $p(l.aplicar), l.ret.length ? `${$p(x)} (${l.ret.map((y) => ({ renta: 'fuente', iva: 'IVA', ica: 'ICA' })[y.tipo]).join(', ')})` : '—', $p(tot(l.f).saldo - l.aplicar - x)]; }) }
            : null,
          avisos,
          recordar: { clienteId: d.cliente, facturaId: c.lineas.length === 1 ? c.lineas[0].f.id : undefined },
        };
      },
      fin(d) {
        const quedan = facturas().filter((f) => f.clienteId === d.cliente && !f.anulada && tot(f).saldo > 0);
        return [txt(quedan.length ? `A ${nCli(d.cliente)} le ${quedan.length === 1 ? 'queda' : 'quedan'} ${plural(quedan.length, 'factura', 'facturas')} con saldo, por ${$p(suma(quedan, (f) => tot(f).saldo))}.` : `${nCli(d.cliente)} quedó al día.`)];
      },
    };

    /* ─────────── Factura: desde el XML de la DIAN o digitada ─────────── */
    const resolucionesPara = (prefijo, numero, empresaId) => Object.values(E().resoluciones).filter((r) => (!empresaId || r.empresaId === empresaId) && (prefijo === null || prefijo === undefined || r.prefijo === prefijo) && numero >= r.desde && numero <= r.hasta);
    const resolucionPara = (prefijo, numero, empresaId, fecha) => {
      const rs = resolucionesPara(prefijo, numero, empresaId);
      return rs.find((r) => r.vigenciaDesde <= fecha && r.vigenciaHasta >= fecha) || rs[0];
    };
    const empresaDelXml = (x) => Object.values(E().empresas).find((y) => y.nit === N.limpiarNit(x.emisor && x.emisor.documento));
    const itemsManual = (d) => {
      const iva = d.iva;
      const base = iva.modo === 'incluido' ? Math.round((d.valor * 1e6) / (1e6 + iva.ppm)) : d.valor;
      return [{ descripcion: d.descripcion, cantidadMil: 1000, valorUnitario: base, descuento: 0, ivaPpm: iva.ppm, ivaTipo: iva.ppm ? 'gravado' : iva.modo === 'exento' ? 'exento' : 'excluido' }];
    };
    ACC.factura = {
      n: 'Registrar una factura',
      ic: '🧾',
      tipo: 'factura.registrada',
      ej: ['Registra una factura', 'Registra la factura FE-25 a Constructora Andina por 10 millones más IVA', '(adjunte el XML de la DIAN con 📎)'],
      previo() {
        const falta = [];
        if (!Object.keys(E().empresas).length) falta.push('la empresa emisora');
        if (!Object.keys(E().resoluciones).length) falta.push('la resolución de facturación');
        return falta.length ? `Antes de registrar facturas hay que configurar ${falta.join(' y ')}.` : null;
      },
      iniciar(p) {
        const [pre, num] = p.numeros[0] || [];
        const d = { cliente: p.clienteId || (p.proyectoId ? pro(p.proyectoId).clienteId : undefined), proyecto: p.proyectoId, empresa: p.empresaId, valor: p.dudaMonto ? undefined : p.monto, iva: p.iva, cufe: p.cufe, fecha: p.fecha, vence: p.vence };
        if (num) d.numero = { prefijo: pre, numero: num };
        if (p.plazo !== undefined) d.plazo = p.plazo;
        if (p.dudaMonto) Object.assign(d, { via: 'manual', _duda: { valor: p.dudaMonto.map((v) => ({ n: $p(v), valor: v })) } });
        d.descripcion = tras(p.raw.replace(/\s*\b(?:cufe\s*(?:es|:)?\s*)?[0-9a-f]{40,}\b/gi, ''), 'concepto(?: de)?|descripci[oó]n|por concepto de');
        if (!d.cliente && p.dudaCliente && p.dudaCliente.length > 1) d._duda = { ...d._duda, cliente: p.dudaCliente.map(opCliente) };
        return d;
      },
      ajustar(d, cambio) {
        if (cambio.plazo) delete d.vence;
        if (cambio.fecha && !cambio.vence && !d.xml) delete d.vence;
        if (cambio.cliente && d.proyecto && pro(d.proyecto) && pro(d.proyecto).clienteId !== d.cliente) delete d.proyecto;
        if (cambio.proyecto && pro(d.proyecto)) d.cliente = pro(d.proyecto).clienteId;
      },
      campos: [
        {
          k: 'via',
          n: 'Cómo registrarla',
          req: (d) => !d.xml && d.valor === undefined && !d.via,
          preg: 'Lo más seguro es leer el XML que entrega su proveedor: trae el número, el CUFE, los ítems y los totales. ¿Cómo la registramos?',
          ops: () => [{ n: '📎 Adjuntar el XML', app: { adjuntar: true } }, { n: 'Dictarme los datos', valor: 'manual' }, { n: 'Abrir el formulario', app: { abrir: 'nuevaFactura' }, cierra: true }],
          leer: (s) => (/dict|dat|mano|digit|manual|escrib/.test(norma(s)) || leerMonto(s) ? 'manual' : undefined),
        },
        campoCliente({ preg: '¿A qué cliente se le facturó?', req: (d) => !d.clienteNuevo, fijo: (d) => !!d.xml }),
        {
          k: 'proyecto',
          n: 'Proyecto',
          alias: 'proyecto|obra',
          leer: leerProyecto,
          ver: (v) => (v === 'nuevo' ? 'Proyecto nuevo' : nPro(v)),
          req: true,
          def: (d) => {
            const ps = d.cliente ? proyectosDe(d.cliente) : [];
            const oc = d.xml && norma(d.xml.ordenCompra);
            const porContrato = oc ? ps.filter((x) => x.contrato && norma(x.contrato) === oc) : [];
            return porContrato.length === 1 ? porContrato[0].id : ps.length === 1 ? ps[0].id : !ps.length ? 'nuevo' : undefined;
          },
          preg: '¿De qué proyecto es?',
          ops: (d) => [...proyectosDe(d.cliente).slice(0, 7).map((x) => opProyecto(x.id)), { n: '+ Proyecto nuevo', valor: 'nuevo' }],
        },
        { k: 'pnCodigo', n: 'Código del proyecto nuevo', alias: 'codigo', libre: true, req: (d) => d.proyecto === 'nuevo', preg: (d) => (proyectosDe(d.cliente).length ? 'Creemos el proyecto. ¿Qué código le pongo?' : 'Este cliente no tiene proyectos activos y toda factura pertenece a uno, así que lo creo de una vez. ¿Qué código le pongo?'), ops: () => [{ n: codigoSugerido(), valor: codigoSugerido() }], leer: leerTexto(30) },
        { k: 'pnNombre', n: 'Nombre del proyecto nuevo', libre: true, req: (d) => d.proyecto === 'nuevo', preg: '¿Cómo se llama el proyecto?', leer: leerTexto(200) },
        {
          k: 'numero',
          n: 'Número',
          alias: 'numero|consecutivo',
          req: (d) => !d.xml,
          fijo: (d) => !!d.xml,
          preg: '¿Qué número tiene la factura?',
          pista: 'Con su prefijo, por ejemplo FE-25.',
          ver: (v) => `${v.prefijo || ''}${v.numero}`,
          leer: (s) => {
            const m = /(?:^|\s)([a-z]{1,4})?[\s-]?(\d{1,10})\s*$/.exec(norma(s).replace(/^(la|es la|es|factura|numero|la factura)\s+/g, ''));
            return m ? { prefijo: m[1] ? m[1].toUpperCase() : null, numero: Number(m[2]) } : undefined;
          },
        },
        campoEmpresa({
          preg: '¿Cuál de sus empresas emitió la factura?',
          fijo: (d) => !!d.xml,
          def: (d) => {
            if (d.xml) return (empresaDelXml(d.xml) || {}).id;
            const es = [...new Set(resolucionesPara(d.numero && d.numero.prefijo, d.numero ? d.numero.numero : 0).map((r) => r.empresaId))];
            if (es.length === 1) return es[0];
            return (pro(d.proyecto) && pro(d.proyecto).empresaId) || (es.includes(empVista()) ? empVista() : undefined) || (varias() ? undefined : unaEmpresa());
          },
        }),
        { k: 'trm', n: 'TRM', alias: 'trm|tasa', req: (d) => !!d.xml && !!N.documentoDesdeXml(d.xml).faltaTrm, preg: (d) => `La factura está en ${d.xml.moneda} y el XML no trae la tasa de cambio. ¿Cuál es la TRM del ${bonita(d.xml.fechaEmision)}? Está en la página del Banco de la República.`, pista: 'En pesos por unidad, por ejemplo 4.012,55.', leer: (s) => { const m = /(\d[\d.,]*)/.exec(s); const v = m ? L.cifra(m[1]) : null; return v > 0 ? v : undefined; }, ver: (v) => String(v).replace('.', ',') },
        { k: 'valor', n: 'Valor', alias: 'valor|monto|total|base', req: (d) => !d.xml, fijo: (d) => !!d.xml, preg: '¿Por qué valor?', leer: leerMonto, ver: $p },
        {
          k: 'iva',
          n: 'IVA',
          alias: 'iva',
          req: (d) => !d.xml,
          fijo: (d) => !!d.xml,
          preg: (d) => `¿Cómo es el IVA de esos ${$p(d.valor)}?`,
          ver: (v) => ({ mas: `más IVA del ${v.ppm / 10000} %`, incluido: `IVA del ${v.ppm / 10000} % incluido`, exento: 'Exento', excluido: 'Excluido' })[v.modo],
          ops: () => [{ n: 'Más IVA del 19 %', valor: { modo: 'mas', ppm: 190000 } }, { n: 'IVA del 19 % incluido', valor: { modo: 'incluido', ppm: 190000 } }, { n: 'Más IVA del 5 %', valor: { modo: 'mas', ppm: 50000 } }, { n: 'Excluido', valor: { modo: 'excluido', ppm: 0 } }, { n: 'Exento', valor: { modo: 'exento', ppm: 0 } }, { n: 'Es AIU: abrir el formulario', app: { abrir: 'nuevaFactura' }, cierra: true }],
          leer: (s) => analizar(s, true).iva || (/\b19\b/.test(s) ? { modo: 'mas', ppm: 190000 } : /\b5\b/.test(s) ? { modo: 'mas', ppm: 50000 } : undefined),
        },
        { k: 'descripcion', n: 'Concepto', alias: 'concepto|descripcion', libre: true, req: (d) => !d.xml, preg: '¿Qué se facturó? (la descripción del ítem)', leer: leerTexto(300) },
        { k: 'cufe', n: 'CUFE', alias: 'cufe', req: (d) => !d.xml, fijo: (d) => !!d.xml, preg: 'Pegue el CUFE de la factura. Está en el PDF, junto al código QR.', pista: pistaHex, leer: leerHex, ver: (v) => v.slice(0, 12) + '…' },
        { ...campoFecha('Fecha de emisión'), fijo: (d) => !!d.xml, def: (d) => (d.xml ? d.xml.fechaEmision : hoy()) },
        { k: 'vence', n: 'Vencimiento', alias: 'vencimiento|vence', leer: leerFecha(true), ver: bonita, def: (d) => (d.xml && d.xml.fechaVencimiento && d.plazo === undefined ? d.xml.fechaVencimiento : N.sumarDias(d.fecha, d.plazo ?? (cli(d.cliente) ? cli(d.cliente).plazoDias : 30))) },
        { k: 'amortiza', n: 'Amortización de anticipo', alias: 'anticipo|amortizacion', leer: leerMonto, ver: $p },
      ],
      armar(d) {
        const x = d.xml;
        const e = E();
        const eventos = [];
        const avisos = [];
        const doc = x ? N.documentoDesdeXml(x, d.trm) : null;
        const empresa = x ? empresaDelXml(x) : e.empresas[d.empresa];
        const prefijo = x ? x.prefijo : d.numero.prefijo;
        const numero = Number(x ? x.numero : d.numero.numero);
        let res = resolucionPara(prefijo, numero, empresa && empresa.id, d.fecha);
        let resId = res && res.id;
        if (!res && x && x.resolucion && x.resolucion.numero) {
          resId = N.nuevoId('res');
          const r = x.resolucion;
          res = { empresaId: empresa.id, prefijo: r.prefijo || '' };
          eventos.push({ tipo: 'resolucion.registrada', datos: { id: resId, empresaId: empresa.id, numero: r.numero, fecha: r.vigenciaDesde, prefijo: r.prefijo || '', desde: r.desde, hasta: r.hasta, vigenciaDesde: r.vigenciaDesde, vigenciaHasta: r.vigenciaHasta } });
          avisos.push(`Registro también la resolución ${r.numero} (del ${r.desde} al ${r.hasta}), que no estaba.`);
        }
        if (!res) throw new N.ErrorNegocio(`Ninguna resolución registrada cubre la factura ${prefijo || ''}${numero}. Dígame otro número o pida que registren la resolución.`);
        const emp = e.empresas[res.empresaId];
        let clienteId = d.cliente;
        if (d.clienteNuevo) {
          clienteId = d.clienteNuevo.id;
          eventos.push({ tipo: 'cliente.registrado', datos: d.clienteNuevo });
          avisos.push(`Creo el cliente ${d.clienteNuevo.razonSocial} con los datos del XML. Después revise en Clientes si practica retenciones.`);
        }
        let proyectoId = d.proyecto;
        let conceptoRet = emp.conceptoRetencion;
        if (pro(proyectoId) && pro(proyectoId).empresaId && pro(proyectoId).empresaId !== emp.id) avisos.push(`El proyecto ${codPro(proyectoId)} está asignado a ${nEmp(pro(proyectoId).empresaId)}, pero esta factura es de ${emp.razonSocial}. Verifique que sea el proyecto correcto.`);
        if (d.proyecto === 'nuevo') {
          proyectoId = N.nuevoId('pro');
          eventos.push({ tipo: 'proyecto.registrado', datos: { id: proyectoId, codigo: d.pnCodigo, nombre: d.pnNombre, clienteId, empresaId: '', contrato: (x && x.ordenCompra) || '', valorContratado: 0 } });
        } else if (pro(proyectoId).conceptoRetencion) conceptoRet = pro(proyectoId).conceptoRetencion;
        const items = x ? doc.items : itemsManual(d);
        const c = N.calcularFactura(items);
        const base = N.totalesConAjustes(c, x ? doc.ajustes : undefined).baseRetencion;
        const total = x ? doc.total : c.total;
        const iva = x ? doc.iva : c.iva;
        let retenciones = [];
        if (x && x.retenciones.length && doc.moneda === 'COP') retenciones = x.retenciones.filter((r) => RET[r.tipo]).map((r) => ({ tipo: r.tipo, base: r.base || 0, ppm: r.ppm, valor: r.valor || 0 }));
        else if (cli(clienteId)) {
          const s = N.sugerirRetenciones(e, { clienteId, empresaId: emp.id, proyectoId: d.proyecto === 'nuevo' ? undefined : proyectoId, fecha: d.fecha, baseAntesIva: base, iva, conceptoRetencion: conceptoRet });
          retenciones = s.retenciones;
          avisos.push(...s.avisos);
        }
        const garantia = d.proyecto !== 'nuevo' && pro(proyectoId).garantiaPpm ? N.aplicarTarifa(c.baseAntesIva, pro(proyectoId).garantiaPpm) : 0;
        const anticipo = N.saldoFavorDisponible(e, clienteId, proyectoId, emp.id);
        if (anticipo && !d.amortiza) avisos.push(`Este proyecto tiene ${$p(anticipo)} de anticipo sin amortizar. Si esta factura lo descuenta, dígame «amortiza ${$p(Math.min(anticipo, total))}».`);
        if (x) {
          avisos.push(...x.avisos);
          if (x.validacionDian && x.validacionDian.codigo && x.validacionDian.codigo !== '02') avisos.push(`Respuesta de la DIAN: ${x.validacionDian.codigo} ${x.validacionDian.descripcion}`);
        }
        const id = N.nuevoId('fac');
        eventos.push({
          tipo: 'factura.registrada',
          datos: {
            id, empresaId: res.empresaId, clienteId, proyectoId, resolucionId: resId, prefijo: res.prefijo, numero,
            cufe: x ? x.cufe : d.cufe, fechaEmision: d.fecha, horaEmision: x ? x.horaEmision : '', fechaVencimiento: d.vence,
            formaPago: x ? x.formaPago : d.vence === d.fecha ? 'contado' : 'credito', medioPago: x ? x.medioPago : '', moneda: x ? doc.moneda : 'COP', trm: x ? doc.trm || null : null, valorMoneda: x ? doc.valorMoneda : undefined, ambiente: x ? x.ambiente || '' : '',
            ordenCompra: (x && x.ordenCompra) || '', observaciones: x ? x.notas.join(' ').slice(0, 1000) : '', items,
            ajustes: x ? doc.ajustes : undefined, totalesXml: x ? doc.totalesXml : undefined, retencionesEsperadas: retenciones,
            amortizacionAnticipo: d.amortiza || 0, retencionGarantia: garantia, fechaLiberacionGarantia: '',
            xmlHash: d.xmlHash || '', adjuntos: d.xmlHash ? [{ hash: d.xmlHash, nombre: d.xmlNombre || 'factura.xml', tipo: 'application/xml' }] : [], origen: x ? 'xml' : 'manual',
          },
        });
        const tr = suma(retenciones, (r) => r.valor);
        return {
          eventos,
          filas: [
            ['Factura', `${res.prefijo}${numero}${x ? ' · leída del XML' : ''}`],
            ...(varias() ? [['Emite', emp.razonSocial]] : []),
            ['Cliente', d.clienteNuevo ? `${d.clienteNuevo.razonSocial} (nuevo)` : nCli(clienteId)],
            ['Proyecto', d.proyecto === 'nuevo' ? `${d.pnCodigo.toUpperCase()} · ${d.pnNombre} (nuevo)` : nPro(proyectoId)],
            ['Emisión y vencimiento', `${bonita(d.fecha)} · vence ${bonita(d.vence)}`],
            ...(x ? [] : [['Concepto', d.descripcion]]),
            ...(doc && doc.valorMoneda ? [[`Valor en ${doc.moneda}`, `${$p(doc.valorMoneda.total).replace('$ ', '')} a TRM ${String(doc.trm).replace('.', ',')}`]] : []),
            ['Base', $p(base)],
            ['IVA', $p(iva)],
            ['Total', $p(total)],
            ...retenciones.map((r) => [`${RET[r.tipo]} esperada`, `− ${$p(r.valor)}`]),
            ...(garantia ? [['Garantía retenida', `− ${$p(garantia)}`]] : []),
            ...(d.amortiza ? [['Amortiza anticipo', `− ${$p(d.amortiza)}`]] : []),
            ['Neto por recibir', $p(total - tr - garantia - (d.amortiza || 0))],
          ],
          avisos,
          recordar: { clienteId, facturaId: id, proyectoId },
        };
      },
    };
    const codigoSugerido = () => {
      const cods = Object.values(E().proyectos).map((x) => /^(.*?)(\d+)$/.exec(x.codigo)).filter(Boolean);
      if (!cods.length) return 'PRY-001';
      const u = cods[cods.length - 1];
      const max = Math.max(...cods.filter((x) => x[1] === u[1]).map((x) => Number(x[2])));
      return u[1] + String(max + 1).padStart(u[2].length, '0');
    };

    /* ─────────── Nota crédito o débito ─────────── */
    const topeNota = (f) => f.total + tot(f).notasDebito - tot(f).notasCredito;
    ACC.nota = {
      n: 'Registrar una nota crédito o débito',
      ic: '📝',
      tipo: 'nota.registrada',
      // La que anula la factura la registra un aprobador; las demás, facturación
      antes(d) {
        const anula = d.clase === 'credito' && d.concepto === '2';
        if (anula && !rol('aprobador')) return [txt(`La nota que anula una factura la registra un aprobador distinto de quien registró la factura. ${quienRol('aprobador')}`, 'aviso'), txt('Si la factura está bien ante la DIAN y solo quedó mal digitada aquí, no se necesita nota: se anula el registro y se vuelve a registrar. Eso también lo hace un aprobador.')];
        if (!anula && d.concepto && !rol('facturacion')) return [txt(`Las notas las registra facturación; usted, como aprobador, solo registra la que anula la factura. ${quienRol('facturacion')}`, 'aviso')];
        return null;
      },
      ej: ['Nota crédito a la FE-12 por 500 mil, descuento', 'Anula la factura FE-13 con nota crédito'],
      iniciar(p) {
        const d = { factura: p.facturas[0], cliente: p.clienteId, valor: p.monto, cude: p.cufe, fecha: p.fecha };
        d.clase = /\bdebito\b/.test(p.c) ? 'debito' : /\bcredito\b|\banul/.test(p.c) ? 'credito' : undefined;
        if (d.clase !== 'debito') {
          if (/\banul/.test(p.c)) d.concepto = '2';
          else if (/\bdevol/.test(p.c)) d.concepto = '1';
          else if (/pronto pago/.test(p.c)) d.concepto = '5';
          else if (/volumen/.test(p.c)) d.concepto = '6';
          else if (/\b(rebaja|descuento)/.test(p.c)) d.concepto = '3';
          else if (/ajuste/.test(p.c)) d.concepto = '4';
        } else if (/interes/.test(p.c)) d.concepto = '1';
        else if (/gasto/.test(p.c)) d.concepto = '2';
        const m = /\bnota(?: credito| debito)?\s+(?:numero |no\.? ?|#)?([a-z]{1,6})[\s-]?(\d{1,9})\b/.exec(p.t);
        if (m && !/^(a|de|por|la|para|el|con|al|del)$/.test(m[1]) && !(d.factura && norma(fac(d.factura).consecutivo) === m[1] + m[2])) d.numero = { prefijo: m[1].toUpperCase(), numero: m[2] };
        if (!d.factura && p.dudaFactura.length) d._duda = { factura: p.dudaFactura.map(opFactura) };
        return d;
      },
      ajustar(d, cambio) {
        if (cambio.clase && !cambio.concepto) delete d.concepto;
      },
      campos: [
        { k: 'clase', n: 'Clase', alias: 'clase', req: true, preg: '¿Es una nota crédito (baja el saldo) o débito (lo sube)?', ver: (v) => (v === 'credito' ? 'Nota crédito' : 'Nota débito'), ops: () => [{ n: 'Nota crédito', valor: 'credito' }, { n: 'Nota débito', valor: 'debito' }], leer: (s) => (/debito|sube/.test(norma(s)) ? 'debito' : /credito|baja/.test(norma(s)) ? 'credito' : undefined) },
        campoFactura(null, { preg: '¿A qué factura corrige?' }),
        {
          k: 'concepto', n: 'Concepto', alias: 'concepto|motivo', req: true, preg: '¿Cuál es el concepto de la nota?',
          ver: (v, d) => (CONCEPTOS_NOTA[d.clase].find((c) => c[0] === v) || [])[1],
          ops: (d) => CONCEPTOS_NOTA[d.clase].map(([v, n]) => ({ n: `${v} · ${n}`, valor: v })),
          leer: (s, d) => {
            const t = norma(s);
            const n = /^\D{0,10}([1-6])\b/.exec(t);
            if (n && CONCEPTOS_NOTA[d.clase].some((c) => c[0] === n[1])) return n[1];
            const c = L.entidades(t, CONCEPTOS_NOTA[d.clase], (y) => y[1])[0];
            return c ? c.x[0] : undefined;
          },
        },
        { k: 'valor', n: 'Valor con IVA', alias: 'valor|monto|total', req: true, preg: '¿Por qué valor total, con IVA?', leer: leerMonto, ver: $p, def: (d) => (d.clase === 'credito' && d.concepto === '2' ? topeNota(fac(d.factura)) : undefined) },
        { k: 'numero', n: 'Número de la nota', alias: 'numero', req: true, preg: '¿Qué número tiene la nota?', pista: 'Con su prefijo, por ejemplo NC-4.', ver: (v) => v.prefijo + v.numero, leer: (s) => { const m = /([a-z]{0,6})[\s-]?(\d{1,10})\s*$/.exec(norma(s)); return m ? { prefijo: m[1].toUpperCase(), numero: m[2] } : undefined; } },
        { k: 'cude', n: 'CUDE', alias: 'cude', req: true, preg: 'Pegue el CUDE de la nota (96 caracteres). Si tiene el XML, adjúntelo con 📎 y lo leo de ahí.', pista: pistaHex, leer: leerHex, ver: (v) => v.slice(0, 12) + '…' },
        campoFecha('Fecha de la nota'),
        { k: 'iva', n: 'IVA de la nota', alias: 'iva', leer: leerMonto, ver: $p, def: (d) => { const f = fac(d.factura); return f.total ? Math.round((d.valor * f.iva) / f.total) : 0; } },
      ],
      armar(d) {
        const f = fac(d.factura);
        const anula = d.clase === 'credito' && d.concepto === '2';
        const t = tot(f);
        const queda = t.saldo + (d.clase === 'credito' ? -d.valor : d.valor);
        const avisos = [];
        if (anula) avisos.push('Esta nota ANULA la factura. Solo otro aprobador puede deshacer su registro.');
        if (d.clase === 'credito' && queda < 0) avisos.push(anula && t.retenido ? `La factura ya tenía ${$p(-queda)} cubiertos: las retenciones se reversan, los anticipos vuelven al cliente y lo pagado queda como saldo a favor.` : `La factura ya tenía más pagado de lo que queda: ${$p(-queda)} vuelven al anticipo o quedan como saldo a favor del cliente.`);
        return {
          eventos: [{ tipo: 'nota.registrada', datos: { id: N.nuevoId('nota'), clase: d.clase, facturaId: f.id, prefijo: d.numero.prefijo, numero: d.numero.numero, cude: d.cude, fecha: d.fecha, concepto: d.concepto, valor: d.valor, iva: d.iva, descripcion: d.descripcion || CONCEPTOS_NOTA[d.clase].find((c) => c[0] === d.concepto)[1], xmlHash: d.xmlHash || '' } }],
          filas: [['Nota', `${d.clase === 'credito' ? 'Crédito' : 'Débito'} ${d.numero.prefijo}${d.numero.numero}${d.xmlHash ? ' · leída del XML' : ''}`], ['Factura', `${f.consecutivo} · ${nCli(f.clienteId)}`], ['Concepto', CONCEPTOS_NOTA[d.clase].find((c) => c[0] === d.concepto)[1]], ['Fecha', bonita(d.fecha)], ['Valor', `${$p(d.valor)} (IVA ${$p(d.iva)})`], ['Saldo de la factura', `${$p(t.saldo)} → ${$p(Math.max(0, queda))}`]],
          avisos,
          recordar: { facturaId: f.id, clienteId: f.clienteId },
        };
      },
    };

    /* ─────────── Eventos RADIAN ─────────── */
    ACC.radian = {
      n: 'Registrar acuse, aceptación o reclamo',
      ic: '📬',
      tipo: 'factura.evento_radian',
      ej: ['Llegó el acuse de recibo de la FE-12', 'La FE-12 fue aceptada ayer'],
      iniciar(p) {
        const c = p.c;
        const d = { factura: p.facturas[0], cliente: p.clienteId, fecha: p.fecha };
        d.codigo = /tacita/.test(c) ? '034' : /expresa/.test(c) ? '033' : /reclam/.test(c) ? '031' : /recibo del (bien|servicio)|recibieron el (bien|servicio)/.test(c) ? '032' : /acuse/.test(c) ? '030' : /\bacept/.test(c) ? '033' : undefined;
        if (!d.factura && p.dudaFactura.length) d._duda = { factura: p.dudaFactura.map(opFactura) };
        return d;
      },
      campos: [
        campoFactura(),
        { k: 'codigo', n: 'Evento', alias: 'evento', req: true, preg: '¿Qué evento es?', ver: (v) => EVENTOS_RADIAN.find((x) => x[0] === v)[1], ops: () => EVENTOS_RADIAN.map(([v, n]) => ({ n, valor: v })), leer: (s) => { const c = L.entidades(norma(s), EVENTOS_RADIAN, (y) => y[1], (y) => [y[0]])[0]; return c ? c.x[0] : undefined; } },
        campoFecha('Fecha del evento'),
      ],
      armar: (d) => ({ eventos: [{ tipo: 'factura.evento_radian', datos: { facturaId: d.factura, codigo: d.codigo, fecha: d.fecha, cude: '', detalle: '' } }], filas: [['Factura', `${fac(d.factura).consecutivo} · ${nCli(fac(d.factura).clienteId)}`], ['Evento', EVENTOS_RADIAN.find((x) => x[0] === d.codigo)[1]], ['Fecha', bonita(d.fecha)]], avisos: [], recordar: { facturaId: d.factura, clienteId: fac(d.factura).clienteId } }),
    };

    /* ─────────── Aplicar anticipo o saldo a favor ─────────── */
    const disponible = (f, desde) => N.saldoFavorDisponible(E(), f.clienteId, desde === 'anticipo' ? f.proyectoId : '', f.empresaId);
    ACC.favor = {
      n: 'Aplicar un anticipo o saldo a favor',
      ic: '🔁',
      tipo: 'saldo_favor.aplicado',
      ej: ['Aplica el anticipo a la factura FE-14'],
      iniciar(p) {
        return { factura: p.facturas[0], cliente: p.clienteId, valor: p.monto, fecha: p.fecha, desde: /saldo a favor/.test(p.c) ? 'saldo_favor' : undefined, _duda: !p.facturas.length && p.dudaFactura.length ? { factura: p.dudaFactura.map(opFactura) } : undefined };
      },
      campos: [
        campoFactura((f) => tot(f).saldo > 0 && (disponible(f, 'anticipo') || disponible(f, 'saldo_favor')), { preg: '¿A qué factura lo aplico?' }),
        { k: 'desde', n: 'Desde', def: (d) => (disponible(fac(d.factura), 'anticipo') ? 'anticipo' : 'saldo_favor'), ver: (v) => (v === 'anticipo' ? 'Anticipo del proyecto' : 'Saldo a favor'), leer: (s) => (/favor/.test(norma(s)) ? 'saldo_favor' : /anticipo/.test(norma(s)) ? 'anticipo' : undefined) },
        { k: 'valor', n: 'Valor', alias: 'valor|monto', leer: leerMonto, ver: $p, req: true, preg: '¿Por cuánto?', def: (d) => Math.min(disponible(fac(d.factura), d.desde), tot(fac(d.factura)).saldo) },
        campoFecha(),
      ],
      armar(d) {
        const f = fac(d.factura);
        const disp = disponible(f, d.desde);
        if (!disp) throw sinRemedio(`${nCli(f.clienteId)} no tiene anticipos del proyecto ${codPro(f.proyectoId)} ni saldo a favor para aplicar.`);
        return { eventos: [{ tipo: 'saldo_favor.aplicado', datos: { facturaId: f.id, desde: d.desde, valor: d.valor, fecha: d.fecha } }], filas: [['Factura', `${f.consecutivo} · ${nCli(f.clienteId)}`], ['Desde', `${d.desde === 'anticipo' ? 'Anticipo del proyecto' : 'Saldo a favor'} (disponible ${$p(disp)})`], ['Aplico', $p(d.valor)], ['Fecha', bonita(d.fecha)], ['Saldo de la factura', `${$p(tot(f).saldo)} → ${$p(tot(f).saldo - d.valor)}`]], avisos: [], recordar: { facturaId: f.id, clienteId: f.clienteId } };
      },
    };
    const codPro = (id) => (pro(id) ? pro(id).codigo : '—');

    /* ─────────── Certificados de retención ─────────── */
    const certPendientes = (d) =>
      N.retencionesPendientesCertificado(E()).filter((x) => (!d.cliente || x.clienteId === d.cliente) && (!d.facturas || d.facturas.includes(x.facturaId)) && (!d.tipoRet || x.tipo === d.tipoRet) && (!d.periodo || (x.fecha >= d.periodo.desde && x.fecha <= d.periodo.hasta)));
    const tipoRet = (c) => (/rete ?iva|\bde iva\b/.test(c) ? 'iva' : /rete ?ica|\bde ica\b/.test(c) ? 'ica' : /rete ?fuente|\ben la fuente\b|\bde renta\b/.test(c) ? 'renta' : undefined);
    ACC.certificado = {
      n: 'Registrar un certificado de retención',
      ic: '📄',
      tipo: 'retencion.certificada',
      ej: ['Llegó el certificado de reteica de Constructora Andina'],
      iniciar(p) {
        const m = /(?:certificado|numero|no\.?|#)\s*(?:numero|no\.?|#)?\s*([A-Z]{0,5}-?\d[\w-]*)/i.exec(p.raw);
        return { cliente: p.facturas.length ? fac(p.facturas[0]).clienteId : p.clienteId, facturas: p.facturas.length ? p.facturas : undefined, tipoRet: tipoRet(p.c), periodo: p.periodo && p.periodo.desde !== p.periodo.hasta ? p.periodo : undefined, fecha: p.periodo && p.periodo.desde !== p.periodo.hasta ? undefined : p.fecha, numero: m ? m[1] : undefined };
      },
      campos: [
        campoCliente({ preg: '¿De qué cliente es el certificado?', ops: () => [...new Set(N.retencionesPendientesCertificado(E()).map((x) => x.clienteId))].slice(0, 8).map(opCliente) }),
        { k: 'tipoRet', n: 'Tipo', alias: 'tipo', ver: (v) => RET[v], leer: (s) => tipoRet(norma(s)) || (/fuente|renta/.test(norma(s)) ? 'renta' : /iva/.test(norma(s)) ? 'iva' : /ica/.test(norma(s)) ? 'ica' : undefined), req: (d) => new Set(certPendientes(d).map((x) => x.tipo)).size > 1 && !d.todas, preg: '¿Qué retención certifica?', ops: (d) => [...[...new Set(certPendientes(d).map((x) => x.tipo))].map((k) => ({ n: RET[k], valor: k })), { n: 'Todas', poner: { todas: true } }] },
        { k: 'numero', n: 'Número del certificado', alias: 'numero', opcional: true, preg: '¿Qué número tiene el certificado?', leer: leerTexto(60) },
        campoFecha('Fecha de recibo'),
      ],
      armar(d) {
        const l = certPendientes(d);
        if (!l.length) throw sinRemedio(`${nCli(d.cliente)} no tiene retenciones pendientes de certificado con esas condiciones.`);
        return { eventos: l.map((x) => ({ tipo: 'retencion.certificada', datos: { recaudoId: x.recaudoId, retencionId: x.id, fecha: d.fecha, numero: d.numero || '', periodo: d.periodo ? d.periodo.desde.slice(0, 7) : x.fecha.slice(0, 4) } })), filas: [['Cliente', nCli(d.cliente)], ['Certificado', d.numero || 'sin número'], ['Fecha de recibo', bonita(d.fecha)], ['Total certificado', $p(suma(l, (x) => x.valor))]], tabla: { cols: ['Fecha', 'Factura', 'Tipo', { n: 'Valor', der: 1 }], filas: l.map((x) => [bonita(x.fecha), fac(x.facturaId).consecutivo, RET[x.tipo], $p(x.valor)]) }, avisos: l.length > 1 ? ['Marco como certificadas todas las de la tabla. Compruebe que sumen lo que dice el certificado.'] : [], recordar: { clienteId: d.cliente } };
      },
    };

    /* ─────────── Conciliación bancaria ─────────── */
    const parejasBanco = () => N.parejasBanco(E());
    ACC.conciliar = {
      n: 'Conciliar con el banco',
      ic: '🏦',
      tipo: 'banco.conciliado',
      ej: ['Concilia los recaudos con el banco', '(adjunte el extracto CSV con 📎)'],
      iniciar: () => ({}),
      campos: [],
      previo() {
        const x = parejasBanco();
        if (!x.recs.length) return 'No hay recaudos por conciliar.';
        if (!x.movs.length) return `Hay ${plural(x.recs.length, 'recaudo', 'recaudos')} por conciliar, pero no hay movimientos del banco sin cruzar. Adjunte el extracto en CSV con 📎 y los cruzo.`;
        if (!x.seguras.length && x.grupos.length) return `Encontré ${plural(x.grupos.length, 'caso', 'casos')} de varios pagos en una sola consignación, o de un pago que llegó en partes. Confírmelos en Conciliación.`;
        if (!x.seguras.length) return `No encontré parejas seguras (misma cuenta, mismo valor y hasta 5 días de diferencia). ${x.dudosas.length ? `Hay ${plural(x.dudosas.length, 'recaudo', 'recaudos')} con más de una coincidencia: revíselos en Conciliación.` : 'Revise en Conciliación si la cuenta se escribió igual en el extracto y en el recaudo.'}`;
        return null;
      },
      armar() {
        const x = parejasBanco();
        const avisos = [];
        if (x.grupos.length) avisos.push(`${plural(x.grupos.length, 'caso es', 'casos son')} de varios pagos en una consignación, o de un pago en partes: revíselos en Conciliación.`);
        if (x.dudosas.length) avisos.push(`${plural(x.dudosas.length, 'recaudo tiene', 'recaudos tienen')} más de una coincidencia: esos los decide usted en Conciliación.`);
        if (x.sin.length) avisos.push(`${plural(x.sin.length, 'recaudo no aparece', 'recaudos no aparecen')} en el extracto.`);
        return { eventos: x.seguras.map(({ r, c }) => ({ tipo: 'banco.conciliado', datos: { movimientoId: c[0].id, recaudoId: r.id } })), filas: [['Parejas seguras', String(x.seguras.length)], ['Total', $p(suma(x.seguras, (y) => y.r.valor))]], tabla: { cols: ['Recaudo', 'Cliente', 'En el banco', { n: 'Valor', der: 1 }], filas: x.seguras.map(({ r, c }) => [bonita(r.fecha), nCli(r.clienteId), `${bonita(c[0].fecha)} ${c[0].descripcion.slice(0, 28)}`, $p(r.valor)]) }, avisos };
      },
    };
    ACC.extracto = {
      n: 'Importar un extracto',
      tipo: 'banco.movimientos_importados',
      oculta: true,
      iniciar: () => ({}),
      campos: [{ k: 'cuenta', n: 'Cuenta', alias: 'cuenta|banco', req: true, preg: '¿De qué cuenta es este extracto?', pista: 'Escríbala igual que en los recaudos, para poder cruzarlos.', leer: (s) => analizar(s, true).cuenta || leerTexto(80)(s), ops: () => cuentasUsadas().slice(0, 6).map((c) => ({ n: c, valor: c })) }],
      async preparar(d) {
        d.movimientos = await dep.leerExtracto(d.contenido, d.cuenta);
      },
      armar(d) {
        const nuevos = d.movimientos.filter((m) => !E().movimientosBanco[m.id]);
        if (!d.movimientos.length) throw sinRemedio('No encontré créditos en el archivo. Debe tener las columnas fecha; descripción; referencia; valor.');
        if (!nuevos.length) throw sinRemedio('Todos los movimientos de este extracto ya estaban importados.');
        const fs = nuevos.map((m) => m.fecha).sort();
        const om = d.movimientos.omitidas;
        return { eventos: [{ tipo: 'banco.movimientos_importados', datos: { cuenta: d.cuenta, movimientos: d.movimientos } }], filas: [['Archivo', d.nombre], ['Cuenta', d.cuenta], ['Créditos nuevos', `${nuevos.length} por ${$p(suma(nuevos, (m) => m.valor))}`], ['Fechas', `${bonita(fs[0])} a ${bonita(fs[fs.length - 1])}`]], avisos: om ? [`${plural(om, 'renglón no se entendió y queda', 'renglones no se entendieron y quedan')} por fuera: revíselos en el archivo.`] : [] };
      },
      fin: () => (parejasBanco().seguras.length ? [txt(`Encontré ${plural(parejasBanco().seguras.length, 'recaudo que coincide', 'recaudos que coinciden')} con el extracto.`), ops([{ n: '🏦 Conciliarlos', v: 'concilia los recaudos', primaria: true }])] : []),
    };

    /* ─────────── Reversar, reclasificar y períodos (aprobador) ─────────── */
    ACC.reversar = {
      n: 'Reversar un pago',
      ic: '↩️',
      tipo: 'recaudo.reversado',
      ej: ['Reversa el pago de la FE-12 porque rebotó el cheque'],
      iniciar(p) {
        const l = Object.values(E().recaudos).filter((r) => !r.reversado && (!p.clienteId || r.clienteId === p.clienteId) && (!p.facturas.length || r.aplicaciones.some((a) => p.facturas.includes(a.facturaId))) && (!p.monto || r.valor === p.monto) && (!p.referencia || r.referencia === p.referencia));
        const filtrado = p.clienteId || p.facturas.length || p.monto || p.referencia;
        return { recaudo: filtrado && l.length === 1 ? l[0].id : undefined, _candidatos: l.map((r) => r.id), motivo: motivoDe(p.raw) };
      },
      campos: [
        {
          k: 'recaudo', n: 'Pago', alias: 'pago|recaudo', req: true, preg: '¿Cuál pago reverso?', pista: 'Elija uno o escriba su valor.',
          ver: (v) => { const r = E().recaudos[v]; return `${$p(r.valor)} · ${nCli(r.clienteId)} · ${bonita(r.fecha)}`; },
          ops: (d) => (d._candidatos && d._candidatos.length ? d._candidatos : Object.keys(E().recaudos)).map((id) => E().recaudos[id]).filter((r) => r && !r.reversado).sort((a, b) => (a.fecha < b.fecha ? 1 : -1)).slice(0, 8).map((r) => ({ n: `${$p(r.valor)} · ${nCli(r.clienteId)}`, det: `${bonita(r.fecha)} · ${r.cuenta} ${r.referencia}`, valor: r.id })),
          leer: (s) => { const v = leerMonto(s); const l = Object.values(E().recaudos).filter((r) => !r.reversado && r.valor === v); return l.length === 1 ? l[0].id : undefined; },
        },
        { k: 'motivo', n: 'Motivo', alias: 'motivo|razon', libre: true, req: true, preg: '¿Cuál es el motivo? Queda en la bitácora.', leer: leerTexto(300) },
        campoFecha('Fecha de la reversión'),
      ],
      armar(d) {
        const r = E().recaudos[d.recaudo];
        return { eventos: [{ tipo: 'recaudo.reversado', datos: { recaudoId: r.id, motivo: d.motivo, fecha: d.fecha } }], filas: [['Pago', `${$p(r.valor)} del ${bonita(r.fecha)}`], ['Cliente', nCli(r.clienteId)], ['Facturas', r.aplicaciones.map((a) => `${facX(a.facturaId).consecutivo} (${$p(a.valor)})`).join(', ') || 'ninguna'], ['Motivo', d.motivo], ['Fecha', bonita(d.fecha)]], avisos: ['El saldo vuelve a las facturas. El pago original queda visible como reversado y esto no se puede deshacer.'], recordar: { clienteId: r.clienteId } };
      },
    };
    /* ─────────── Anular un registro mal digitado (no es un documento ante la DIAN) ─────────── */
    ACC.anularRegistro = {
      n: 'Anular un registro mal digitado',
      ic: '🧹',
      tipo: 'factura.registro_anulado',
      ej: ['Anula el registro de la factura FE-12 porque el valor quedó mal digitado'],
      iniciar(p) {
        const m = /\bnota(?: credito| debito)?\s+(?:numero |no\.? ?|#)?([a-z]{1,6})?[\s-]?(\d{1,9})\b/.exec(p.t);
        const n = m && Object.values(E().notas).filter((x) => x.numero === m[2] && (!m[1] || norma(x.prefijo) === m[1]));
        const nota = n && n.length === 1 ? n[0].id : undefined;
        return { nota, factura: nota ? E().notas[nota].facturaId : p.facturas[0], motivo: motivoDe(p.raw), _duda: !nota && !p.facturas.length && p.dudaFactura.length ? { factura: p.dudaFactura.map(opFactura) } : undefined };
      },
      campos: [campoFactura(null, { preg: '¿El registro de qué factura anulo?' }), { k: 'motivo', n: 'Motivo', alias: 'motivo|razon', libre: true, req: true, preg: '¿Cuál es el motivo? Queda en la bitácora.', leer: leerTexto(300) }],
      armar(d) {
        const f = fac(d.factura);
        const n = d.nota && E().notas[d.nota];
        if (n) return { eventos: [{ tipo: 'nota.registro_anulado', datos: { notaId: n.id, motivo: d.motivo } }], filas: [['Anular el registro', `Nota ${n.clase === 'credito' ? 'crédito' : 'débito'} ${n.prefijo}${n.numero} por ${$p(n.valor)}`], ['De la factura', `${f.consecutivo} · ${nCli(f.clienteId)}`], ['Motivo', d.motivo]], avisos: ['El saldo de la factura vuelve a como estaba antes de la nota.'], recordar: { facturaId: f.id, clienteId: f.clienteId } };
        return { eventos: [{ tipo: 'factura.registro_anulado', datos: { facturaId: f.id, motivo: d.motivo } }], filas: [['Anular el registro', `Factura ${f.consecutivo}`], ['Cliente', nCli(f.clienteId)], ['Total', $p(f.total)], ['Motivo', d.motivo]], avisos: ['La factura sale de las cuentas y queda visible como «Registro anulado». Esto NO la anula ante la DIAN: es para volverla a registrar bien. Si la venta no va, lo que corresponde es una nota crédito.'], recordar: { clienteId: f.clienteId } };
      },
      fin: () => [txt('El número y el CUFE quedaron libres: facturación ya puede registrarla de nuevo.')],
    };
    ACC.garantia = {
      n: 'Poner la fecha de cobro de una garantía',
      ic: '🛡',
      tipo: 'factura.garantia_liberada',
      ej: ['La garantía de la FE-12 se cobra desde hoy'],
      iniciar: (p) => ({ factura: p.facturas[0], cliente: p.clienteId, fecha: (L.fecha(p.t, hoy(), true) || {}).iso }),
      campos: [campoFactura((f) => tot(f).garantiaPendiente > 0, { preg: '¿La garantía de qué factura?' }), { ...campoFecha('Se cobra desde'), leer: leerFecha(true), def: undefined, req: true, preg: '¿Desde qué fecha se puede cobrar?' }],
      armar(d) {
        const f = fac(d.factura);
        return { eventos: [{ tipo: 'factura.garantia_liberada', datos: { facturaId: f.id, fecha: d.fecha } }], filas: [['Factura', `${f.consecutivo} · ${nCli(f.clienteId)}`], ['Garantía por cobrar', $p(tot(f).garantiaPendiente)], ['Se cobra desde', bonita(d.fecha)]], avisos: d.fecha <= hoy() ? ['Desde esa fecha la garantía cuenta como cartera por cobrar.'] : [], recordar: { facturaId: f.id, clienteId: f.clienteId } };
      },
    };
    ACC.reclasificar = {
      n: 'Cambiar una factura de proyecto',
      ic: '🔀',
      tipo: 'factura.reclasificada',
      ej: ['Pasa la FE-12 al proyecto PRY-02 porque se asignó mal'],
      iniciar: (p) => ({ factura: p.facturas[0], proyecto: p.proyectoId, motivo: motivoDe(p.raw), _duda: !p.facturas.length && p.dudaFactura.length ? { factura: p.dudaFactura.map(opFactura) } : undefined }),
      campos: [
        campoFactura(null, { preg: '¿Qué factura cambio de proyecto?' }),
        { k: 'proyecto', n: 'Proyecto nuevo', alias: 'proyecto', req: true, leer: leerProyecto, ver: nPro, preg: '¿A qué proyecto pasa?', ops: (d) => Object.values(E().proyectos).filter((x) => x.clienteId === fac(d.factura).clienteId && x.id !== fac(d.factura).proyectoId).slice(0, 8).map((x) => opProyecto(x.id)), sinOps: 'Ese cliente no tiene otro proyecto. Hay que crearlo primero.' },
        { k: 'motivo', n: 'Motivo', alias: 'motivo|razon', libre: true, req: true, preg: '¿Cuál es el motivo? Queda en la bitácora.', leer: leerTexto(300) },
      ],
      armar: (d) => ({ eventos: [{ tipo: 'factura.reclasificada', datos: { facturaId: d.factura, proyectoId: d.proyecto, motivo: d.motivo } }], filas: [['Factura', `${fac(d.factura).consecutivo} · ${nCli(fac(d.factura).clienteId)}`], ['Pasa de', nPro(fac(d.factura).proyectoId)], ['A', nPro(d.proyecto)], ['Motivo', d.motivo]], avisos: [], recordar: { facturaId: d.factura } }),
    };
    const campoMes = { k: 'mes', n: 'Mes', alias: 'mes|periodo', req: true, preg: '¿Qué mes?', leer: (s) => { const p = L.periodo(s, hoy()) || L.periodo('de ' + s, hoy()); return p ? p.desde.slice(0, 7) : /^\d{4}-\d{2}$/.test(s.trim()) ? s.trim() : undefined; }, ver: (v) => `${L.MESES[Number(v.slice(5)) - 1]} de ${v.slice(0, 4)}` };
    const mesDe = (p) => (p.periodo && p.periodo.desde.slice(0, 7) === p.periodo.hasta.slice(0, 7) ? p.periodo.desde.slice(0, 7) : undefined);
    ACC.cerrar = {
      n: 'Cerrar un mes',
      ic: '🔒',
      tipo: 'periodo.cerrado',
      ej: ['Cierra el mes de noviembre'],
      iniciar: (p) => ({ mes: mesDe(p) }),
      campos: [campoMes],
      armar(d) {
        const sinConc = Object.values(E().recaudos).filter((r) => !r.reversado && !r.conciliado && r.valor > 0 && r.fecha.startsWith(d.mes)).length;
        const avisos = ['Con el mes cerrado nadie registra ni reversa movimientos de esas fechas. Un aprobador puede reabrirlo.'];
        if (sinConc) avisos.push(`Ese mes tiene ${plural(sinConc, 'recaudo', 'recaudos')} sin conciliar con el banco.`);
        if (d.mes >= hoy().slice(0, 7)) avisos.push('Ese mes todavía no ha terminado.');
        return { eventos: [{ tipo: 'periodo.cerrado', datos: { periodo: d.mes } }], filas: [['Cerrar', campoMes.ver(d.mes)]], avisos };
      },
    };
    ACC.reabrir = {
      n: 'Reabrir un mes',
      ic: '🔓',
      tipo: 'periodo.reabierto',
      ej: ['Reabre noviembre para corregir un pago'],
      iniciar: (p) => ({ mes: mesDe(p), motivo: motivoDe(p.raw) }),
      campos: [{ ...campoMes, ops: () => Object.keys(E().periodosCerrados).sort().reverse().slice(0, 6).map((m) => ({ n: campoMes.ver(m), valor: m })) }, { k: 'motivo', n: 'Motivo', alias: 'motivo', libre: true, req: true, preg: '¿Por qué se reabre? Queda en la bitácora.', leer: leerTexto(300) }],
      armar: (d) => ({ eventos: [{ tipo: 'periodo.reabierto', datos: { periodo: d.mes, motivo: d.motivo } }], filas: [['Reabrir', campoMes.ver(d.mes)], ['Motivo', d.motivo]], avisos: [] }),
    };

    /* ─────────── Clientes ─────────── */
    const leerRetiene = (c) => {
      if (/\b(no retiene|no es agente|ninguna|sin retenciones|no practica|nada)\b/.test(c)) return { renta: false, iva: false, ica: false };
      if (!/\b(retien|reten|agente|gran contribuyente|autorretenedor|todas|fuente|rete)/.test(c)) return undefined;
      if (/\btodas|las tres|gran contribuyente\b/.test(c)) return { renta: true, iva: true, ica: true };
      const r = { renta: /renta|fuente/.test(c), iva: /iva/.test(c), ica: /\bica|reteica/.test(c) };
      return r.renta || r.iva || r.ica ? r : undefined;
    };
    const verRetiene = (v) => [v.renta && 'renta', v.iva && 'IVA', v.ica && 'ICA'].filter(Boolean).join(', ') || 'ninguna';
    const camposContacto = [
      { k: 'municipio', n: 'Municipio', alias: 'municipio|ciudad', leer: leerTexto(80), def: () => 'Bogotá D.C.' },
      { k: 'direccion', n: 'Dirección', alias: 'direccion', leer: leerTexto(200) },
      { k: 'correo', n: 'Correo de cobro', alias: 'correo|email', leer: (s) => analizar(s, true).correo },
      { k: 'telefono', n: 'Teléfono', alias: 'telefono|celular', leer: (s) => (/(\+?\d[\d -]{5,14}\d)/.exec(s) || [])[1] },
      { k: 'contacto', n: 'Contacto', alias: 'contacto', leer: leerTexto(120) },
    ];
    ACC.cliente = {
      n: 'Crear un cliente',
      ic: '🏢',
      tipo: 'cliente.registrado',
      ej: ['Crea el cliente Constructora Andina S.A.S. con NIT 901234567, plazo 45 días'],
      iniciar(p) {
        let nombre = tras(p.raw, '(?:nuevo cliente|cliente nuevo|cliente|raz[oó]n social)');
        if (nombre && /^(nuevo|nueva|con|de|por|para|al?|en)$/i.test(nombre)) nombre = undefined;
        return { nombre, doc: p.doc, plazo: p.plazo, retiene: leerRetiene(p.c.replace(norma(nombre || ''), ' ')), correo: p.correo, telefono: p.telefono, municipio: tras(p.raw, 'municipio(?: de)?|ciudad(?: de)?'), direccion: tras(p.raw, 'direcci[oó]n'), contacto: tras(p.raw, 'contacto'), gran: /gran empresa/.test(p.c) || undefined };
      },
      campos: [
        { k: 'nombre', n: 'Razón social', alias: 'nombre|razon social', libre: true, req: true, preg: '¿Cómo se llama el cliente? (razón social)', leer: leerTexto(200) },
        { k: 'doc', n: 'Documento', alias: 'nit|cedula|documento', req: true, preg: '¿Cuál es su NIT? Si es persona natural, dígame «cédula» y el número.', pista: 'El dígito de verificación lo calculo yo.', ver: (v) => `${v.tipo} ${v.numero}${v.tipo === 'NIT' ? '-' + N.digitoVerificacion(v.numero) : ''}`, leer: (s) => { const p = analizar(s, true); if (p.doc) return p.doc; const m = /(\d[\d.]{4,14}\d)(?:\s*-\s*(\d))?/.exec(s); return m ? { tipo: 'NIT', numero: N.limpiarNit(m[1]), dv: m[2] === undefined ? null : Number(m[2]) } : undefined; } },
        { k: 'retiene', n: 'Retiene', alias: 'retiene|retenciones', req: true, preg: '¿Qué retenciones practica al pagarle? De esto depende el neto que calculo.', ver: verRetiene, leer: (s) => leerRetiene(norma(s) + (/renta|iva|ica\b/.test(norma(s)) ? ' retiene' : '')), ops: () => [{ n: 'Ninguna', valor: { renta: false, iva: false, ica: false } }, { n: 'Renta (en la fuente)', valor: { renta: true, iva: false, ica: false } }, { n: 'Renta e ICA', valor: { renta: true, iva: false, ica: true } }, { n: 'Renta, IVA e ICA', valor: { renta: true, iva: true, ica: true } }] },
        { k: 'plazo', n: 'Plazo de pago', alias: 'plazo', leer: (s) => { const m = /\d+/.exec(L.numerosATexto(s)); return m ? Number(m[0]) : undefined; }, def: () => 30, ver: (v) => `${v} días` },
        ...camposContacto,
      ],
      armar(d) {
        if (d.doc.tipo === 'NIT' && d.doc.dv !== null && d.doc.dv !== N.digitoVerificacion(d.doc.numero)) throw new N.ErrorNegocio(`El dígito de verificación del NIT ${d.doc.numero} es ${N.digitoVerificacion(d.doc.numero)}, no ${d.doc.dv}. Revise el número y dígame «el NIT es…».`);
        const id = N.nuevoId('cli');
        const parecido = L.entidades(d.nombre, Object.values(E().clientes), (c) => c.razonSocial, null, null).filter((x) => x.s >= 0.8)[0];
        return {
          eventos: [{ tipo: 'cliente.registrado', datos: { id, tipoDocumento: d.doc.tipo, documento: d.doc.numero, dv: d.doc.tipo === 'NIT' ? N.digitoVerificacion(d.doc.numero) : undefined, razonSocial: d.nombre, municipio: d.municipio, direccion: d.direccion || '', plazoDias: d.plazo, retieneRenta: d.retiene.renta, retieneIva: d.retiene.iva, retieneIca: d.retiene.ica, granEmpresa: !!d.gran, contactos: d.correo || d.telefono || d.contacto ? [{ nombre: d.contacto || '', correo: d.correo || '', telefono: d.telefono || '' }] : [] } }],
          filas: [['Cliente', d.nombre], ['Documento', this.campos[1].ver(d.doc)], ['Retiene', verRetiene(d.retiene)], ['Plazo de pago', `${d.plazo} días`], ['Municipio', d.municipio], ...(d.direccion ? [['Dirección', d.direccion]] : []), ...(d.correo || d.telefono || d.contacto ? [['Contacto', [d.contacto, d.correo, d.telefono].filter(Boolean).join(' · ')]] : [])],
          avisos: parecido ? [`Ya existe un cliente parecido: ${parecido.x.razonSocial} (${parecido.x.documento}).`] : [],
          recordar: { clienteId: id },
        };
      },
      fin: () => (puede('proyecto.registrado') ? [ops([{ n: '📁 Crearle un proyecto', v: 'crea un proyecto para ese cliente' }])] : []),
    };
    ACC.clienteEditar = {
      n: 'Actualizar un cliente',
      ic: '✏️',
      tipo: 'cliente.actualizado',
      ej: ['Cambia el plazo de Constructora Andina a 60 días', 'Constructora Andina ahora retiene ICA'],
      iniciar(p) {
        const c = p.c;
        const d = { cliente: p.clienteId, cambios: {} };
        if (p.dudaCliente && p.dudaCliente.length > 1) d._duda = { cliente: p.dudaCliente.map(opCliente) };
        const x = d.cambios;
        let m;
        if (p.plazo !== undefined) x.plazoDias = p.plazo;
        else if (/plazo/.test(c) && (m = /\b(\d{1,3})\b(?! ?%)/.exec(p.libre))) x.plazoDias = Number(m[1]);
        if (p.correo) x.correo = p.correo;
        if (p.telefono) x.telefono = p.telefono;
        const dir = tras(p.raw, 'direcci[oó]n(?: de .+? (?:a|por|es))?');
        if (dir && /direccion/.test(c) && /\d/.test(dir)) x.direccion = dir;
        if (/\b(inactiva|desactiva|inactivo)/.test(c)) x.activo = false;
        else if (/\b(reactiva|activa)\b/.test(c)) x.activo = true;
        if (/gran empresa/.test(c)) x.granEmpresa = !/\bno (es|sea)\b/.test(c);
        if (/\b(retiene|retencion|agente|retenedor)/.test(c)) {
          const no = /\b(no|ya no|deja de|dejo de)\b.*\b(retiene|retener|agente|practica)/.test(c);
          const todas = /\btodas\b|gran contribuyente/.test(c);
          if (todas || /renta|fuente/.test(c)) x.retieneRenta = !no;
          if (todas || /\biva\b|reteiva/.test(c)) x.retieneIva = !no;
          if (todas || /\bica\b|reteica/.test(c)) x.retieneIca = !no;
          if (no && !Object.keys(x).some((k) => k.startsWith('retiene'))) Object.assign(x, { retieneRenta: false, retieneIva: false, retieneIca: false });
        }
        if (!Object.keys(x).length) delete d.cambios;
        return d;
      },
      campos: [
        campoCliente({ preg: '¿Qué cliente actualizo?' }),
        { k: 'cambios', n: 'Cambios', req: true, preg: '¿Qué le cambio? Por ejemplo: «plazo 60 días», «correo pagos@…», «retiene ICA».', pista: 'Puedo cambiar plazo, correo, teléfono, dirección, retenciones y si está activo. El nombre se cambia en el formulario.', ops: (d) => [{ n: 'Abrir su formulario', app: { abrir: 'cliente', id: d.cliente }, cierra: true }], leer: (s) => ACC.clienteEditar.iniciar(analizar(s, true)).cambios },
      ],
      ajustar(d, cambio, antes) {
        if (cambio.cambios && antes.cambios) d.cambios = { ...antes.cambios, ...d.cambios };
      },
      armar(d) {
        const c = cli(d.cliente);
        const { correo, telefono, ...x } = d.cambios;
        if (correo || telefono) {
          const [p0 = { nombre: '', correo: '', telefono: '' }, ...resto] = c.contactos;
          x.contactos = [{ ...p0, ...(correo ? { correo } : {}), ...(telefono ? { telefono } : {}) }, ...resto];
        }
        const si = (b) => (b ? 'sí' : 'no');
        const R = { plazoDias: ['Plazo', (v) => `${v} días`], retieneRenta: ['Retiene renta', si], retieneIva: ['Retiene IVA', si], retieneIca: ['Retiene ICA', si], granEmpresa: ['Gran empresa', si], activo: ['Activo', si], direccion: ['Dirección', (v) => v || '—'] };
        const filas = Object.keys(d.cambios).filter((k) => R[k]).map((k) => [R[k][0], `${R[k][1](c[k])} → ${R[k][1](d.cambios[k])}`]);
        if (correo) filas.push(['Correo', `${(c.contactos[0] && c.contactos[0].correo) || '—'} → ${correo}`]);
        if (telefono) filas.push(['Teléfono', `${(c.contactos[0] && c.contactos[0].telefono) || '—'} → ${telefono}`]);
        return { eventos: [{ tipo: 'cliente.actualizado', datos: { id: c.id, ...x } }], filas: [['Cliente', c.razonSocial], ...filas], avisos: Object.keys(d.cambios).some((k) => k.startsWith('retiene')) ? ['Las facturas ya registradas conservan sus retenciones esperadas.'] : [], recordar: { clienteId: c.id } };
      },
    };

    /* ─────────── Proyectos ─────────── */
    ACC.proyecto = {
      n: 'Crear un proyecto',
      ic: '📁',
      tipo: 'proyecto.registrado',
      ej: ['Crea el proyecto Torre Norte para Constructora Andina por 500 millones, garantía del 5 %'],
      iniciar(p) {
        const cod = /c[oó]digo\s*(?:es|:)?\s*([\w-]{2,30})/i.exec(p.raw) || /\bproyecto\s+(?:nuevo\s+)?([A-Z]{2,8}-?\d{1,6})\b/.exec(p.raw);
        let nombre = tras(p.raw.replace(cod ? cod[0] : '\u0000', 'proyecto'), '(?:nuevo proyecto|proyecto nuevo|proyecto|obra)(?: de nombre)?');
        if (nombre && /^(nuevo|nueva|con|de|para|por|a|en|un|una|ese cliente|este cliente)\b/i.test(nombre) && nombre.split(' ').length < 3) nombre = undefined;
        return { nombre, codigo: cod ? cod[1].toUpperCase() : undefined, cliente: p.clienteId || (/\b(ese|este|mismo) cliente\b/.test(p.c) ? rec.clienteId : undefined), valor: p.monto, garantia: p.garantiaPpm, contrato: tras(p.raw, 'contrato(?: n[uú]mero| no\\.?)?'), _duda: !p.clienteId && p.dudaCliente && p.dudaCliente.length > 1 ? { cliente: p.dudaCliente.map(opCliente) } : undefined };
      },
      campos: [
        { k: 'nombre', n: 'Nombre', alias: 'nombre', libre: true, req: true, preg: '¿Cómo se llama el proyecto?', leer: leerTexto(200) },
        campoCliente({ preg: '¿Para qué cliente es?' }),
        { k: 'codigo', n: 'Código', alias: 'codigo', libre: true, req: true, preg: '¿Qué código le pongo?', ops: () => [{ n: codigoSugerido(), valor: codigoSugerido() }], leer: (s) => (/^\S{2,30}$/.test(s.trim()) ? s.trim().toUpperCase() : undefined), pista: 'Una sola palabra, por ejemplo PRY-003.' },
        { k: 'valor', n: 'Valor contratado', alias: 'valor|contratado', opcional: true, preg: '¿Cuál es el valor contratado? Sirve para saber cuánto falta por facturar.', leer: leerMonto, ver: $p, ops: () => [{ n: 'Sin definir', salta: true }], preguntaUna: true },
        { k: 'garantia', n: 'Retención de garantía', alias: 'garantia', leer: (s) => { const m = /\d+(?:[.,]\d+)?/.exec(s); return m ? N.aPpm(m[0].replace('.', ',')) : undefined; }, ver: N.formatoTarifa },
        { k: 'contrato', n: 'Contrato', alias: 'contrato', leer: leerTexto(80) },
      ],
      armar(d) {
        const id = N.nuevoId('pro');
        return { eventos: [{ tipo: 'proyecto.registrado', datos: { id, codigo: d.codigo, nombre: d.nombre, clienteId: d.cliente, empresaId: '', contrato: d.contrato || '', valorContratado: d.valor || 0, garantiaPpm: d.garantia || 0, conceptoRetencion: '', centroCosto: '', fechaInicio: '', fechaFin: '' } }], filas: [['Proyecto', `${d.codigo} · ${d.nombre}`], ['Cliente', nCli(d.cliente)], ['Valor contratado', d.valor ? $p(d.valor) : 'sin definir'], ['Garantía', d.garantia ? N.formatoTarifa(d.garantia) : 'no'], ...(d.contrato ? [['Contrato', d.contrato]] : [])], avisos: [], recordar: { proyectoId: id, clienteId: d.cliente } };
      },
    };
    const ESTADOS_P = { activo: /\b(activo|activa|activalo|reactiva\w*|reanuda\w*)\b/, suspendido: /\bsuspend/, terminado: /\b(termin|finaliz)/, liquidado: /\bliquid/ };
    ACC.proyectoEditar = {
      n: 'Actualizar un proyecto',
      ic: '✏️',
      tipo: 'proyecto.actualizado',
      ej: ['Marca el proyecto PRY-01 como terminado', 'El valor contratado de PRY-01 ahora es 600 millones'],
      iniciar(p) {
        const x = {};
        for (const [k, re] of Object.entries(ESTADOS_P)) if (re.test(p.c)) x.estado = k;
        if (p.garantiaPpm !== undefined) x.garantiaPpm = p.garantiaPpm;
        if (p.monto && /\b(valor|contrat|vale|presupuesto)/.test(p.c)) x.valorContratado = p.monto;
        const con = tras(p.raw, 'n[uú]mero de contrato|contrato n[uú]mero');
        if (con) x.contrato = con;
        return { proyecto: p.proyectoId, cambios: Object.keys(x).length ? x : undefined, _duda: p.dudaProyecto ? { proyecto: p.dudaProyecto.map(opProyecto) } : undefined };
      },
      campos: [
        { k: 'proyecto', n: 'Proyecto', alias: 'proyecto', req: true, leer: leerProyecto, ver: nPro, preg: '¿Qué proyecto actualizo?', ops: () => Object.keys(E().proyectos).slice(-8).map(opProyecto) },
        { k: 'cambios', n: 'Cambios', req: true, preg: '¿Qué le cambio? Por ejemplo: «terminado», «valor 600 millones», «garantía 5 %».', ops: (d) => [{ n: 'Abrir su formulario', app: { abrir: 'proyecto', id: d.proyecto }, cierra: true }], leer: (s) => ACC.proyectoEditar.iniciar(analizar(/\d/.test(s) ? 'valor ' + s : s, true)).cambios },
      ],
      armar(d) {
        const x = pro(d.proyecto);
        const R = { estado: ['Estado', (v) => v], valorContratado: ['Valor contratado', $p], garantiaPpm: ['Garantía', N.formatoTarifa], contrato: ['Contrato', (v) => v || '—'] };
        const cobrar = N.resumenProyectos(E(), { clienteId: x.clienteId }).find((r) => r.proyectoId === x.id).porCobrar;
        return { eventos: [{ tipo: 'proyecto.actualizado', datos: { id: x.id, ...d.cambios } }], filas: [['Proyecto', nPro(x.id)], ...Object.keys(d.cambios).map((k) => [R[k][0], `${R[k][1](x[k])} → ${R[k][1](d.cambios[k])}`])], avisos: /terminado|liquidado/.test(d.cambios.estado || '') && cobrar ? [`Este proyecto todavía tiene ${$p(cobrar)} por cobrar.`] : [], recordar: { proyectoId: x.id, clienteId: x.clienteId } };
      },
    };

    /* ─────────── Configuración ─────────── */
    ACC.empresa = {
      n: 'Registrar la empresa que factura',
      ic: '🏛️',
      tipo: 'empresa.registrada',
      ej: ['Registra la empresa Arken Proyectos S.A.S. con NIT 900123456, ICA 9,66 por mil'],
      iniciar: (p) => ({ nombre: tras(p.raw, 'empresa(?: emisora| nueva)?'), doc: p.doc, ica: p.porMil, regimen: /regimen simple/.test(p.c) ? 'Régimen simple' : undefined }),
      campos: [
        { ...ACC.cliente.campos[0], preg: '¿Cuál es la razón social de la empresa que factura?' },
        { ...ACC.cliente.campos[1], preg: '¿Cuál es su NIT?' },
        { k: 'ica', n: 'Tarifa de ICA', alias: 'ica|tarifa', req: true, preg: '¿Cuál es su tarifa de ICA, en por mil? Por ejemplo 9,66.', ver: (v) => (v ? `${String(v / 1000).replace('.', ',')} por mil` : 'sin definir'), leer: (s) => { const m = /\d+(?:[.,]\d+)?/.exec(s); return m ? N.aPpm(m[0].replace('.', ','), 'pormil') : undefined; }, ops: () => [{ n: 'No la sé todavía', valor: 0 }] },
        { k: 'concepto', n: 'Retención en la fuente usual', alias: 'retencion|concepto', req: true, preg: '¿Qué concepto de retención en la fuente le aplican normalmente?', ver: (v) => v, ops: () => N.conceptosVigentes(E(), hoy()).map((c) => ({ n: c.nombre, det: N.formatoTarifa(c.ppm), valor: c.codigo })), leer: (s) => { const c = L.entidades(s, N.conceptosVigentes(E(), hoy()), (y) => y.nombre, (y) => [y.codigo])[0]; return c ? c.x.codigo : undefined; } },
        { k: 'municipio', n: 'Municipio', alias: 'municipio|ciudad', leer: leerTexto(80), def: () => 'Bogotá D.C.' },
        { k: 'regimen', n: 'Régimen', alias: 'regimen', leer: (s) => (/simple/.test(norma(s)) ? 'Régimen simple' : /responsable|comun|ordinario/.test(norma(s)) ? 'Responsable de IVA' : undefined), def: () => 'Responsable de IVA', ver: (v) => v },
      ],
      armar: (d) => ({ eventos: [{ tipo: 'empresa.registrada', datos: { id: N.nuevoId('emp'), nit: d.doc.numero, dv: d.doc.dv ?? N.digitoVerificacion(d.doc.numero), razonSocial: d.nombre, regimen: d.regimen, responsabilidades: '', ciiu: '', municipio: d.municipio, icaPpm: d.ica, conceptoRetencion: d.concepto, declarante: true } }], filas: [['Empresa', d.nombre], ['NIT', `${d.doc.numero}-${N.digitoVerificacion(d.doc.numero)}`], ['Municipio', d.municipio], ['Tarifa ICA', d.ica ? `${String(d.ica / 1000).replace('.', ',')} por mil` : 'sin definir'], ['Retención usual', d.concepto], ['Régimen', d.regimen]], avisos: d.regimen === 'Régimen simple' ? ['A una empresa del régimen simple no se le retiene renta ni ICA.'] : ['Si es del régimen simple, dígame «el régimen es simple»: cambia las retenciones.'] }),
    };
    ACC.resolucion = {
      n: 'Registrar una resolución de facturación',
      ic: '📜',
      tipo: 'resolucion.registrada',
      ej: ['Registra la resolución 18764000001234 prefijo FE del 1 al 1000'],
      previo: () => (Object.keys(E().empresas).length ? null : 'Primero hay que registrar la empresa que factura.'),
      iniciar(p) {
        const n = /resoluci[oó]n\s*(?:dian\s*)?(?:n[uú]mero|no\.?|#)?\s*(\d{6,20})/i.exec(p.raw);
        const pre = /prefijo\s*(?:es|:)?\s*([a-z]{1,4}\d?)\b/i.exec(p.raw);
        const r = /\b(?:del?|desde(?: el)?|rango)\s*(\d{1,10})\s*(?:al?|hasta(?: el)?|-)\s*(?:la |el )?(\d{1,10})\b/.exec(p.t);
        const es = Object.keys(E().empresas);
        return { empresa: es.length === 1 ? es[0] : undefined, numero: n ? n[1] : undefined, prefijo: pre ? pre[1].toUpperCase() : /sin prefijo/.test(p.c) ? '' : undefined, rango: r ? { desde: Number(r[1]), hasta: Number(r[2]) } : undefined };
      },
      campos: [
        { k: 'empresa', n: 'Empresa', req: true, preg: '¿De qué empresa?', ver: (v) => E().empresas[v].razonSocial, ops: () => Object.values(E().empresas).map((x) => ({ n: x.razonSocial, valor: x.id })), leer: (s) => { const x = L.claro(L.entidades(s, Object.values(E().empresas), (y) => y.razonSocial)); return x ? x.id : undefined; } },
        { k: 'numero', n: 'Número', alias: 'numero', req: true, preg: '¿Qué número tiene la resolución? Está en el formulario 1876 de la DIAN.', leer: (s) => (/\d{4,20}/.exec(s) || [])[0] },
        { k: 'prefijo', n: 'Prefijo', alias: 'prefijo', req: true, preg: '¿Qué prefijo usa?', ops: () => [{ n: 'Sin prefijo', valor: '' }], ver: (v) => v || 'sin prefijo', leer: (s) => { const m = /\b([a-z]{1,4}\d?)\s*$/i.exec(s.trim()); return /sin prefijo|ninguno/.test(norma(s)) ? '' : m ? m[1].toUpperCase() : undefined; } },
        { k: 'rango', n: 'Rango', alias: 'rango|numeracion', req: true, preg: '¿Qué numeración autoriza? Por ejemplo «del 1 al 5000».', ver: (v) => `${v.desde} al ${v.hasta}`, leer: (s) => { const m = /(\d[\d.]*)\D+(\d[\d.]*)/.exec(L.numerosATexto(s)); return m ? { desde: L.cifra(m[1]), hasta: L.cifra(m[2]) } : undefined; } },
        { k: 'desde', n: 'Vigente desde', alias: 'desde|inicio', req: true, preg: '¿Desde qué fecha está vigente?', leer: leerFecha(false), ver: bonita },
        { k: 'hasta', n: 'Vigente hasta', alias: 'hasta|vencimiento', req: true, preg: '¿Hasta qué fecha?', leer: leerFecha(true), ver: bonita },
      ],
      armar: (d) => ({ eventos: [{ tipo: 'resolucion.registrada', datos: { id: N.nuevoId('res'), empresaId: d.empresa, numero: d.numero, fecha: d.desde, prefijo: d.prefijo, desde: d.rango.desde, hasta: d.rango.hasta, vigenciaDesde: d.desde, vigenciaHasta: d.hasta } }], filas: [['Empresa', E().empresas[d.empresa].razonSocial], ['Resolución', d.numero], ['Prefijo', d.prefijo || 'sin prefijo'], ['Numeración', `${d.rango.desde} al ${d.rango.hasta}`], ['Vigencia', `${bonita(d.desde)} a ${bonita(d.hasta)}`]], avisos: [] }),
    };
    ACC.uvt = {
      n: 'Registrar el valor de la UVT',
      ic: '📐',
      tipo: 'parametro.registrado',
      ej: ['Registra la UVT de 2027'],
      iniciar(p) {
        const a = /\b(20\d{2})\b/.exec(p.t);
        const v = p.montos.filter((m) => !a || m.v !== Number(a[1]) * 100)[0];
        return { anio: a ? Number(a[1]) : undefined, valor: v ? v.v : undefined, fuente: tras(p.raw, 'fuente') };
      },
      campos: [
        { k: 'anio', n: 'Año', alias: 'ano', req: true, preg: '¿De qué año?', leer: (s) => { const m = /\b20\d{2}\b/.exec(s); return m ? Number(m[0]) : undefined; } },
        { k: 'valor', n: 'Valor', alias: 'valor', req: true, preg: '¿Cuánto vale la UVT ese año?', leer: leerMonto, ver: $p },
        { k: 'fuente', n: 'Resolución DIAN', alias: 'resolucion|fuente', libre: true, req: true, preg: '¿Qué resolución de la DIAN la fija?', leer: leerTexto(200) },
      ],
      armar: (d) => ({ eventos: [{ tipo: 'parametro.registrado', datos: { clase: 'uvt', anio: d.anio, valor: d.valor, fuente: d.fuente } }], filas: [['UVT', String(d.anio)], ['Valor', $p(d.valor)], ['Fuente', d.fuente]], avisos: E().parametros.uvt.some((u) => u.anio === d.anio) ? [`Reemplaza el valor actual de ${d.anio}: ${$p(E().parametros.uvt.find((u) => u.anio === d.anio).valor)}.`] : [] }),
    };

    /* ═══════════ Conversación para completar una acción ═══════════ */
    const pedirCambio = (c) => preguntar({ ...c, preg: c.preg || `¿Cuál es el valor nuevo para «${c.n}»?` });
    for (const [k, a] of Object.entries(ACC)) a.k = k;
    const val = (x, ...a) => (typeof x === 'function' ? x(...a) : x);

    function quienPuede(tipo) {
      const l = Object.values(E().usuarios).filter((u) => u.activo && N.puede(u, tipo));
      const roles = N.PERMISOS[tipo].filter((r) => r !== '*').map((r) => N.ROLES[r]);
      return `Eso lo hace el rol ${roles.join(' o ')}. ${l.length ? `Aquí lo tiene ${l.slice(0, 4).map((u) => u.nombre).join(', ')}.` : 'Todavía no hay un usuario con ese rol: lo crea el administrador en Configuración › Usuarios.'}`;
    }

    const quienRol = (r) => {
      const l = Object.values(E().usuarios).filter((u) => u.activo && u.roles.includes(r) && u.id !== yo().id);
      return l.length ? `Puede hacerlo ${l.slice(0, 4).map((u) => u.nombre).join(' o ')}.` : `Todavía no hay otro usuario con el rol ${N.ROLES[r]}.`;
    };
    /** Un nombre propio que se escribió y no existe: «un pago de Acme». */
    function desconocido(p) {
      if (p.clienteId || p.proyectoId || (p.dudaCliente || []).length || p.dudaProyecto || p.empresaId) return null;
      const m = /\b(?:cliente|debe|a|de|del|al|para)\s+([A-ZÁÉÍÓÚÑ][\wáéíóúñ&.]+(?:\s+(?:(?:de|del|la|y)\s+)?[A-ZÁÉÍÓÚÑ][\wáéíóúñ&.]+)*)/.exec(p.raw);
      return m && !L.palabras(m[1]).every((w) => CONOCIDAS.has(w) || EN_VOCAB.has(corregirPalabra(w)) || L.VACIAS.has(w) || /\d/.test(w)) && !new RegExp(BANCOS).test(norma(m[1])) ? m[1] : null;
    }
    async function empezar(k, p, dato) {
      const a = ACC[k];
      if (!puede(a.tipo)) return [txt(`Con su usuario no puedo ${a.n.charAt(0).toLowerCase() + a.n.slice(1)}. ${quienPuede(a.tipo)}`, 'aviso')];
      const antes = a.previo ? a.previo() : null;
      if (antes) return [txt(antes, 'aviso'), ...(k === 'factura' ? [ops([{ n: 'Abrir Configuración', app: { ir: 'configuracion' } }])] : [])];
      const d = { ...limpio(a.iniciar(p)), ...(dato || {}) };
      const no = a.antes ? a.antes(d) : null;
      if (no) return no;
      if (p.fechaMala && d.fecha === undefined && a.campos.some((c) => c.k === 'fecha')) d._fechaMala = p.fechaMala;
      ctx = { a, k, d, texto: p.raw, saltados: new Set(), pide: null };
      const out = [];
      const raro = /^(recaudo|factura|proyecto|clienteEditar|certificado)$/.test(k) && !d.cliente && !(d.facturas || []).length ? desconocido(p) : null;
      if (raro) out.push(txt(`No encontré a «${raro}» entre los clientes.${puede('cliente.registrado') ? ' Si es nuevo, primero dígame «crea un cliente».' : ''}`, 'aviso'));
      if (d._nota) out.push(txt(d._nota, 'aviso'));
      return [...out, ...(await avanzar())];
    }
    const sinRemedio = (m) => Object.assign(new N.ErrorNegocio(m), { final: true });
    const limpio = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

    function preguntar(c) {
      ctx.pide = c.k;
      const d = ctx.d;
      const duda = d._duda && d._duda[c.k];
      if (duda) delete d._duda[c.k];
      const lista = duda || (c.ops ? c.ops(d) : []);
      if (!lista.length && c.sinOps) {
        ctx = null;
        return [txt(c.sinOps, 'aviso')];
      }
      const out = [txt(duda ? `Encontré varias opciones para «${c.n}». ¿Cuál es?` : val(c.preg, d))];
      if (lista.length) out.push(ops(lista.map((o) => ({ ...o, campo: c.k }))));
      return out;
    }

    async function avanzar() {
      const { a, d } = ctx;
      const no = a.antes ? a.antes(d) : null;
      if (no) {
        ctx = null;
        return no;
      }
      for (const c of a.campos) {
        if (c.k === 'fecha' && d._fechaMala && d.fecha === undefined) {
          const mala = d._fechaMala;
          delete d._fechaMala;
          return [txt(`El «${mala}» no existe en el calendario.`, 'aviso'), ...preguntar({ ...c, preg: c.preg || '¿De qué fecha es?' })];
        }
        if (d._duda && d._duda[c.k] && d[c.k] === undefined) return preguntar(c);
        if (d[c.k] === undefined && c.def && !ctx.saltados.has(c.k)) {
          const v = c.def(d);
          if (v !== undefined) d[c.k] = v;
        }
        if (d[c.k] !== undefined) continue;
        if (val(c.req, d) || (c.preguntaUna && !ctx.saltados.has(c.k))) {
          if (c.vacio && c.ops && !c.ops(d).length) {
            const otro = c.vacio(d);
            if (otro) return preguntar(a.campos.find((x) => x.k === otro.k));
          }
          return preguntar(c);
        }
      }
      return resumir();
    }

    /** Prueba los eventos, en orden, sobre una copia: los errores salen antes de confirmar. */
    function simular(eventos) {
      const copia = N.clonarEstado(E());
      for (const ev of eventos) N.aplicar(copia, { seq: copia.seq + 1, id: 'prueba', tipo: ev.tipo, fecha: hoy() + 'T23:00:00.000Z', usuario: yo().id, datos: { ...JSON.parse(JSON.stringify(ev.datos)), esquema: N.VERSION_ESQUEMA } });
    }

    async function resumir() {
      const { a, d } = ctx;
      let r;
      try {
        if (a.preparar) await a.preparar(d);
        r = a.armar(d);
        try {
          simular(r.eventos);
        } catch (e) {
          if (e.codigo !== 'repetido') throw e;
          // Puede ser el mismo pago dos veces: lo decide el usuario, con el aviso a la vista
          for (const ev of r.eventos) if (ev.tipo === 'recaudo.registrado') ev.datos.confirmaRepetido = true;
          r.repetido = true;
          r.avisos = [e.message.replace(/ Si es otro pago distinto.*$/, '') + ' Confirme solo si de verdad son dos pagos distintos.', ...(r.avisos || [])];
          simular(r.eventos);
        }
      } catch (e) {
        ctx.pide = 'modificar';
        if (!(e instanceof N.ErrorNegocio) && e.name !== 'ErrorNegocio') throw e;
        if (e.final) {
          ctx = null;
          return [txt(e.message, 'aviso'), ...(await siguiente())];
        }
        if (e.codigo === 'permiso' && /aprobador|facturación/.test(e.message)) {
          ctx = null;
          return [txt(`${e.message} ${quienRol(/registra facturación|las registra fact/.test(e.message) ? 'facturacion' : 'aprobador')}`, 'aviso'), ...(await siguiente())];
        }
        const previo = e.codigo === 'orden_radian' && EVENTOS_RADIAN.find((x) => e.message.includes(`«${x[1]}»`));
        if (previo) {
          const f = fac(d.factura).consecutivo;
          ctx = null;
          return [txt(`${e.message}`, 'aviso'), ops([{ n: `📬 Registrar «${previo[1]}»`, v: `registra ${previo[1].toLowerCase()} de la factura ${f}` }])];
        }
        const eds = editables();
        return [txt(`No se puede registrar así: ${e.message}`, 'malo'), ...(eds.length ? [txt('Dígame qué corregimos, o elija:'), ops([...eds, { n: 'Cancelar', v: 'cancelar', tenue: true }])] : ((ctx = null), []))];
      }
      ctx.pide = 'confirmar';
      ctx.listo = r;
      const b = { ...kv(a.n, r.filas), tabla: r.tabla ? tabla(r.tabla) : null, avisos: r.avisos || [] };
      return [b, ops([{ n: r.repetido ? 'Sí, es otro pago: registrar' : '✓ Confirmar y registrar', v: 'confirmar', primaria: true }, ...(editables().length ? [{ n: 'Cambiar algo', v: 'cambiar algo' }] : []), { n: 'Cancelar', v: 'cancelar', tenue: true }])];
    }
    const editables = () => ctx.a.campos.filter((c) => c.k !== 'via' && !(c.oculto && c.oculto(ctx.d)) && !(c.k === 'trm' && ctx.d.trm === undefined) && !(c.fijo && c.fijo(ctx.d)) && (c.alias || ctx.d[c.k] !== undefined) && !(/^pn/.test(c.k) && ctx.d.proyecto !== 'nuevo') && !(c.k === 'proyecto' && ctx.k === 'recaudo' && !ctx.d.proyecto)).map((c) => ({ n: c.n, det: ctx.d[c.k] !== undefined && ctx.d[c.k] !== null && c.ver ? String(c.ver(ctx.d[c.k], ctx.d)) : typeof ctx.d[c.k] === 'string' || typeof ctx.d[c.k] === 'number' ? String(ctx.d[c.k]) : '', editar: c.k }));

    async function ejecutar() {
      const { a, d, listo: r } = ctx;
      ctx = null;
      let hechos = 0;
      try {
        for (const ev of r.eventos) {
          await dep.emitir(ev.tipo, { ...ev.datos, via: 'arko' });
          hechos++;
        }
      } catch (e) {
        if (app.refrescar) app.refrescar();
        if (e.cancelado) return [txt('No registré nada.'), ...(await siguiente())];
        const parte = hechos ? ` Alcancé a registrar ${hechos} de ${r.eventos.length}: revíselo en la Bitácora.` : e.name === 'ErrorNegocio' ? ' No se guardó nada.' : ' Antes de repetirlo, revise en la Bitácora si quedó registrado.';
        return [txt(`${e.message}${parte}`, 'malo'), ...(await siguiente())];
      }
      if (r.recordar) rec = { ...rec, ...limpio(r.recordar) };
      if (app.refrescar) app.refrescar();
      const ultimos = E().bitacora.slice(-hechos).map((b) => b.resumen.replace(/ · vía ARKO$/, '').replace(/ Antes: \{.*$/, ''));
      const out = [txt(hechos > 3 ? `Listo: ${hechos} registros guardados.` : `Listo. ${ultimos.join(' ')}`, 'bien')];
      if (a.fin) out.push(...a.fin(d));
      if (r.recordar && r.recordar.facturaId && fac(r.recordar.facturaId)) out.push(ops([{ n: `Ver la factura ${fac(r.recordar.facturaId).consecutivo}`, app: { abrir: 'factura', id: r.recordar.facturaId } }]));
      return [...out, ...(await siguiente())];
    }

    function cancelar() {
      const habia = ctx;
      const quedan = cola.length;
      ctx = null;
      cola = [];
      luego = null;
      return [txt(habia ? `Cancelado: no registré nada.${quedan ? ` También dejé sin leer ${plural(quedan, 'documento', 'documentos')}.` : ''}` : 'No hay nada en curso.')];
    }

    const RE_CANCELA = /^(?:no )?(?:mejor )?(?:no )?(cancela(r|lo|la|do)?|cancelar solicitud|olvidalo|dejalo asi|deja asi|dejemoslo asi|nada|ya no|no importa|salir|detente|para)(?: (eso|todo|la solicitud|por favor|ya|arko|asi|gracias))*$/;
    const RE_SI = /^(si|sip|claro|confirm\w*|dale|listo|ok|okay|okey|hagale|de una|correcto|perfecto|guarda\w*|registral\w*|adelante|proceda|procede|eso es|asi es|esta bien|todo bien|exacto)\b/;

    /** Contesta una consulta sin perder la solicitud en curso. */
    async function parentesis(i, p, campo) {
      const guardado = ctx;
      const r = await responder(i, p);
      ctx = guardado;
      return [...r, txt(`Seguimos con: ${ctx.a.n.toLowerCase()}.`, 'tenue'), ...(ctx.pide === 'confirmar' ? await resumir() : campo ? preguntar(campo) : [ops(editables())])];
    }
    async function cambiarA(i, p) {
      const antes = ctx.a.n.toLowerCase();
      ctx = null;
      return [txt(`Dejé sin guardar la solicitud anterior (${antes}).`, 'tenue'), ...(await responder(i, p))];
    }
    /** Responde lo que llega mientras hay una acción en curso. */
    async function continuar(texto) {
      const t = norma(texto);
      const { a, d } = ctx;
      if (RE_CANCELA.test(t)) return cancelar();
      const campo = a.campos.find((c) => c.k === ctx.pide);
      if (!(campo && (campo.libre || /cufe|cude|doc|numero|referencia|telefono/.test(campo.k)))) {
        const mala = analizar(texto, true).fechaMala;
        if (mala) return [txt(`El «${mala}» no existe en el calendario. Dígame otra fecha.`, 'aviso'), ...(campo ? preguntar(campo) : [ops(editables())])];
      }
      // Una pregunta en medio de la solicitud se contesta y se retoma
      if (!(campo && campo.libre) || /[¿?]/.test(texto)) {
        const p = analizar(texto);
        const i = detectar(p);
        if (i && (i.consulta || i.saber || i.ir) && (/[¿?]/.test(texto) || p.pregunta || i.ir || (!campo && /^(muestra\w*|mostrar|lista\w*|ver|dame|top|facturas|cartera|estado de cuenta|retenciones|clientes|proyectos)\b/.test(p.c)))) return parentesis(i, p, campo);
        if (i && i.accion && ACC[i.accion] !== a && p.c.split(' ').length >= 3 && (/^(registra|crea|agrega|anula|reversa|cierra|reabre|concilia|aplica|nueva|nuevo|marca)\w*\b/.test(p.c) || (/^cambia/.test(p.c) && campo) || (i.accion === 'recaudo' && !campo && p.monto && p.clienteId))) return cambiarA(i, p);
      } else if (/^((quiero|necesito|por favor) )?(registrar?|crear?|anular?|reversar?|cerrar|cierra)\s+(el |la |un |una |al )?(\w+)/.test(t)) {
        // Una orden completa no es el nombre de un proyecto ni un motivo
        const p = analizar(texto);
        const i = detectar(p);
        if (i && i.accion && ACC[i.accion] !== a) return cambiarA(i, p);
      }
      if (ctx.pide === 'confirmar') {
        if (RE_SI.test(t) && t.split(' ').length <= 5 && !/\b(pero|cambia|no|menos|excepto)\b|\d/.test(t)) return ejecutar();
        const solo = /^(?:no[ ,]+)?(?:cambi\w+|corrig\w+|corregir|modific\w+|esta mal) (?:el |la |los |las )?(.+)$/.exec(t);
        const cual = solo && a.campos.find((c) => c.alias && new RegExp(`^(?:${c.alias})$`).test(solo[1]) && !(c.fijo && c.fijo(d)));
        if (cual) return pedirCambio(cual);
        if (/^(no|cambiar|cambia|cambiar algo|modificar|corregir|corrige|editar|esta mal)$/.test(t)) {
          ctx.pide = 'modificar';
          return [txt('¿Qué cambiamos? Puede decírmelo directo («el valor es 5 millones», «fue ayer») o elegir:'), ops(editables())];
        }
      }
      if (campo) {
        if ((campo.opcional || campo.preguntaUna) && /^(no|ninguno|ninguna|no se|omitir|saltar|sin definir|despues|no tiene|no tengo)\b/.test(t)) {
          ctx.saltados.add(campo.k);
          return avanzar();
        }
        const unica = campo.ops && /^(si|ese|esa|ok|dale|listo|claro|correcto)$/.test(t) ? campo.ops(d) : [];
        const v = unica.length === 1 && unica[0].valor !== undefined ? unica[0].valor : campo.leer ? campo.leer(texto, d) : undefined;
        if (v && v.duda) return [txt('Hay varias opciones. ¿Cuál es?'), ops(v.duda.map((o) => ({ ...o, campo: campo.k })))];
        if (v !== undefined) {
          const antes = { ...d };
          // Una respuesta larga puede traer otros datos: se aprovechan sin pisar lo ya dicho
          if (!campo.libre && t.split(' ').length >= 5) for (const [k, x] of Object.entries(limpio(a.iniciar(analizar(texto, true))))) if (d[k] === undefined && !k.startsWith('_')) d[k] = x;
          d[campo.k] = v;
          if (a.ajustar) a.ajustar(d, { [campo.k]: true }, antes);
          return avanzar();
        }
        // «10 millones» como respuesta a «¿qué factura?» también sirve
        const otros = limpio(a.iniciar(analizar(texto, true)));
        const nuevos = Object.keys(otros).filter((k) => !k.startsWith('_') && k !== campo.k && d[k] === undefined && typeof otros[k] !== 'boolean');
        if (nuevos.length) {
          const antes = { ...d };
          nuevos.forEach((k) => (d[k] = otros[k]));
          if (a.ajustar) a.ajustar(d, Object.fromEntries(nuevos.map((k) => [k, true])), antes);
          return avanzar();
        }
        // No era la respuesta: si es otra orden clara, se cambia a ella
        const p = analizar(texto);
        const otra = campo.libre ? null : detectar(p);
        if (otra && otra.accion && ACC[otra.accion] !== a) return cambiarA(otra, p);
        if (otra && (otra.consulta || otra.saber || otra.ir)) return parentesis(otra, p, campo);
        return [txt(`No entendí ese dato. ${val(campo.pista, texto) || ''}`.trim(), 'aviso'), ...preguntar(campo)];
      }
      if (await editar(texto)) return avanzar();
      return [txt('No entendí el cambio. Dígame el dato y su valor, por ejemplo «la fecha es el 5 de diciembre», o elija:', 'aviso'), ops([...editables(), { n: 'Cancelar', v: 'cancelar', tenue: true }])];
    }

    /** «el valor es 5 millones», «fue ayer», «cambia la cuenta a Davivienda 22». */
    async function editar(texto) {
      const { a, d } = ctx;
      const antes = { ...d };
      const cambio = {};
      const n = limpio(a.iniciar(analizar(texto, true)));
      for (const [k, v] of Object.entries(n)) {
        const c = a.campos.find((x) => x.k === k);
        if (k.startsWith('_') || (c && c.fijo && c.fijo(d)) || JSON.stringify(d[k]) === JSON.stringify(v)) continue;
        d[k] = v;
        cambio[k] = true;
      }
      for (const c of a.campos) {
        if (cambio[c.k] || !c.alias || !c.leer || (c.fijo && c.fijo(d))) continue;
        const m = new RegExp(`(?:^|\\s)(?:${c.alias})(?:\\s+(?:de la \\w+|del \\w+))?\\s*(?:es|a|por|:|sea|sera|fue|debe ser|seria)?\\s+(.+)$`, 'i').exec(texto.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
        if (!m) continue;
        const v = c.leer(texto.normalize('NFC').slice(-m[1].length), d);
        if (v === undefined || (v && v.duda)) continue;
        d[c.k] = v;
        cambio[c.k] = true;
      }
      if (!Object.keys(cambio).length) return false;
      if (a.ajustar) a.ajustar(d, cambio, antes);
      return true;
    }

    /* ═══════════ Documentos adjuntos ═══════════ */
    async function adjuntar(archivos) {
      cola.push(...archivos);
      if (ctx && ctx.k === 'factura' && ctx.pide === 'via') ctx = null;
      if (ctx) return [txt(`Recibí ${plural(archivos.length, 'documento', 'documentos')}. Terminemos esta solicitud y sigo con ${archivos.length === 1 ? 'él' : 'ellos'}.`)];
      return siguiente();
    }
    async function siguiente() {
      if (!cola.length && luego && !ctx) {
        const t = luego;
        luego = null;
        return [txt(`Ahora sigo con: «${t}».`, 'tenue'), ...(await recibir(t))];
      }
      if (!cola.length || ctx) return [];
      const doc = cola.shift();
      const quedan = cola.length;
      const pre = quedan ? [txt(`Voy con «${doc.nombre}». ${quedan === 1 ? 'Queda 1 más' : `Quedan ${quedan} más`}.`, 'tenue')] : [];
      const r = await leerDocumento(doc);
      return [...pre, ...r, ...(ctx ? [] : await siguiente())];
    }
    async function leerDocumento(doc) {
      const p = analizar('');
      if (/\.(csv|txt)$/i.test(doc.nombre)) return empezar('extracto', p, { contenido: doc.texto, nombre: doc.nombre });
      if (!/\.xml$/i.test(doc.nombre)) return [txt(`No leo «${doc.nombre}». Leo el XML de la DIAN (facturas y notas) y el extracto del banco en CSV. Si solo tiene el PDF, dícteme los datos.`, 'aviso')];
      let x;
      try {
        x = dep.leerXml(doc.texto);
      } catch (e) {
        return [txt(`No pude leer «${doc.nombre}»: ${e.message}`, 'malo')];
      }
      if (x.ambiente === 'pruebas') return [txt(`«${doc.nombre}» es del ambiente de PRUEBAS de la DIAN: no es un documento válido y no se registra. Pídale a su proveedor el XML de producción.`, 'malo')];
      if (x.clase !== 'factura') {
        const f = x.referencia && facturas().find((y) => y.cufe === String(x.referencia.cufe || '').toLowerCase() || y.consecutivo === x.referencia.id);
        if (!f) return [txt(`La nota ${x.id} se refiere a la factura ${x.referencia ? x.referencia.id : '(sin referencia)'}, que no está registrada. Registre primero la factura.`, 'malo')];
        if (E().idx.cude[x.cufe]) return [txt(`La nota ${x.id} ya está registrada.`, 'aviso')];
        const n = N.documentoDesdeXml(x, f.trm);
        if (n.faltaTrm) return [txt(`La nota ${x.id} está en ${x.moneda}, pero la factura ${f.consecutivo} se registró en pesos. Revise cuál de los dos está mal antes de registrarla.`, 'malo')];
        return empezar('nota', p, { clase: x.clase, factura: f.id, concepto: x.concepto, valor: n.total, iva: n.iva, numero: { prefijo: x.prefijo, numero: x.numero }, cude: x.cufe, fecha: x.fechaEmision, descripcion: x.descripcionConcepto, xmlHash: await guardarSi('nota.registrada', doc) });
      }
      const ya = E().idx.cufe[String(x.cufe || '').toLowerCase()];
      if (ya) {
        rec.facturaId = ya;
        return [txt(`La factura ${fac(ya).consecutivo} ya está registrada, con saldo de ${$p(tot(fac(ya)).saldo)}.`, 'aviso'), ops([{ n: 'Verla', app: { abrir: 'factura', id: ya } }])];
      }
      const nit = N.limpiarNit(x.emisor && x.emisor.documento);
      if (Object.keys(E().empresas).length && !Object.values(E().empresas).some((y) => y.nit === nit)) return [txt(`La factura ${x.id} la emitió ${x.emisor ? x.emisor.razonSocial : 'otra empresa'} (NIT ${nit}), que no es una empresa configurada en ARKEN PAY. Aquí solo se registran las facturas que ustedes emiten.`, 'malo')];
      const dato = { xml: x, xmlNombre: doc.nombre, empresa: (empresaDelXml(x) || {}).id };
      const c = x.cliente;
      if (c) {
        const docu = c.tipoDocumento === 'NIT' ? N.limpiarNit(c.documento) : c.documento;
        const cl = Object.values(E().clientes).find((y) => y.documento === docu);
        if (cl) dato.cliente = cl.id;
        else {
          const tipo = c.tipoDocumento === 'otro' ? 'NIT' : c.tipoDocumento;
          dato.clienteNuevo = { id: N.nuevoId('cli'), tipoDocumento: tipo, documento: docu, dv: tipo === 'NIT' ? N.digitoVerificacion(docu) : undefined, razonSocial: c.razonSocial, municipio: c.municipio, plazoDias: 30, contactos: c.correo ? [{ nombre: '', correo: c.correo }] : [] };
        }
      }
      // Sin resoluciones registradas también sirve: la toma del XML
      const previo = ACC.factura.previo;
      if (x.resolucion && Object.keys(E().empresas).length) ACC.factura.previo = null;
      try {
        dato.xmlHash = await guardarSi('factura.registrada', doc);
        return [txt(`Leí la factura ${x.id} a ${c ? c.razonSocial : '—'} por ${!x.moneda || x.moneda === 'COP' ? '' : x.moneda + ' '}${$p(x.totales.total).replace(!x.moneda || x.moneda === 'COP' ? '' : '$ ', '')}.`), ...(await empezar('factura', p, dato))];
      } finally {
        ACC.factura.previo = previo;
      }
    }
    const guardarSi = async (tipo, doc) => (puede(tipo) && doc.guardar ? doc.guardar() : '');

    /* ═══════════ Consultas ═══════════ */
    function tabla(x) {
      return { t: 'tabla', titulo: x.titulo || '', cols: x.cols.map((c) => (typeof c === 'string' ? { n: c } : c)), filas: x.filas, abre: x.abre || null, pie: x.pie || null };
    }
    /** Tabla de una consulta: se recorta en pantalla y queda completa para Excel. */
    function informe(x, max = 12) {
      ultimaTabla = { nombre: x.nombre, cols: x.cols.map((c) => (typeof c === 'string' ? c : c.n)), filas: x.crudas || x.filas };
      const b = tabla({ ...x, filas: x.filas.slice(0, max), abre: x.abre ? x.abre.slice(0, max) : null });
      const out = [b];
      if (x.filas.length > max) out.push(txt(`Muestro ${max} de ${x.filas.length}; el archivo de Excel trae todo.`, 'tenue'));
      out.push(ops([{ n: '⬇ Llevar a Excel', v: 'en excel' }, ...(x.ops || [])]));
      return out;
    }
    const enRango = (f, r) => !r || (f >= r.desde && f <= r.hasta);
    const filtro = (q) => { const emp = q.empresa || empVista(); return (f) => (!q.cliente || f.clienteId === q.cliente) && (!q.proyecto || f.proyectoId === q.proyecto) && (!emp || f.empresaId === emp); };
    const de = (q, prep = 'de') => (q.proyecto ? ` ${prep === 'a' ? 'al' : 'del'} proyecto ${nPro(q.proyecto)}` : q.cliente ? ` ${prep} ${nCli(q.cliente)}` : '') + (varias() && (q.empresa || empVista()) ? ` (solo ${nEmp(q.empresa || empVista())})` : '');
    /** Las mismas cuentas del tablero y los reportes: una reversión resta en el mes en que se hizo. */
    function metricas(q, r) {
      const x = N.resumenGeneral(E(), { desde: r.desde, hasta: r.hasta, hoy: hoy(), ...fE(q) });
      return { ...x, notas: x.notasCredito, neto: x.facturadoNeto };
    }
    const esteAnio = () => ({ desde: hoy().slice(0, 4) + '-01-01', hasta: hoy().slice(0, 4) + '-12-31', nombre: `este año (${hoy().slice(0, 4)})` });
    function saldos(q) {
      const l = facturas().filter(filtro(q)).filter((f) => !f.anulada && tot(f).saldo > 0);
      const v = l.filter((f) => vencidoDe(f) > 0);
      return { lista: l, total: suma(l, (f) => tot(f).saldo), vencidas: v, vencido: suma(v, vencidoDe) };
    }
    const filaFactura = (f) => [f.consecutivo, nCli(f.clienteId), codPro(f.proyectoId), bonita(f.fechaEmision), bonita(f.fechaVencimiento), $p(f.total), $p(tot(f).saldo), N.NOMBRE_ESTADO[est(f)]];
    const COLS_F = ['Factura', 'Cliente', 'Proyecto', 'Emisión', 'Vence', { n: 'Total', der: 1 }, { n: 'Saldo', der: 1 }, 'Estado'];
    const crudaFactura = (f) => [f.consecutivo, nCli(f.clienteId), codPro(f.proyectoId), f.fechaEmision, f.fechaVencimiento, N.numExcel(f.total), N.numExcel(tot(f).saldo), N.NOMBRE_ESTADO[est(f)]];

    const CON = {
      pendientes() {
        const e = E();
        const h = hoy();
        const out = [];
        const o = [];
        const s = saldos({});
        const falta = [];
        if (!Object.keys(e.empresas).length) falta.push('la empresa emisora');
        if (!Object.keys(e.resoluciones).length) falta.push('la resolución de facturación');
        if (falta.length) {
          out.push(`Falta configurar ${falta.join(' y ')}.`);
          if (puede(falta[0].includes('empresa') ? 'empresa.registrada' : 'resolucion.registrada')) o.push({ n: falta[0].includes('empresa') ? '🏛️ Registrar la empresa' : '📜 Registrar la resolución', v: falta[0].includes('empresa') ? 'registra la empresa' : 'registra una resolución' });
        }
        if (s.vencidas.length) {
          out.push(`**${plural(s.vencidas.length, 'factura vencida', 'facturas vencidas')}** por ${$p(s.vencido)}.`);
          o.push({ n: 'Ver las vencidas', v: 'facturas vencidas' });
        }
        const prox = N.vencimientosProximos(e, h, 7, fE({}));
        if (prox.length) {
          out.push(`${plural(prox.length, 'factura vence', 'facturas vencen')} en los próximos 7 días, por ${$p(suma(prox, (f) => tot(f).saldoExigible))}.`);
          o.push({ n: 'Ver las que vencen', v: 'qué vence en los próximos 7 días' });
        }
        const cert = N.retencionesPendientesCertificado(e).filter((x) => filtro({})(fac(x.facturaId) || {}));
        if (cert.length) {
          out.push(`${plural(cert.length, 'retención', 'retenciones')} sin certificado, por ${$p(suma(cert, (x) => x.valor))}.`);
          o.push({ n: 'Ver certificados pendientes', v: 'retenciones sin certificado' });
        }
        const b = parejasBanco();
        if (b.recs.length) {
          out.push(`${plural(b.recs.length, 'recaudo', 'recaudos')} por conciliar${b.seguras.length ? `; ${b.seguras.length} ya ${b.seguras.length === 1 ? 'tiene' : 'tienen'} pareja en el extracto` : ''}.`);
          if (b.seguras.length && puede('banco.conciliado')) o.push({ n: '🏦 Conciliar', v: 'concilia los recaudos' });
        }
        for (const a of N.alertasDatos(e, h)) if (a.clase !== 'roles' || rol('administrador', 'aprobador')) out.push(a.texto);
        for (const r of N.controlNumeracion(e, h, fE({}))) {
          out.push(...r.alertas);
          if (r.huecos.length) out.push(`${r.huecos.length === 1 ? 'Falta 1 número' : `Faltan ${r.huecos.length} números`} de factura con prefijo ${r.prefijo || '(sin prefijo)'} por registrar.`);
        }
        const plazo = N.alertasPlazoLegal(e, h).filter((x) => !fE({}).empresaId || e.facturas[x.facturaId].empresaId === fE({}).empresaId);
        if (plazo.length) out.push(`${plural(plazo.length, 'factura', 'facturas')} a grandes empresas con más de 60 días sin pago total (Ley 2024 de 2020).`);
        if (rol('administrador') && !e.recuperacion) out.push('No hay código de recuperación de la contraseña: genérelo en Configuración.');
        if (!out.length) return [txt('Todo al día: no hay vencidas, certificados ni recaudos pendientes.', 'bien')];
        return [txt('Esto es lo pendiente hoy:\n' + out.map((x) => '• ' + x).join('\n')), ...(o.length ? [ops(o.slice(0, 5))] : [])];
      },
      factura(q) {
        const f = fac(q.facturas[0]);
        const t = tot(f);
        rec = { ...rec, facturaId: f.id, clienteId: f.clienteId, proyectoId: f.proyectoId };
        const atraso = N.diasEntre(f.fechaVencimiento, hoy());
        const o = [{ n: 'Abrirla', app: { abrir: 'factura', id: f.id } }];
        if (t.saldo > 0 && !f.anulada) {
          if (puede('recaudo.registrado')) o.push({ n: '💵 Registrar el pago', v: `registra el pago de la factura ${f.consecutivo}` });
          o.push({ n: '✉ Redactar cobro', v: `redacta un cobro de la factura ${f.consecutivo}` });
        }
        return [
          kv(`Factura ${f.consecutivo}`, [['Estado', N.NOMBRE_ESTADO[est(f)] + (est(f) === 'vencida' ? ` hace ${plural(atraso, 'día', 'días')}` : '')], ['Cliente', nCli(f.clienteId)], ['Proyecto', nPro(f.proyectoId)], ['Emisión y vencimiento', `${bonita(f.fechaEmision)} · ${bonita(f.fechaVencimiento)}`], ['Total', $p(f.total)], ...(t.notasCredito ? [['Notas crédito', `− ${$p(t.notasCredito)}`]] : []), ...(t.notasDebito ? [['Notas débito', $p(t.notasDebito)]] : []), ['Recaudado', $p(t.recaudado)], ['Retenido', $p(t.retenido)], ...(t.saldoFavorAplicado ? [['Anticipos aplicados', $p(t.saldoFavorAplicado)]] : []), ['Saldo', $p(t.saldo) + (t.garantiaPendiente ? ` (de ello, garantía ${$p(t.garantiaPendiente)})` : '')], ...(f.radian.eventos.length ? [['Eventos DIAN', f.radian.eventos.map((x) => x.nombre).join(', ')]] : [])]),
          ops(o),
        ];
      },
      saldo(q) {
        const s = saldos(q);
        if (!s.lista.length) return [txt(q.cliente ? `${nCli(q.cliente)} no debe nada: está al día.` : q.proyecto ? `El proyecto ${nPro(q.proyecto)} no tiene saldo por cobrar.` : 'No hay cartera por cobrar.', 'bien')];
        const c = N.carteraPorEdades(E(), hoy(), fE(q));
        const sf = q.cliente && E().saldosFavor[q.cliente];
        const quien = q.cliente && !q.proyecto ? `**${nCli(q.cliente)}** debe` : `La cartera por cobrar${de(q)} es de`;
        const filas = s.lista.sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1));
        const out = [txt(`${quien} **${$p(s.total)}** en ${plural(s.lista.length, 'factura', 'facturas')}${s.vencido ? `, de los cuales **${$p(s.vencido)}** están vencidos` : ', nada vencido'}.${sf && sf.total ? ` Tiene además ${$p(sf.total)} en anticipos o saldo a favor.` : ''}`)];
        if (q.cliente || q.proyecto) out.push(...informe({ nombre: 'cartera', cols: ['Factura', 'Vence', { n: 'Saldo', der: 1 }, 'Estado'], filas: filas.map((f) => [f.consecutivo, bonita(f.fechaVencimiento), $p(tot(f).saldo), N.NOMBRE_ESTADO[est(f)]]), crudas: filas.map((f) => [f.consecutivo, f.fechaVencimiento, N.numExcel(tot(f).saldo), N.NOMBRE_ESTADO[est(f)]]), abre: filas.map((f) => ({ abrir: 'factura', id: f.id })), ops: q.cliente ? [{ n: 'Estado de cuenta', app: { abrir: 'estadoCuenta', id: q.cliente } }, { n: '✉ Redactar cobro', v: 'redacta un cobro para ' + nCli(q.cliente) }] : [] }));
        else {
          const tr = N.TRAMOS.filter((t) => c.totales[t.clave]);
          out.push(...informe({ nombre: 'cartera_por_edades', cols: ['Edad', { n: 'Saldo', der: 1 }], filas: tr.map((t) => [t.nombre, $p(c.totales[t.clave])]), crudas: tr.map((t) => [t.nombre, N.numExcel(c.totales[t.clave])]), ops: [{ n: '¿Quién debe más?', v: 'quién nos debe más' }, { n: 'Abrir Cartera', app: { ir: 'cartera' } }] }));
        }
        return out;
      },
      deudores(q) {
        const n = q.n || 5;
        let l = [...N.carteraPorEdades(E(), hoy(), { ...fE(q), clienteId: undefined }).filas];
        if (q.vencido) l = l.filter((f) => f.vencido > 0).sort((a, b) => b.vencido - a.vencido);
        if (!l.length) return [txt(q.vencido ? 'Nadie tiene saldo vencido.' : 'Nadie debe nada en este momento.', 'bien')];
        const s = l.slice(0, n);
        return [txt(`${s.length === 1 ? 'Solo debe' : 'El que más debe es'} **${nCli(l[0].clienteId)}**, con ${$p(q.vencido ? l[0].vencido : l[0].total)}${q.vencido ? ' vencidos' : ''}.`), ...informe({ nombre: 'deudores', cols: ['Cliente', { n: 'Vencido', der: 1 }, { n: 'Saldo total', der: 1 }], filas: s.map((f) => [nCli(f.clienteId), $p(f.vencido), $p(f.total)]), crudas: l.map((f) => [nCli(f.clienteId), N.numExcel(f.vencido), N.numExcel(f.total)]), abre: s.map((f) => ({ abrir: 'estadoCuenta', id: f.clienteId })) })];
      },
      lista(q) {
        const E0 = { pendientes: (f) => !f.anulada && tot(f).saldo > 0 };
        const campo = q.porVencimiento ? 'fechaVencimiento' : 'fechaEmision';
        if (q.extranjera && !facturas().some((f) => f.valorMoneda)) return [txt('No hay facturas registradas en dólares ni en otra moneda extranjera.')];
        let l = facturas().filter(filtro(q)).filter((f) => !q.extranjera || f.valorMoneda).filter((f) => enRango(f[campo], q.periodo)).filter((f) => !q.estado || (E0[q.estado] ? E0[q.estado](f) : est(f) === q.estado)).filter((f) => (q.min === undefined || f.total >= q.min) && (q.max === undefined || f.total <= q.max)).filter((f) => !q.dias || (tot(f).saldo > 0 && !f.anulada && N.diasEntre(q.desdeEmision ? f.fechaEmision : f.fechaVencimiento, hoy()) > q.dias));
        l.sort((a, b) => (q.orden === 'mayor' ? b.total - a.total : q.orden === 'menor' ? a.total - b.total : q.estado === 'vencida' || q.estado === 'pendientes' ? (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1) : q.orden === 'antiguas' ? (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1) : a.fechaEmision < b.fechaEmision ? 1 : a.fechaEmision > b.fechaEmision ? -1 : b.numero - a.numero));
        if (q.n) l = l.slice(0, q.n);
        const nom = { pendientes: ' por cobrar', vencida: ' vencidas', pagada: ' pagadas', anulada: ' anuladas', con_abonos: ' con abonos', en_reclamo: ' en reclamo', aceptada: ' aceptadas', garantia: ' con solo la garantía pendiente', registrada: ' registradas sin novedad' }[q.estado] || '';
        const cond = `${q.extranjera ? ' en moneda extranjera' : ''}${l.length === 1 ? nom.replace(/^( \w+[ao])s\b/, '$1') : nom}${de(q)}${q.periodo ? ` ${q.porVencimiento ? 'con vencimiento en' : 'en'} ${q.periodo.nombre}`.replace(/\ben (est|el |la |los |las )/, 'de $1').replace('de el ', 'del ').replace('en del', 'del').replace('en ayer', 'de ayer').replace('en hoy', 'de hoy') : ''}${q.dias ? (q.desdeEmision ? ` emitidas hace más de ${q.dias} días` : ` con más de ${q.dias} días de vencidas`) : ''}${q.min !== undefined ? ` de más de ${$p(q.min)}` : ''}${q.max !== undefined ? ` de menos de ${$p(q.max)}` : ''}`;
        const otra = q.dias && !q.desdeEmision ? [ops([{ n: 'Contar desde la emisión', consultaFija: { consulta: 'lista', q: { ...q, desdeEmision: true } } }])] : [];
        if (!l.length) return [txt(`No hay facturas${cond}.`), ...otra];
        if (l.length === 1) rec = { ...rec, facturaId: l[0].id, clienteId: l[0].clienteId };
        const s = suma(l, (f) => (f.anulada ? 0 : Math.max(0, tot(f).saldo)));
        return [txt(`${l.length === 1 ? 'Hay 1 factura' : `Hay ${l.length} facturas`}${cond}: ${$p(suma(l, (f) => f.total))} en total${s ? `, con ${$p(s)} de saldo` : ''}.`), ...informe({ nombre: 'facturas', cols: COLS_F, filas: l.map(filaFactura), crudas: l.map(crudaFactura), abre: l.map((f) => ({ abrir: 'factura', id: f.id })) }), ...otra];
      },
      vencen(q) {
        const dias = q.dias || 15;
        const r = q.periodo || { desde: hoy(), hasta: N.sumarDias(hoy(), dias), nombre: `los próximos ${dias} días` };
        const l = facturas().filter(filtro(q)).filter((f) => !f.anulada && tot(f).saldoExigible > 0 && enRango(f.fechaVencimiento, r)).sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1));
        if (!l.length) return [txt(`No vence ninguna factura con saldo${de(q)} en ${r.nombre}.`, 'bien')];
        return [txt(`En ${r.nombre} ${l.length === 1 ? 'vence 1 factura' : `vencen ${l.length} facturas`}${de(q)} por ${$p(suma(l, (f) => tot(f).saldoExigible))}.`), ...informe({ nombre: 'vencimientos', cols: ['Vence', 'Factura', 'Cliente', { n: 'Saldo', der: 1 }], filas: l.map((f) => [bonita(f.fechaVencimiento), f.consecutivo, nCli(f.clienteId), $p(tot(f).saldoExigible)]), crudas: l.map((f) => [f.fechaVencimiento, f.consecutivo, nCli(f.clienteId), N.numExcel(tot(f).saldoExigible)]), abre: l.map((f) => ({ abrir: 'factura', id: f.id })) })];
      },
      facturado(q) {
        const r = q.periodo || esteAnio();
        const m = metricas(q, r);
        if (q.grupo) return agrupar(q, r, 'facturado');
        if (!m.facturas) return [txt(`${enPeriodo(r)} no se registraron facturas${de(q, 'a')}.`)];
        return [txt(`${enPeriodo(r)} se facturaron **${$p(m.facturado)}**${de(q, 'a')} en ${plural(m.facturas, 'factura', 'facturas')}: base ${$p(m.base)} e IVA ${$p(m.iva)}.${m.notas || m.notasDebito ? ` Con las notas (− ${$p(m.notas)}${m.notasDebito ? ` y + ${$p(m.notasDebito)}` : ''}) el neto es ${$p(m.neto)}.` : ''}`), ops([{ n: 'Ver las facturas', v: 'lista las facturas' + frasePeriodo(q) }, { n: 'Por cliente', v: 'facturado por cliente' + frasePeriodo(q) }, { n: 'Comparar con el período anterior', v: 'compara con el periodo anterior' }])];
      },
      recaudado(q) {
        const r = q.periodo || esteAnio();
        if (q.grupo) return agrupar(q, r, 'recaudado');
        const l = Object.values(E().recaudos).filter((x) => !x.reversado && enRango(x.fecha, r) && (!q.cliente || x.clienteId === q.cliente) && (!q.proyecto || x.proyectoId === q.proyecto || x.aplicaciones.some((a) => facX(a.facturaId).proyectoId === q.proyecto)) && (!fE(q).empresaId || x.empresaId === fE(q).empresaId)).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));
        if (q.n === 1 && l.length) return [kv('Último pago', [['Cliente', nCli(l[0].clienteId)], ['Recibido', $p(l[0].valor)], ['Fecha', bonita(l[0].fecha)], ['Cuenta', l[0].cuenta], ['Referencia', l[0].referencia || '—'], ['Facturas', l[0].aplicaciones.map((a) => facX(a.facturaId).consecutivo).join(', ') || 'Anticipo'], ['Banco', l[0].conciliado ? 'Conciliado' : 'Por conciliar']])];
        const m = metricas(q, r);
        const ant = suma(l, (x) => x.excedente);
        const out = [txt(`${enPeriodo(r)} se recaudaron **${$p(m.recaudado)}**${de(q)} aplicados a facturas, más ${$p(m.retenido)} que descontaron en retenciones.${ant && !q.proyecto ? ` Aparte entraron ${$p(ant)} como anticipos o saldos a favor.` : ''}`)];
        if (l.length) out.push(...informe({ nombre: 'recaudos', cols: ['Fecha', 'Cliente', 'Facturas', { n: 'Recibido', der: 1 }, 'Banco'], filas: l.map((x) => [bonita(x.fecha), nCli(x.clienteId), x.aplicaciones.map((a) => facX(a.facturaId).consecutivo).join(', ') || 'Anticipo', $p(x.valor), x.conciliado ? 'Conciliado' : 'Por conciliar']), crudas: l.map((x) => [x.fecha, nCli(x.clienteId), x.aplicaciones.map((a) => facX(a.facturaId).consecutivo).join(' '), N.numExcel(x.valor), x.conciliado ? 'Conciliado' : 'Por conciliar']) }));
        return out;
      },
      retenido(q) {
        const r = q.periodo || esteAnio();
        const t = { renta: 0, iva: 0, ica: 0 };
        for (const f of facturas().filter(filtro(q))) for (const x of f.retenciones) {
          if (enRango(x.fecha, r)) t[x.tipo] += x.valor;
          if (x.reversado && x.reversadoEl && enRango(x.reversadoEl, r)) t[x.tipo] -= x.valor;
        }
        const total = t.renta + t.iva + t.ica;
        return [txt(`${enPeriodo(r)} los clientes retuvieron **${$p(q.tipoRet ? t[q.tipoRet] : total)}**${q.tipoRet ? ` de ${RET[q.tipoRet]}` : ''}${de(q)}.`), kv('', Object.entries(t).map(([k, v]) => [RET[k], $p(v)])), ops([{ n: 'Pendientes de certificado', v: 'retenciones sin certificado' }])];
      },
      certificados(q) {
        const l = N.retencionesPendientesCertificado(E()).filter((x) => filtro(q)(fac(x.facturaId) || {}) && (!q.tipoRet || x.tipo === q.tipoRet) && enRango(x.fecha, q.periodo));
        if (!l.length) return [txt(`No hay retenciones pendientes de certificado${de(q)}.`, 'bien')];
        return [txt(`${l.length === 1 ? 'Falta 1 certificado' : `Faltan ${l.length} certificados`}${de(q)} por ${$p(suma(l, (x) => x.valor))}. Sin el certificado no se pueden descontar en la declaración.`), ...informe({ nombre: 'certificados_pendientes', cols: ['Fecha', 'Cliente', 'Factura', 'Tipo', { n: 'Valor', der: 1 }], filas: l.map((x) => [bonita(x.fecha), nCli(x.clienteId), fac(x.facturaId).consecutivo, RET[x.tipo], $p(x.valor)]), crudas: l.map((x) => [x.fecha, nCli(x.clienteId), fac(x.facturaId).consecutivo, RET[x.tipo], N.numExcel(x.valor)]) })];
      },
      proyecto(q) {
        const x = N.resumenProyectos(E(), { empresaId: empVista() }).find((r) => r.proyectoId === q.proyecto);
        rec = { ...rec, proyectoId: x.proyectoId, clienteId: x.clienteId };
        return [
          kv(`${x.codigo} · ${x.nombre}`, [['Cliente', nCli(x.clienteId)], ['Estado', pro(x.proyectoId).estado], ['Contratado', x.valorContratado ? `${$p(x.valorContratado)} ${x.valorIncluyeIva ? 'con IVA' : 'antes de IVA'}` : 'sin definir'], ['Facturado con IVA', $p(x.facturadoNeto)], ...(x.pctFacturado !== null ? [['Avance del contrato', `${$p(x.avance)} (${(x.pctFacturado * 100).toFixed(1).replace('.', ',')} %)`]] : []), ['Recaudado', $p(x.recaudado)], ['Retenciones', $p(x.retenido)], ['Por cobrar', $p(x.porCobrar)], ...(x.garantiaRetenida ? [['Garantía retenida', $p(x.garantiaRetenida)]] : []), ...(x.anticipoDisponible ? [['Anticipo sin amortizar', $p(x.anticipoDisponible)]] : []), ...(x.porFacturar !== null ? [['Falta por facturar', $p(x.porFacturar)]] : [])]),
          ops([{ n: 'Ver sus facturas', v: 'facturas del proyecto ' + x.codigo }, { n: 'Abrir el proyecto', app: { abrir: 'proyecto', id: x.proyectoId } }]),
        ];
      },
      proyectos(q) {
        const l = N.resumenProyectos(E(), { empresaId: fE(q).empresaId, clienteId: q.cliente }).sort((a, b) => (q.porFacturar ? (b.porFacturar || 0) - (a.porFacturar || 0) : b.porCobrar - a.porCobrar));
        if (!l.length) return [txt(`No hay proyectos${de(q)}.`), ...(puede('proyecto.registrado') ? [ops([{ n: '📁 Crear uno', v: 'crea un proyecto' }])] : [])];
        return [txt(`${plural(l.length, 'proyecto', 'proyectos')}${de(q)}: ${$p(suma(l, (x) => x.facturadoNeto))} facturados y ${$p(suma(l, (x) => x.porCobrar))} por cobrar.`), ...informe({ nombre: 'proyectos', cols: ['Proyecto', 'Cliente', { n: 'Contratado', der: 1 }, { n: 'Facturado', der: 1 }, { n: 'Por cobrar', der: 1 }, { n: 'Por facturar', der: 1 }], filas: l.map((x) => [`${x.codigo} ${x.nombre}`, nCli(x.clienteId), x.valorContratado ? $p(x.valorContratado) : '—', $p(x.facturadoNeto), $p(x.porCobrar), x.porFacturar === null ? '—' : $p(x.porFacturar)]), crudas: l.map((x) => [`${x.codigo} ${x.nombre}`, nCli(x.clienteId), N.numExcel(x.valorContratado), N.numExcel(x.facturadoNeto), N.numExcel(x.porCobrar), x.porFacturar === null ? '' : N.numExcel(x.porFacturar)]), abre: l.map((x) => ({ abrir: 'proyecto', id: x.proyectoId })) })];
      },
      cliente(q) {
        const c = cli(q.cliente);
        rec.clienteId = c.id;
        const s = saldos({ cliente: c.id });
        const pagos = facturas().filter((f) => f.clienteId === c.id && !f.anulada && est(f) === 'pagada').map((f) => { const u = f.aplicaciones.filter((a) => !a.reversado).map((a) => a.fecha).sort().pop(); return u ? N.diasEntre(f.fechaEmision, u) : null; }).filter((x) => x !== null);
        const d0 = c.contactos[0] || {};
        const dato = { correo: ['El correo', d0.correo], telefono: ['El teléfono', d0.telefono], direccion: ['La dirección', c.direccion], plazo: ['El plazo de pago', `${c.plazoDias} días`], nit: ['El documento', `${c.tipoDocumento} ${c.documento}${c.dv !== null ? '-' + c.dv : ''}`] }[q.dato];
        return [
          ...(dato ? [txt(dato[1] ? `${dato[0]} de ${c.razonSocial} es **${dato[1]}**.` : `${c.razonSocial} no tiene ese dato registrado.`)] : []),
          kv(c.razonSocial, [['Documento', `${c.tipoDocumento} ${c.documento}${c.dv !== null ? '-' + c.dv : ''}`], ['Retiene', verRetiene({ renta: c.retieneRenta, iva: c.retieneIva, ica: c.retieneIca })], ['Plazo de pago', `${c.plazoDias} días`], ...(pagos.length ? [['Paga en promedio', `a los ${Math.round(suma(pagos, (x) => x) / pagos.length)} días de facturado`]] : []), ['Debe', `${$p(s.total)}${s.vencido ? ` (vencido ${$p(s.vencido)})` : ''}`], ...(c.contactos[0] ? [['Contacto', [c.contactos[0].nombre, c.contactos[0].correo, c.contactos[0].telefono].filter(Boolean).join(' · ') || '—']] : []), ['Municipio', c.municipio || '—'], ['Proyectos', Object.values(E().proyectos).filter((x) => x.clienteId === c.id).map((x) => x.codigo).join(', ') || 'ninguno']]),
          ops([{ n: 'Estado de cuenta', app: { abrir: 'estadoCuenta', id: c.id } }, { n: 'Editar', app: { abrir: 'cliente', id: c.id } }]),
        ];
      },
      clientes(q) {
        let l = Object.values(E().clientes);
        if (q.tipoRet) l = l.filter((c) => c[{ renta: 'retieneRenta', iva: 'retieneIva', ica: 'retieneIca' }[q.tipoRet]]);
        l.sort((a, b) => a.razonSocial.localeCompare(b.razonSocial));
        if (!l.length) return [txt(q.tipoRet ? `Ningún cliente practica ${RET[q.tipoRet]}.` : 'Aún no hay clientes.'), ...(puede('cliente.registrado') && !q.tipoRet ? [ops([{ n: '🏢 Crear uno', v: 'crea un cliente' }])] : [])];
        return [txt(`${l.length === 1 ? 'Hay 1 cliente' : `Hay ${l.length} clientes`}${q.tipoRet ? ` que ${l.length === 1 ? 'practica' : 'practican'} ${RET[q.tipoRet]}` : ''}.`), ...informe({ nombre: 'clientes', cols: ['Cliente', 'Documento', 'Plazo', { n: 'Debe', der: 1 }], filas: l.map((c) => [c.razonSocial, c.documento, `${c.plazoDias} días`, $p(saldos({ cliente: c.id }).total)]), crudas: l.map((c) => [c.razonSocial, c.documento, c.plazoDias, N.numExcel(saldos({ cliente: c.id }).total)]), abre: l.map((c) => ({ abrir: 'estadoCuenta', id: c.id })) })];
      },
      anticipos(q) {
        const l = Object.entries(E().saldosFavor).filter(([id, s]) => s.total > 0 && (!q.cliente || id === q.cliente)).flatMap(([id, s]) => Object.entries(s.porProyecto).filter(([, v]) => v > 0).map(([pid, v]) => [nCli(id), pid ? nPro(pid) : 'Saldo a favor general', v]));
        if (!l.length) return [txt(`No hay anticipos sin amortizar ni saldos a favor${de(q)}.`)];
        return [txt(`Hay ${$p(suma(l, (x) => x[2]))} en anticipos y saldos a favor${de(q)}.`), ...informe({ nombre: 'anticipos', cols: ['Cliente', 'De', { n: 'Disponible', der: 1 }], filas: l.map((x) => [x[0], x[1], $p(x[2])]), crudas: l.map((x) => [x[0], x[1], N.numExcel(x[2])]) })];
      },
      garantias(q) {
        const l = facturas().filter(filtro(q)).filter((f) => !f.anulada && tot(f).garantiaPendiente > 0);
        if (!l.length) return [txt(`No hay garantías retenidas pendientes${de(q)}.`)];
        return [txt(`Hay ${$p(suma(l, (f) => tot(f).garantiaPendiente))} en garantías retenidas${de(q)}.`), ...informe({ nombre: 'garantias', cols: ['Factura', 'Cliente', 'Proyecto', 'Liberación', { n: 'Garantía', der: 1 }], filas: l.map((f) => [f.consecutivo, nCli(f.clienteId), codPro(f.proyectoId), f.fechaLiberacionGarantia ? bonita(f.fechaLiberacionGarantia) : 'sin fecha', $p(tot(f).garantiaPendiente)]), crudas: l.map((f) => [f.consecutivo, nCli(f.clienteId), codPro(f.proyectoId), f.fechaLiberacionGarantia, N.numExcel(tot(f).garantiaPendiente)]), abre: l.map((f) => ({ abrir: 'factura', id: f.id })) })];
      },
      dso() {
        const r = N.resumenGeneral(E(), { ...esteAnio(), hoy: hoy(), ...fE({}) });
        return [txt(r.dso === null ? 'No hay facturas en los últimos 90 días para calcular los días de cobro.' : `La cartera equivale a **${plural(r.dso, 'día', 'días')}** de facturación (DSO de los últimos 90 días). Mientras más bajo, más rápido se cobra.`)];
      },
      numeracion() {
        const l = N.controlNumeracion(E(), hoy(), fE({}));
        if (!l.length) return [txt('Aún no hay resoluciones de facturación registradas.')];
        return [txt(l.map((r) => `Resolución ${r.numero}, prefijo ${r.prefijo || '(sin prefijo)'}: último registrado ${r.ultimo || 'ninguno'}, quedan ${r.disponibles} números.${r.huecos.length ? ` Faltan por registrar: ${r.huecos.slice(0, 20).join(', ')}${r.huecos.length > 20 ? '…' : ''}.` : r.registradas ? ' Sin saltos.' : ''}${r.alertas.length ? ' ⚠ ' + r.alertas.join(' ') : ''}`).join('\n')), ops([{ n: 'Abrir Reportes', app: { ir: 'reportes' } }])];
      },
      calcular(q) {
        const base = q.monto;
        const e = E();
        const x = pro(q.proyecto);
        const emp = e.empresas[(x && x.empresaId) || q.empresa || unaEmpresa()] || (q.cliente && !q.soloIva && varias() ? null : Object.values(e.empresas)[0]);
        if (!emp && varias()) return [txt('¿A nombre de cuál de sus empresas? Cambia el ICA y el régimen.'), ops(empresasActivas().map((y) => ({ n: y.razonSocial, consultaFija: { consulta: 'calcular', q: { ...q, empresa: y.id } } })))];
        const iva = q.iva || { modo: 'mas', ppm: 190000 };
        const b = iva.modo === 'incluido' ? Math.round((base * 1e6) / (1e6 + iva.ppm)) : base;
        const vIva = N.aplicarTarifa(b, iva.ppm);
        const filas = [['Base', $p(b)], [`IVA ${iva.ppm ? N.formatoTarifa(iva.ppm) : iva.modo}`, $p(vIva)], ['Total', $p(b + vIva)]];
        if (q.soloIva) return [kv('Cálculo del IVA', filas)];
        if (!q.cliente) return [kv('Cálculo', filas), txt('Para calcular las retenciones dígame el cliente: «¿cuánto me retiene Constructora X por 10 millones?».')];
        const r = N.sugerirRetenciones(e, { clienteId: q.cliente, empresaId: emp && emp.id, proyectoId: q.proyecto, fecha: hoy(), baseAntesIva: b, iva: vIva, conceptoRetencion: (x && x.conceptoRetencion) || (emp && emp.conceptoRetencion) || '' });
        const tr = suma(r.retenciones, (y) => y.valor);
        return [kv(`Si le factura a ${nCli(q.cliente)}`, [...filas, ...r.retenciones.map((y) => [`${RET[y.tipo]} (${N.formatoTarifa(y.ppm)})`, `− ${$p(y.valor)}`]), ['Neto por recibir', $p(b + vIva - tr)]]), txt((r.retenciones.length ? 'Es un estimado: lo definitivo es lo que el cliente practique.' : 'Según su ficha, este cliente no practica retenciones para esa base.') + (r.avisos.length ? ' ' + r.avisos.join(' ') : ''), 'tenue')];
      },
      porcentaje(q) {
        const v = N.aplicarTarifa(q.monto, q.ppm);
        return [kv('Cálculo', [['Valor', $p(q.monto)], [`El ${N.formatoTarifa(q.ppm)}`, $p(v)], ['Sumado', $p(q.monto + v)], ['Restado', $p(q.monto - v)]])];
      },
      iva(q) {
        const r = q.periodo || L.periodo('este mes', hoy());
        const m = metricas(q, r);
        return [txt(`${enPeriodo(r)} el IVA generado${de(q)} es de **${$p(m.iva + m.ivaNotas)}**.`), kv('', [['Base facturada', $p(m.base)], ['IVA de las facturas', $p(m.iva)], ['IVA de las notas', $p(m.ivaNotas)], ['IVA generado', $p(m.iva + m.ivaNotas)]]), txt('Es solo el IVA de lo facturado. Para la declaración falta restar el IVA descontable y el ReteIVA, que calcula su contador.', 'tenue')];
      },
      promedio(q) {
        const que = q.que;
        let r = q.periodo;
        if (!r || r.hasta.slice(0, 7) === r.desde.slice(0, 7)) {
          // Los meses completos que haya, hasta 12: el mes en curso bajaría el promedio
          const fin = N.sumarDias(hoy().slice(0, 8) + '01', -1);
          const primera = facturas().filter(filtro(q)).map((f) => f.fechaEmision).sort()[0];
          if (!primera || primera > fin) return [txt('Todavía no hay un mes completo de facturas para sacar un promedio.')];
          const hace12 = new Date(Date.UTC(+fin.slice(0, 4), +fin.slice(5, 7) - 12, 1)).toISOString().slice(0, 10);
          const desde = primera.slice(0, 8) + '01' > hace12 ? primera.slice(0, 8) + '01' : hace12;
          r = { desde, hasta: fin, nombre: `${campoMes.ver(desde.slice(0, 7))} a ${campoMes.ver(fin.slice(0, 7))}` };
        }
        const hasta = r.hasta > hoy() ? hoy() : r.hasta;
        const n = (+hasta.slice(0, 4) - +r.desde.slice(0, 4)) * 12 + +hasta.slice(5, 7) - +r.desde.slice(5, 7) + 1;
        const m = metricas(q, r);
        const v = que === 'recaudado' ? m.recibido : m.neto;
        return [txt(`En promedio se ${que === 'recaudado' ? 'reciben' : 'facturan'} **${$p(Math.round(v / n))}** al mes${de(q)}: ${$p(v)} en ${plural(n, 'mes', 'meses')} (${r.nombre})${que === 'recaudado' ? '' : ', con IVA y descontadas las notas'}.`)];
      },
      pagadores(q) {
        const g = {};
        for (const f of facturas().filter(filtro(q))) {
          if (f.anulada || tot(f).saldoExigible > 0) continue;
          const u = f.aplicaciones.filter((a) => !a.reversado).map((a) => a.fecha).sort().pop();
          if (u) (g[f.clienteId] = g[f.clienteId] || []).push([N.diasEntre(f.fechaEmision, u), N.diasEntre(f.fechaVencimiento, u)]);
        }
        const l = Object.entries(g).map(([id, x]) => ({ id, n: x.length, dias: Math.round(suma(x, (y) => y[0]) / x.length), tarde: Math.round(suma(x, (y) => y[1]) / x.length) })).sort((a, b) => (q.rapidos ? a.dias - b.dias : b.dias - a.dias));
        if (!l.length) return [txt('Todavía no hay facturas pagadas para medir los días de pago.')];
        const v = (x) => (x.tarde > 0 ? `${plural(x.tarde, 'día', 'días')} tarde` : x.tarde < 0 ? `${plural(-x.tarde, 'día', 'días')} antes` : 'a tiempo');
        return [txt(`El que ${q.rapidos ? 'más rápido' : 'más tarde'} paga es **${nCli(l[0].id)}**: a los ${l[0].dias} días de facturado.`), ...informe({ nombre: 'dias_de_pago', cols: ['Cliente', { n: 'Facturas pagadas', der: 1 }, { n: 'Días en pagar', der: 1 }, 'Frente al plazo'], filas: l.map((x) => [nCli(x.id), String(x.n), String(x.dias), v(x)]), abre: l.map((x) => ({ abrir: 'estadoCuenta', id: x.id })) })];
      },
      gerente(q) {
        const r = q.periodo || L.periodo('este mes', hoy());
        const m = metricas(q, r);
        const s = saldos(q);
        const top = N.carteraPorEdades(E(), hoy(), fE(q)).filas.filter((f) => f.vencido > 0).sort((a, b) => b.vencido - a.vencido).slice(0, 3);
        const prox = N.vencimientosProximos(E(), hoy(), 30, fE(q));
        const pr = N.resumenProyectos(E(), { empresaId: fE(q).empresaId, clienteId: q.cliente }).filter((x) => x.porFacturar > 0);
        const filas = [['Facturado neto', $p(m.neto)], ['Recibido en bancos', $p(m.recibido)], ['Retenciones practicadas', $p(m.retenido)], ['Cartera por cobrar hoy', $p(s.total)], ['De ella, vencida', `${$p(s.vencido)}${s.total ? ` (${Math.round((s.vencido / s.total) * 100)} %)` : ''}`], ['Vence en 30 días', $p(suma(prox, (f) => tot(f).saldoExigible))], ['Días promedio de cobro', m.dso === null ? '—' : String(m.dso)], ['Falta por facturar en contratos', $p(suma(pr, (x) => x.porFacturar))]];
        const cuerpo = [`Informe de facturación y cartera · ${r.nombre}${varias() ? ` · ${fE(q).empresaId ? nEmp(fE(q).empresaId) : 'todas las empresas'}` : ` · ${empresasActivas().map((x) => x.razonSocial).join('')}`}`, `Corte: ${bonita(hoy())}`, '', ...filas.map(([a, b]) => `• ${a}: ${b}`), ...(top.length ? ['', 'Mayores saldos vencidos:', ...top.map((f) => `• ${nCli(f.clienteId)}: ${$p(f.vencido)}`)] : [])].join('\n');
        ultimaTabla = { nombre: 'informe_gerencia', cols: ['Concepto', 'Valor'], filas };
        return [txt(`Informe para la gerencia, ${r.nombre}${de(q)}. Puede copiarlo o llevarlo a Excel.`), { t: 'copiar', texto: cuerpo }, ops([{ n: '⬇ Llevar a Excel', v: 'en excel' }, { n: 'Cartera en PDF', app: { reporte: 'cartera', formato: 'pdf' } }, { n: 'Libro de facturación en PDF', app: { reporte: 'libro', desde: r.desde, hasta: r.hasta, formato: 'pdf' } }])];
      },
      dv: (q) => [txt(`El NIT ${q.nit} lleva dígito de verificación **${N.digitoVerificacion(q.nit)}**: ${q.nit}-${N.digitoVerificacion(q.nit)}.`)],
      uvt(q) {
        const a = q.periodo ? Number(q.periodo.desde.slice(0, 4)) : Number(hoy().slice(0, 4));
        const u = E().parametros.uvt.find((x) => x.anio === a);
        return [txt(u ? `La UVT de ${a} es **${$p(u.valor)}** (${u.fuente || 'sin fuente'}).` : `No hay UVT registrada para ${a}. ${puede('parametro.registrado') ? `Dígame «registra la UVT de ${a}» cuando la DIAN la publique.` : 'La registra el administrador o el aprobador.'}`, u ? '' : 'aviso')];
      },
      bitacora(q) {
        let l = [...E().bitacora].reverse();
        if (q.usuario) l = l.filter((b) => b.usuario === q.usuario);
        if (q.tipo) l = l.filter((b) => b.tipo.startsWith(q.tipo));
        if (q.periodo) l = l.filter((b) => enRango(N.hoyColombia(Date.parse(b.fecha)), q.periodo));
        if (q.facturas && q.facturas.length) l = l.filter((b) => b.resumen.includes(fac(q.facturas[0]).consecutivo));
        if (!l.length) return [txt('No hay registros con esas condiciones.')];
        const n = q.n || 8;
        const quien = (b) => (E().usuarios[b.usuario] ? E().usuarios[b.usuario].nombre : 'Sistema');
        return [txt(`${l.length > n ? n === 1 ? 'El último registro' : `Los últimos ${n} de ${l.length} registros` : plural(l.length, 'registro', 'registros')}${q.usuario ? ` de ${E().usuarios[q.usuario].nombre}` : ''}${q.periodo ? ` (${q.periodo.nombre})` : ''}:`), ...informe({ nombre: 'bitacora', cols: ['Fecha', 'Quién', 'Qué'], filas: l.slice(0, 200).map((b) => [bonita(N.hoyColombia(Date.parse(b.fecha))), quien(b), b.resumen]) }, n)];
      },
      async integridad() {
        const v = await app.verificar();
        return [txt(v.ok ? `La bitácora está íntegra: ${v.eventos} registros encadenados, sin alteraciones.` : `Atención: ${v.motivo}`, v.ok ? 'bien' : 'malo')];
      },
      cierres: () => {
        const l = Object.keys(E().periodosCerrados).sort();
        return [txt(l.length ? `Meses cerrados: ${l.map((m) => campoMes.ver(m)).join(', ')}.` : 'No hay ningún mes cerrado.')];
      },
      conciliacion() {
        const x = parejasBanco();
        if (!x.recs.length) return [txt('Todos los recaudos están conciliados con el banco.', 'bien')];
        return [txt(`Hay ${plural(x.recs.length, 'recaudo', 'recaudos')} por conciliar, por ${$p(suma(x.recs, (r) => r.valor))}: ${x.seguras.length} con pareja segura en el extracto, ${x.dudosas.length} con varias, ${plural(x.grupos.length, 'caso', 'casos')} de pagos agrupados y ${x.sin.length} sin coincidencia.`), ops([...(x.seguras.length && puede('banco.conciliado') ? [{ n: '🏦 Conciliar las seguras', v: 'concilia los recaudos', primaria: true }] : []), { n: 'Abrir Conciliación', app: { ir: 'conciliacion' } }])];
      },
      comparar(q) {
        const r = q.periodo || L.periodo('este mes', hoy());
        const dias = N.diasEntre(r.desde, r.hasta) + 1;
        const mesCompleto = r.desde.endsWith('-01') && r.hasta === L.finMes(+r.hasta.slice(0, 4), +r.hasta.slice(5, 7));
        let ant;
        if (q.contra) ant = q.contra;
        else if (mesCompleto) {
          const meses = (+r.hasta.slice(0, 4) - +r.desde.slice(0, 4)) * 12 + +r.hasta.slice(5, 7) - +r.desde.slice(5, 7) + 1;
          const d = new Date(Date.UTC(+r.desde.slice(0, 4), +r.desde.slice(5, 7) - 1 - meses, 1)).toISOString().slice(0, 10);
          ant = { desde: d, hasta: N.sumarDias(r.desde, -1) };
        } else ant = { desde: N.sumarDias(r.desde, -dias), hasta: N.sumarDias(r.desde, -1) };
        const [a, b] = [metricas(q, r), metricas(q, ant)];
        const pct = (x, y) => (y ? `${x >= y ? '▲' : '▼'} ${Math.abs(((x - y) / y) * 100).toFixed(1).replace('.', ',')} %` : '—');
        const F = [['Facturado neto', 'neto'], ['Recibido en bancos', 'recibido'], ['Retenciones', 'retenido']].filter((x) => !(q.proyecto && x[1] === 'recibido')).concat(q.proyecto ? [['Recaudado', 'recaudado']] : []);
        const nAnt = q.contra ? mayus(q.contra.nombre) : 'Anterior';
        return [txt(`${mayus(r.nombre)} frente a ${q.contra ? q.contra.nombre : `el período anterior (${bonita(ant.desde)} a ${bonita(ant.hasta)})`}${de(q)}:`.replace('frente a el ', 'frente al ')), ...(r.hasta > hoy() ? [txt('Tenga en cuenta que este período aún no termina.', 'tenue')] : []), ...informe({ nombre: 'comparacion', cols: ['', { n: mayus(r.nombre), der: 1 }, { n: nAnt, der: 1 }, { n: 'Cambio', der: 1 }], filas: F.map(([n, k]) => [n, $p(a[k]), $p(b[k]), pct(a[k], b[k])]), crudas: F.map(([n, k]) => [n, N.numExcel(a[k]), N.numExcel(b[k]), pct(a[k], b[k])]) })];
      },
      cobro(q) {
        let l = q.facturas && q.facturas.length ? q.facturas.map(fac).filter((f) => !f.anulada && tot(f).saldoExigible > 0) : saldos(q).vencidas;
        const clienteId = q.facturas && q.facturas.length ? fac(q.facturas[0]).clienteId : q.cliente;
        if (!clienteId) {
          const v = N.carteraPorEdades(E(), hoy(), fE({})).filas.filter((f) => f.vencido > 0).slice(0, 6);
          return v.length ? [txt('¿A qué cliente le cobramos? Estos tienen saldo vencido:'), ops(v.map((f) => ({ n: nCli(f.clienteId), det: `${$p(f.vencido)} vencido`, v: 'redacta un cobro para ' + nCli(f.clienteId) })))] : [txt('Nadie tiene saldo vencido.', 'bien')];
        }
        const vencidas = l.length && l.every((f) => est(f) === 'vencida');
        if (!l.length) l = saldos({ cliente: clienteId }).lista.filter((f) => tot(f).saldoExigible > 0);
        if (!l.length) return [txt(`${nCli(clienteId)} no tiene saldo exigible.`, 'bien')];
        l.sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : 1));
        const emps = [...new Set(l.map((f) => E().empresas[f.empresaId].razonSocial))].join(' y ');
        const cuentas = cuentasUsadas();
        const cuerpo = [
          `Asunto: ${vencidas ? 'Facturas vencidas' : 'Recordatorio de pago'} – ${emps}`, '', `Señores\n${nCli(clienteId)}`, '',
          vencidas ? `Cordial saludo. Según nuestros registros, ${l.length === 1 ? 'la siguiente factura se encuentra vencida' : 'las siguientes facturas se encuentran vencidas'}:` : `Cordial saludo. Les recordamos ${l.length === 1 ? 'la siguiente factura pendiente' : 'las siguientes facturas pendientes'} de pago:`, '',
          ...l.map((f) => `• ${f.consecutivo}, del ${bonita(f.fechaEmision)}, ${est(f) === 'vencida' ? `venció el ${bonita(f.fechaVencimiento)} (${plural(N.diasEntre(f.fechaVencimiento, hoy()), 'día', 'días')})` : `vence el ${bonita(f.fechaVencimiento)}`}: ${$p(tot(f).saldoExigible)}`), '',
          `Total: ${$p(suma(l, (f) => tot(f).saldoExigible))}, antes de las retenciones que correspondan.`, '',
          'Agradecemos informarnos la fecha programada de pago. Si ya lo realizaron, por favor envíennos el soporte y la relación de retenciones practicadas.', '', 'Atentamente,', '', yo().nombre, emps,
        ].join('\n');
        rec.clienteId = clienteId;
        const co = cli(clienteId).contactos[0];
        return [txt(`Este es el cobro para ${nCli(clienteId)}. Revíselo y cópielo a su correo; yo no lo envío.${co && co.correo ? ` Correo registrado: ${co.correo}.` : ''}`), { t: 'copiar', texto: cuerpo }, ...(cuentas.length ? [txt('No incluí la cuenta bancaria: agréguela si hace falta.', 'tenue')] : [])];
      },
    };
    const frasePeriodo = (q) => (q.periodo ? ' ' + q.periodo.txt : '') + (q.cliente ? ' de ' + nCli(q.cliente) : '') + (q.proyecto ? ' del proyecto ' + codPro(q.proyecto) : '');
    function agrupar(q, r, que) {
      const g = {};
      const clave = { cliente: (f) => nCli(f.clienteId), proyecto: (f) => nPro(f.proyectoId), empresa: (f) => nEmp(f.empresaId), mes: (f, d) => d.slice(0, 7) }[q.grupo];
      for (const f of facturas().filter(filtro(q))) {
        const poner = (d, v) => { if (v && enRango(d, r)) g[clave(f, d)] = (g[clave(f, d)] || 0) + v; };
        if (que === 'facturado') {
          poner(f.fechaEmision, f.total);
          for (const n of f.notasCredito) poner(n.fecha, -n.valor);
          for (const n of f.notasDebito) poner(n.fecha, n.valor);
        } else for (const a of f.aplicaciones) {
          poner(a.fecha, a.valor);
          if (a.reversado && a.reversadoEl) poner(a.reversadoEl, -a.valor);
        }
      }
      let l = Object.entries(g).sort((a, b) => (q.grupo === 'mes' ? (a[0] < b[0] ? -1 : 1) : b[1] - a[1]));
      if (!l.length) return [txt(`No hay nada ${que} en ${r.nombre}.`)];
      const total = suma(l, (x) => x[1]);
      const ver = (k) => (q.grupo === 'mes' ? campoMes.ver(k) : k);
      const primero = q.ranking ? [txt(l[1] && l[1][1] === l[0][1] ? `Van iguales **${l[0][0]}** y **${l[1][0]}**, con ${$p(l[0][1])} cada uno.` : `El primero es **${l[0][0]}**, con ${$p(l[0][1])} ${que === 'facturado' ? 'facturados' : 'pagados'}.`)] : [];
      if (q.ranking && q.n) l = l.slice(0, q.n);
      return [...primero, txt(`${mayus(que)}${que === 'facturado' ? ' neto' : ''} por ${q.grupo}, ${r.nombre}${de(q)}: ${$p(total)}.`), ...informe({ nombre: `${que}_por_${q.grupo}`, cols: [mayus(q.grupo), { n: mayus(que), der: 1 }, { n: '%', der: 1 }], filas: l.map(([k, v]) => [ver(k), $p(v), ((v / total) * 100).toFixed(1).replace('.', ',') + ' %']), crudas: l.map(([k, v]) => [ver(k), N.numExcel(v), ((v / total) * 100).toFixed(1).replace('.', ',')]) })];
    }

    /* ═══════════ Reconocer qué se pide ═══════════ */
    const RE_REG = /\b(registr\w*|crea\w*|cree\w*|agreg\w*|anad\w*|ingres[ae]\w*|mete\w*|anot\w*|nuev[oa]|carg(a|ar|ue)\w*|subir?|sube|incluye|apunt\w*|quiero hacer|vamos a hacer|hacer un|hagamos)\b/;
    const RE_EDITA = /\b(cambi\w*|actualiz\w*|modific\w*|corrig\w*|corregir|pon(er|le|ga)?|ajusta\w*|edita\w*|marca\w*|ahora|ya no|deja de|dejo de|pasa\w* a|activa\w*|inactiva\w*|desactiva\w*|reactiva\w*|suspend\w*|termin[ao]\w*|liquid\w*|finaliz\w*|reanuda\w*)\b/;
    const RE_VER = /\b(muestra\w*|mostrar\w*|lista\w*|listado|ver|dame|dime|relacion|cuales|que|consulta\w*|busca\w*|trae\w*|informe|reporte|cuant[oa]s?|hay|quien)\b/;

    /** Palabras de la frase que ARKO no conoce y que podrían cambiar lo que se está pidiendo. */
    function extranas(p) {
      const nombres = [...Object.values(E().clientes).map((x) => x.razonSocial), ...Object.values(E().proyectos).map((x) => `${x.codigo} ${x.nombre} ${x.contrato}`), ...Object.values(E().usuarios).map((x) => `${x.nombre} ${x.usuario}`), ...Object.values(E().empresas).map((x) => x.razonSocial), ...cuentasUsadas(), ...Object.keys(alias())].flatMap(L.palabras);
      const propias = new Set(nombres);
      return L.palabras(p.t).filter((w) => {
        if (w.length < 4 || /\d/.test(w) || CONOCIDAS.has(w) || EN_VOCAB.has(w) || L.VACIAS.has(w) || propias.has(w)) return false;
        if (EN_VOCAB.has(corregirPalabra(w)) || EN_VOCAB.has(w.replace(/e?s$/, ''))) return false;
        if ((p.clienteId || p.proyectoId || (p.dudaCliente || []).length || p.dudaProyecto) && nombres.some((n) => L.parecido(w, n) >= 0.74)) return false;
        return !DETECTADAS.test(w);
      });
    }
    // Verbos y términos que las reglas de abajo reconocen por su raíz
    const DETECTADAS = /^(factur|registr|rejistr|regsitr|pag|cobr|recaud|abon|consign|transf|gir|deposit|deb|deud|adeud|venc|vence|vend|venta|client|proyect|reten|reteni|retien|rete|certific|concili|anticip|garant|not|anul|revers|clasific|reclasific|cierr|cerr|reabr|abr|compar|calcul|simul|export|descarg|muestr|mostr|list|busc|trae|resum|inform|report|numerac|consecut|salto|hueco|resoluc|audit|integr|alter|bitac|moviment|promedi|demor|tard|rotac|deposit|entr|recib|ingres|pend|agend|acept|reclam|acus|radian|cruz|amortiz|aplic|redact|escrib|prepar|cart|mensaj|recordator|contrat|dso|usuari|permis|contrasen|gener|declar|emit|liber|empres|gerenc|ejecutiv|junt|socio|pagador|mejor|flujo|esper|proyecc)/;

    /** Devuelve {accion}|{consulta,q}|{ir}|{saber}|{fijo} o null. El orden importa: va de lo específico a lo general. */
    function detectar(p) {
      const c = p.c;
      const tieneF = p.facturas.length || p.dudaFactura.length || p.sinRegistrar.length;
      const q = consultaBase(p);
      const con = (k, extra) => ({ consulta: k, q: { ...q, ...extra } });
      const acc = (k) => ({ accion: k });

      if (/^(hola|buen[oa]s?( dias| tardes| noches)?|que mas|hey|saludos)( arko)?[ .,]*$/.test(c)) return { fijo: 'saludo' };
      if (/^(muchas |mil )?gracias\b|^(excelente|genial|muy bien|perfecto|listo gracias)[ .]*$/.test(c)) return { fijo: 'gracias' };
      if (/\b(que (puedes|sabes|haces|puede) ?(hacer)?|en que (me )?(ayudas|puedes ayudar)|^((necesito|quiero|dame|un poco de) )*ayuda(me)?[ .]*$|^menu$|que comandos|como funcionas|quien eres|que eres|usas (internet|ia)|eres una ia)\b/.test(c)) return { fijo: 'ayuda' };
      if (/^(ya )?(me|nos) (pagaron|consignaron|abonaron)[ .]*$/.test(c)) return acc('recaudo');
      if (/^cuando (yo )?(te )?dig[ao]\b|\bme refiero a\b/.test(c)) return { fijo: 'alias' };
      if (/\b(excel|csv|exporta\w*|descarga\w*|hoja de calculo)\b/.test(c)) {
        if (/\blibro\b/.test(c)) return { fijo: 'reporte', cual: 'libro' };
        const sinTabla = c.replace(/\b(en|a|al|el|la|lo|los|las|un|excel|csv|exporta\w*|descarga\w*|hoja de calculo|por favor|eso|esto|dame|llevalo|pasalo|pasa|tabla|archivo|arko)\b|[.,]/g, '').trim();
        if (!sinTabla && ultimaTabla) return { fijo: 'excel' };
        const otro = sinTabla ? detectar({ ...p, c: c.replace(/\b(exporta\w*|descarga\w*|en|a) ?(un )?(excel|csv)?\b/g, ' ').replace(/\s+/g, ' ').trim() + ' lista' }) : null;
        return otro && otro.consulta ? { ...otro, excel: true } : { fijo: 'excel' };
      }

      if (/\b(deshac\w*|deshaz|quit\w*|anul\w*|suelt\w*|revers\w*)\b.*\bconcilia/.test(c)) return { fijo: 'desconciliar' };
      if (!p.pregunta && /\b(anul\w*|quit\w*|elimin\w*|borr\w*|deshac\w*)\b.*\bregistro\b/.test(c) && (tieneF || /\b(facturas?|notas?)\b/.test(c))) return acc('anularRegistro');
      // Lo que ARKO no hace
      if (/\b(contrasena|clave|password)\b/.test(c) && !/certificad|cufe/.test(c)) return p.pregunta && /olvid|recuper/.test(c) ? { saber: true } : { fijo: 'usuarios' };
      if (/\busuarios?\b|\b(rol|roles|permisos?)\b/.test(c)) return /\b(que|cual|para que|explica|significa|como)\b/.test(c) && !RE_REG.test(c) ? { saber: true } : { fijo: 'usuarios' };
      if (/\b(borr[ae]\w*|elimin\w*|suprim\w*|quita\w* (la|el|esa|ese) (factura|pago|cliente|recaudo|proyecto))\b/.test(c)) return { fijo: 'borrar' };

      // Preguntas de «cómo se hace» y «qué es»
      if (/^(?:arko |oye |y )?(como|que es|que son|que significa|para que|por que|explica\w*|cual es la diferencia|que pasa si|cada cuanto|donde (veo|encuentro|esta|se|registro|puedo))\b/.test(c) && !/^(?:y )?como (va|vamos|esta|estan|van|estamos|quedo|sigue)\b/.test(c) && !/^por que (se )?(valor|cuanto)/.test(c)) return { saber: true };

      const verbo = !p.pregunta;
      if (p.monto && p.porciento !== undefined && /\d ?% (de|sobre|del|a)\b/.test(c) && !/\b(iva|garantia|reten\w*|rete\w*|descuento|nota|factur\w*|contrat\w*|proyecto|anticipo|pag\w*)\b/.test(c)) return con('porcentaje', { monto: p.monto, ppm: p.porciento });
      // Acciones
      if (/\breabr\w*|\bvuelv\w* a abrir\b.*\b(mes|periodo)/.test(c)) return acc('reabrir');
      if (verbo && /\b(cierr\w*|cerrar|cierre)\b/.test(c) && (/\b(mes|periodo)\b/.test(c) || (p.periodo && p.periodo.desde.slice(0, 7) === p.periodo.hasta.slice(0, 7)))) return acc('cerrar');
      if (/\b(meses|periodos?|mes)\b.*\bcerrad/.test(c)) return con('cierres');
      if (verbo && /\brevers\w*|\bdeshac\w*|\bdeshaz\b|\brebot\w*|\bdevuelve el (pago|recaudo)\b/.test(c)) return acc('reversar');
      if (verbo && (/\breclasific\w*/.test(c) || (tieneF && /\b(pas[ae]\w*|mueve\w*|mover|cambia\w*)\b/.test(c) && (p.proyectoId || /\b(proyecto|obra)\b/.test(c))))) return acc('reclasificar');
      const malHecho = /\b(mal (registrad|digitad|hech|escrit|cargad|ingresad)\w*|(quedo|esta|quedaron|estan) mal|equivocad\w*|me equivoque|por error|errad[oa])\b/.test(c);
      if (verbo && /\bgarantias?\b/.test(c) && tieneF && /\b(liber\w*|cobr\w*|desde|devuelv\w*|entreg\w*)\b/.test(c)) return acc('garantia');
      if (verbo && !/\bnotas?\b|\bclientes?\b|\bplazo\b/.test(c) && (malHecho || /\b(corrig\w*|corregir|edit\w*|modific\w*|cambi\w*|actualiz\w*)\b/.test(c))) {
        if (/\b(pagos?|recaudos?|abonos?|consignacion)\b/.test(c)) return { fijo: 'corregirPago' };
        if (tieneF || /\bfacturas?\b/.test(c)) return { fijo: 'corregirFactura' };
      }
      if (/\bcertificad/.test(c)) return verbo && !RE_VER.test(c) && !/\b(sin|falta\w*|pendientes?)\b/.test(c) ? acc('certificado') : con('certificados');
      if (/\bconcili\w*/.test(c)) return verbo && /\b(concilia\w*|cruza\w*)\b/.test(c) && !/\b(sin|por|pendientes?|falta\w*)\b conciliar|\bpendientes?\b/.test(c) && !RE_VER.test(c) ? acc('conciliar') : con('conciliacion');
      if (verbo && /\bextracto\b/.test(c)) return { fijo: 'adjuntar' };
      if (/\bnotas?\b.*\b(credito|debito)\b|\b(credito|debito)\b.*\bnotas?\b/.test(c) && verbo && !/^(ver|muestra|lista)/.test(c)) return acc('nota');
      if (verbo && /\banul(a|ar|e|ala|emos)\b/.test(c)) return acc('nota');
      if (verbo && /^(por favor )?cancel(a|ar|e) (la )?(factura|fe\b|[a-z]{1,4}-?\d)/.test(c)) return { fijo: 'cancelaFactura' };
      if (verbo && (/\b(acuse|radian)\b|\brecibo del (bien|servicio)\b/.test(c) || (tieneF && /\b(acept(o|ada|aron|acion)|reclam(o|aron|ada))\b/.test(c)) || (/\baceptacion (tacita|expresa)\b/.test(c) && RE_REG.test(c)))) return acc('radian');
      if (verbo && /\b(aplic\w*|cruz[ae]\w*|amortiz\w*|us[ae]r?|descuent\w*)\b.*\b(anticipo|saldo a favor)\b/.test(c)) return acc('favor');
      if (/\b(anticipos?|saldos? a favor)\b/.test(c) && (p.pregunta || !p.monto) && !RE_REG.test(c) && !/\b(recib|entro|consign|dio|dieron|giro)/.test(c)) return con('anticipos');

      if (/\b(redact\w*|escrib\w*|prepara\w*|carta|mensaje|recordatorio|cobrale|cobrarle|cobro para|correo de cobro)\b/.test(c) && /\b(cobr\w*|carta|mensaje|recordatorio|pago|correo|vencid\w*)\b/.test(c) && !RE_EDITA.test(c)) return con('cobro');

      const pagoPasado = /\b(pago|pagaron|abono|abonaron|consigno|consignaron|transfirio|transfirieron|giro|giraron|cancelo|cancelaron|nos llego|entro|entraron|ingreso|ingresaron|recibi|recibimos|pagada|pagaron|recaudo|anticipo|pagos|deposito|depositaron)\b/;
      const sujetoPago = p.monto || tieneF || p.clienteId || (p.dudaCliente && p.dudaCliente.length);
      if (verbo && pagoPasado.test(c) && !/^(ver|muestra|lista|dame|informe|reporte|busca)/.test(c) && !/\b(facturas?|cuentas?) (pagadas?|sin pagar)\b|\bplazo\b|\bdias de pago\b/.test(c) && (RE_REG.test(c) || sujetoPago) && !(/^(crea\w*|agrega\w*|nuevo) (el |un |al )?(cliente|proyecto)/.test(c)) && !/^(recaudo|pagos?|anticipos?) (de|del|en) /.test(c + (p.monto ? '' : ' ')) ) return acc('recaudo');
      if (verbo && p.monto && /^(anticipo|pago|abono|recaudo)\b/.test(c)) return acc('recaudo');

      if (verbo && /\b(resolucion)\b/.test(c) && (RE_REG.test(c) || /\bprefijo\b/.test(c))) return acc('resolucion');
      if (verbo && /\buvt\b/.test(c) && (RE_REG.test(c) || /\bqued/.test(c))) return acc('uvt');
      if (verbo && /\bconceptos? de retencion\b/.test(c) && (RE_REG.test(c) || RE_EDITA.test(c))) return { fijo: 'concepto' };
      // «factura de hoy al roble por 3 millones más iva»: con cliente, valor e IVA es una factura nueva
      if (verbo && !tieneF && p.monto && /^(una |la )?(nueva )?factura (de|a|al|para|por)\b/.test(c) && (p.iva || p.clienteId) && q.min === undefined && q.max === undefined && !q.estado) return acc('factura');
      const obj = objeto(c);
      if (verbo && RE_REG.test(c) && obj) return acc(obj);
      if (verbo && /\b(le )?(factur(e|amos|o)|emit(i|imos|io)|hicimos una factura)\b/.test(c) && (p.monto || tieneF) && !RE_VER.test(c)) return acc('factura');

      const editaCliente = /\b(plazo|correo|email|telefono|celular|direccion|retiene|retener|retenedor|agente|gran empresa)\b/.test(c) || /\b(inactiva|desactiva|reactiva|activa)\w* (al |el )?cliente\b/.test(c);
      if (verbo && RE_EDITA.test(c) && (p.proyectoId || p.dudaProyecto || /\b(proyecto|obra)\b/.test(c)) && !editaCliente) return acc('proyectoEditar');
      if (verbo && (editaCliente || /\b(cliente|datos)\b/.test(c)) && (RE_EDITA.test(c) || (editaCliente && p.clienteId && /\b(es|son|retiene|a \d)\b/.test(c) && !RE_VER.test(c)))) return acc('clienteEditar');

      // Ir a una pantalla
      const v = /\b(abr\w*|ir|ve|vamos|lleva\w*|entra\w*|pantalla|modulo|seccion|vete|quiero ver)\b/.test(c) && !tieneF ? VISTAS.find((x) => x[2].test(c)) : null;
      if (v && !p.clienteId && !p.proyectoId && !q.estado) return { ir: v[0] };
      if (/\b(abr\w*|muestrame)\b/.test(c) && p.facturas.length === 1) return { fijo: 'abrirFactura' };
      if (/\bestado de cuenta\b/.test(c) && p.clienteId && /\babr\w*|imprim\w*/.test(c)) return { fijo: 'estadoCuenta' };

      // Consultas
      if (/\b(pendientes?|agenda|resumen) (de |para |del )?(hoy|dia|el dia)\b|\bque (tengo|hay|tenemos|me falta|debo|toca) (pendiente|para hoy|hacer|por hacer)\b|^(pendientes|mis pendientes|resumen|novedades|alertas|que hay de nuevo|como vamos|como estamos)[ .]*$/.test(c)) return con('pendientes');
      if (/\b(informe|resumen|reporte|panorama|balance)\b.*\b(gerente|gerencia|junta|socios|ejecutivo|general|del mes|mensual|(este|el) mes)\b/.test(c) || (/\b(informe|resumen|reporte)\b/.test(c) && p.periodo && !/\b(factur\w*|pagos?|recaud\w*|reten\w*|cartera|iva|clientes?|proyectos?|hoy|dia)\b/.test(c))) return con('gerente');
      if (/\bdigito de verificacion\b|\bdv\b/.test(c)) {
        const n = p.doc ? p.doc.numero : (/(\d[\d.]{4,14}\d)/.exec(p.t) || [])[1];
        return n ? con('dv', { nit: N.limpiarNit(n) }) : { fijo: 'pideNit' };
      }
      if (/\buvt\b/.test(c)) return con('uvt');
      if (p.monto && /\b(cuanto|calcul\w*|simul\w*|si (le )?factur\w*|neto)\b/.test(c) && /\b(reten\w*|retien\w*|neto|rete\w*|iva|factur\w*)\b/.test(c)) return con('calcular', { monto: p.monto, iva: p.iva, soloIva: /\biva\b/.test(c) && !/\b(reten|retien|neto)/.test(c) && !p.clienteId });
      if (/\b(integridad|alterad|integra)\w*/.test(c)) return con('integridad');
      if (/\b(bitacora|auditoria|quien (registro|hizo|creo|reverso|anulo|cambio)|que (hizo|registro|hicieron|se registro|se hizo)|ultim[oa]s (movimientos|registros|acciones|cambios))\b/.test(c)) return con('bitacora', { usuario: usuarioEn(c), tipo: (/\bfactur/.test(c) && 'factura.registrada') || (/\b(pagos?|recaudos?)\b/.test(c) && 'recaudo.') || (/\bnotas?\b/.test(c) && 'nota.') || (/\bclientes?\b/.test(c) && 'cliente.') || (/\bproyectos?\b/.test(c) && 'proyecto.') || undefined, n: q.n || (/\bla ultima\b|\bel ultimo\b/.test(c) ? 1 : undefined) });
      if (/\bpromedios?\b/.test(c) && !/\bdias\b|\bcobro\b|\bcartera\b/.test(c)) return con('promedio', { que: /\b(recaud\w*|recib\w*|entr\w*|cobr\w*|pag\w*|ingres\w*)\b/.test(c) ? 'recaudado' : 'facturado' });
      if (/\biva\b/.test(c) && !p.monto && !/\brete\w*|\bretuv\w*|\bcertific\w*/.test(c)) return con('iva');
      if (p.meses.length === 2 && /\bcompar\w*|\bfrente\b|\bversus\b|\bvs\b|\bcontra\b|\bdiferencia\b/.test(c)) {
        const [a, b] = p.meses.map((m) => L.periodo('de ' + m, hoy()));
        return con('comparar', a.desde < b.desde ? { periodo: b, contra: a } : { periodo: a, contra: b });
      }
      if (/\bcompar\w*|\bfrente al\b|\brespecto (al|del)\b|\bversus\b/.test(c)) return con('comparar', q.periodo && /anterior|pasado/.test(q.periodo.txt || '') && ultimaConsulta ? { periodo: ultimaConsulta.q.periodo } : ultimaConsulta && !q.periodo ? { periodo: ultimaConsulta.q.periodo, cliente: q.cliente || ultimaConsulta.q.cliente, proyecto: q.proyecto || ultimaConsulta.q.proyecto } : {});
      if (/\b(numeracion|consecutivos?|numeros? (de facturas? )?(que )?(faltan?|disponibles)|saltos|huecos|resolucion(es)?|faltan? (numeros|facturas))\b/.test(c)) return con('numeracion');
      if (/\bgarantias?\b/.test(c)) return con('garantias');
      if (/\b(paga|pagan|pagador(es)?|pagado)\b.*\b(mas )?(tarde|rapido|demorad\w*|puntual\w*)\b|\b(mejor(es)?|peor(es)?) pagador(es)?\b|\bmas (se )?demora\w* (en|para) pagar\b/.test(c)) return con('pagadores', { rapidos: /\b(rapido|mejor|mejores|puntual\w*)\b/.test(c) });
      const m60 = /\b(\d{1,3}) (dias|meses)\b/.exec(c);
      if (m60 && /\bno (me |nos )?(ha|han|haya|hayan) (pagado|cancelado)|\bsin pagar|\b(vencid|mora|atras|retras)\w*|\bdeb(e|en|iendo)\b/.test(c) && !/\b(ultim|proxim)/.test(c)) return con('lista', { dias: Number(m60[1]) * (m60[2] === 'meses' ? 30 : 1), estado: undefined, periodo: undefined, porVencimiento: undefined, orden: 'antiguas', n: undefined });
      if (/\b(mejor(es)?|principal(es)?|top|ranking)\b.*\bclientes?\b|\bclientes?\b.*\b(que )?(mas|mayor)\b.*\b(compr\w*|factur\w*|vend\w*|ventas)|\bclientes? (mas )?(grandes?|importantes?)\b|\ba (quien|que cliente|cual cliente)\b.*\bfactur\w*|\bquien(es)? (nos )?(ha |han )?(compr\w*) mas\b/.test(c) && !/\b(deb\w*|vencid\w*|mora|deud\w*)\b/.test(c)) return con('facturado', { grupo: 'cliente', ranking: true });
      if (/\b(quien|que cliente|cual cliente|cliente que)\b.*\bmas (nos )?(ha |han )?pag\w*|\bquien (nos )?(paga|ha pagado) mas\b/.test(c)) return con('recaudado', { grupo: 'cliente', ranking: true });
      if (/\b(dso|dias (promedio )?de (cobro|cartera)|cuanto (se |nos )?(demor|tard)\w*|rotacion)\b/.test(c)) return p.clienteId ? con('cliente') : con('dso');
      if (/\b(quien(es)?|cuales? clientes?|que clientes?|top|mayores|principales|peores)\b.*\b(deb\w*|deudor\w*|deuda\w*|mora|atrasad\w*|vencid\w*)\b|\bquien(es)? (nos )?(no (nos )?(ha|han) (pagado|cancelado)|esta\w* (en mora|atrasad\w*))\b|\bdeudores\b|\bmorosos\b|\bmas (nos )?deben?\b/.test(c)) return con('deudores', { vencido: /\b(vencid|mora|atrasad|moros)|no (nos )?(ha|han) pagado/.test(c) });
      if (tieneF && !p.sinRegistrar.length && p.facturas.length) return con('factura');
      if (tieneF && p.dudaFactura.length) return { fijo: 'dudaFactura' };
      if (tieneF) return { fijo: 'sinFactura' };
      if (/\bque (facturas )?(se )?venc\w*|\bvencimientos?\b|\bvencen\b|\bpor vencer\b|\bpor vencerse\b|\b(va|van) a (entrar|pagar)\b|\bflujo\b|\besperamos recibir\b|\b(proyecci\w*|pronostico|estimado) (de |del )?(recaudos?|ingresos?|cobros?|pagos?|caja)\b/.test(c)) {
        const m = /\b(\d{1,3}) dias\b/.exec(c);
        return con('vencen', { dias: m ? Number(m[1]) : undefined });
      }
      if (/\b(reten\w*|retuv\w*|retien\w*|rete(fuente|iva|ica))\b/.test(c)) {
        if (/\bclientes?\b/.test(c) && /\bretien\w*/.test(c)) return con('clientes', { tipoRet: tipoRet(c) || (/\bica\b/.test(c) ? 'ica' : /\biva\b/.test(c) ? 'iva' : 'renta') });
        if (p.clienteId && /\bretiene\b/.test(c)) return con('cliente');
        return con('retenido', { tipoRet: tipoRet(c) });
      }
      const grupo = /\bpor (cada )?clientes?\b/.test(c) ? 'cliente' : /\bpor (cada )?(proyectos?|obras?)\b/.test(c) ? 'proyecto' : /\bpor (cada )?empresas?\b/.test(c) ? 'empresa' : /\bpor mes(es)?\b|\bmes a mes\b|\bmensual/.test(c) ? 'mes' : undefined;
      if (/\bfactur(ado|amos|e|ada|aron|acion|o|ar)\b|\bventas?\b|\bvendi\w*/.test(c) && !/\bpor facturar\b|\bfalta\w* (por )?facturar\b/.test(c)) return con('facturado', { grupo });
      if (/\b(recaud\w*|cobramos|cobrado|entro|entraron|ingresos?|recibimos|pagaron|pagos?|pagado|abonos?)\b/.test(c) && !/\bfacturas\b/.test(c)) return con('recaudado', { grupo });
      if (/\bproyectos\b|\bobras\b|\b(por|falta\w*) (por )?facturar\b/.test(c) && !p.proyectoId) return con('proyectos', { porFacturar: /facturar/.test(c) });
      if (p.proyectoId && !/\bfacturas\b|\bdebe\w*|\bcartera\b|\bsaldo/.test(c)) return con('proyecto');
      if (/\bfacturas?\b/.test(c)) return con('lista');
      if (/\b(debe|deben|deuda|saldos?|cartera|por cobrar|estado de cuenta|adeuda|nos falta cobrar)\b/.test(c)) return con('saldo');
      if (/\bvencid[oa]s?\b/.test(c)) return con('lista', { estado: 'vencida' });
      if (/\bclientes\b/.test(c) || /^(el )?cliente$/.test(c)) return con('clientes');
      if (p.clienteId && (/\b(cliente|datos|nit|correo|telefono|plazo|informacion|ficha|contacto|quien es|como va)\b/.test(c) || c.split(' ').length <= 5)) return con('cliente', { dato: (/\b(correo|email)\b/.test(c) && 'correo') || (/\b(telefono|celular)\b/.test(c) && 'telefono') || (/\bdireccion\b/.test(c) && 'direccion') || (/\bplazo\b/.test(c) && 'plazo') || (/\bnit\b/.test(c) && 'nit') || undefined });
      if (p.pregunta && buscarSaber(c)) return { saber: true };
      return null;
    }
    const objeto = (c) => {
      const m = [...c.matchAll(/\b(facturas?|clientes?|proyectos?|obras?|empresas?|resolucion|pagos?|abonos?|recaudos?|anticipos?|notas?|uvt)\b/g)].map((x) => x[1]);
      const k = { factura: 'factura', cliente: 'cliente', proyecto: 'proyecto', obra: 'proyecto', empresa: 'empresa', resolucion: 'resolucion', pago: 'recaudo', abono: 'recaudo', recaudo: 'recaudo', anticipo: 'recaudo', nota: 'nota', uvt: 'uvt' };
      return m.length ? k[m[0].replace(/s$/, '')] : null;
    };
    const usuarioEn = (c) => {
      if (/\b(hice|registre|yo|mis)\b/.test(c)) return yo().id;
      const u = L.entidades(c, Object.values(E().usuarios), (x) => x.nombre, (x) => [x.usuario], DE_ORDEN);
      return L.claro(u) ? L.claro(u).id : undefined;
    };
    function consultaBase(p) {
      const c = p.c;
      const q = { cliente: p.clienteId, empresa: p.empresaId, proyecto: p.proyectoId, facturas: p.facturas, periodo: p.periodo || undefined, n: p.n };
      if (/\b(dolares|usd|euros|eur|moneda extranjera|otra moneda)\b/.test(p.c || p.t)) q.extranjera = true;
      if (/\b(vencidas?|en mora|atrasadas?)\b/.test(c)) q.estado = 'vencida';
      else if (/\b(anuladas?)\b/.test(c)) q.estado = 'anulada';
      else if (/\b(sin pagar|por cobrar|pendientes?|no pagadas|sin cobrar|con saldo|abiertas|no (?:nos |me )?(?:ha|han) (?:pagado|cancelado)|nos deben|debe|deben)\b/.test(c)) q.estado = 'pendientes';
      else if (/\b(pagadas?|cobradas?|canceladas|(?:ha|han) (?:pagado|cancelado)|ya pag\w+)\b/.test(c)) q.estado = 'pagada';
      else if (/\b(con abonos?|abonadas|parciales)\b/.test(c)) q.estado = 'con_abonos';
      else if (/\breclam/.test(c)) q.estado = 'en_reclamo';
      else if (/\baceptadas\b/.test(c)) q.estado = 'aceptada';
      if (p.monto && /\b(mas|mayor(es)?|superior(es)?|encima|por encima) (de|a|que)\b/.test(c)) q.min = p.monto;
      if (p.monto && /\b(menos|menor(es)?|inferior(es)?|debajo|por debajo) (de|a|que)\b/.test(c)) q.max = p.monto;
      if (/\b(mas grandes|mayor valor|mas altas|mayores)\b/.test(c) && q.min === undefined) q.orden = 'mayor';
      if (/\b(mas pequenas|menor valor|menores)\b/.test(c) && q.max === undefined) q.orden = 'menor';
      if (/\bvenc(e|en|ieron|ian)\b/.test(c)) q.porVencimiento = true;
      if (!q.n && /\bultim[oa] (factura|pago|abono|recaudo|consignacion|anticipo)\b/.test(c)) q.n = 1;
      return q;
    }

    /* ═══════════ Ayuda ═══════════ */
    function buscarSaber(t) {
      const w = L.palabras(t).filter((x) => !L.VACIAS.has(x) && x.length > 2 && !/^(como|que|cual|donde|cuando|para|hago|hace|puedo|debo|significa|explica\w*|son|hacer|arko|usted|quiero|saber|hay|esta|este|sirve|registro|registrar)$/.test(x));
      if (!w.length) return null;
      const r = SABER.map((s) => {
        const claves = L.palabras(s.claves);
        const titulo = L.palabras(s.t);
        let p = 0;
        for (const x of w) {
          const a = Math.max(0, ...claves.map((y) => L.parecido(x, y)));
          const b = Math.max(0, ...titulo.map((y) => L.parecido(x, y)));
          p += Math.max(a, b * 0.9);
        }
        return { s, p: p / w.length };
      }).sort((a, b) => b.p - a.p);
      return r[0].p >= 0.5 ? r : null;
    }
    function saber(p) {
      const r = buscarSaber(p.c);
      if (!r) return null;
      const s = r[0].s;
      const o = [];
      if (s.haz) o.push(...s.haz.filter((h) => !h.tipo || puede(h.tipo)).map((h) => ({ n: h.n, v: h.v })));
      if (s.ir) o.push({ n: `Abrir ${VISTAS.find((v) => v[0] === s.ir)[1]}`, app: { ir: s.ir } });
      const otros = r.slice(1).filter((x) => x.p >= 0.6 && x.p >= r[0].p - 0.15).slice(0, 2).map((x) => ({ n: x.s.t, v: x.s.t, tenue: true }));
      return [txt(`**${s.t}**\n${s.r}`), ...(o.length || otros.length ? [ops([...o, ...otros])] : [])];
    }

    const FIJOS = {
      saludo: () => bienvenida(true),
      gracias: () => [txt('Con gusto. Aquí estoy para lo que necesite.')],
      ayuda: () => [
        txt('Soy ARKO, su asistente de ARKEN PAY. Trabajo dentro de este equipo, con reglas propias: no uso internet ni inteligencia artificial, y lo que me escribe no sale de aquí.\nPídame las cosas con sus palabras. Pregunto lo que falte, le muestro un resumen y solo registro cuando usted confirma. Con su usuario puedo:'),
        ops(Object.values(ACC).filter((a) => !a.oculta && puede(a.tipo)).map((a) => ({ n: `${a.ic} ${a.n}`, accion: a.k }))),
        txt('También consulto cartera, vencimientos, recaudos, retenciones y proyectos, comparo períodos, llevo tablas a Excel, redacto cobros y explico términos como CUFE o RADIAN. En la pestaña «Qué sé hacer» hay más ejemplos.'),
      ],
      excel: async () => {
        if (!ultimaTabla) return [txt('Primero pídame una consulta, por ejemplo «facturas vencidas», y luego la llevo a Excel.')];
        const x = ultimaTabla;
        await app.exportar(`ARKEN_PAY_${x.nombre}_${hoy()}.csv`, N.csv(x.filas, x.cols.map((c, i) => ({ titulo: c || ' ', valor: (f) => f[i] }))));
        return [txt(`Preparé el archivo para Excel con ${plural(x.filas.length, 'fila', 'filas')}.`, 'bien')];
      },
      reporte: async (i) => (await app.reporte(i.cual), [txt('Preparé el libro de facturación para Excel.', 'bien')]),
      usuarios: () => [txt('Los usuarios, roles y contraseñas los maneja el administrador directamente en Configuración. Por seguridad yo no los toco, y no me escriba contraseñas aquí.', 'aviso'), ops([{ n: 'Abrir Configuración', app: { ir: 'configuracion' } }])],
      borrar: (i, p) => {
        const f = p.facturas[0] || (/factura/.test(p.c) ? rec.facturaId : null);
        return [txt('En ARKEN PAY nada se borra, porque los soportes contables se conservan. Se corrige así:\n• Una factura mal digitada: un aprobador anula el registro y se registra bien.\n• Una factura que no va: con una nota crédito (concepto 2 si se anula).\n• Un pago, con una reversión que aprueba otra persona.\n• Un cliente o un proyecto que ya no se usa se deja inactivo o terminado.'), ops([{ n: '🧹 Quedó mal digitada', v: `corrige la factura ${f && fac(f) ? fac(f).consecutivo : ''}`.trim() }, { n: '📝 Anular una factura', v: `anula la factura ${f && fac(f) ? fac(f).consecutivo : ''}`.trim() }, { n: '↩️ Reversar un pago', v: 'reversa un pago' }])];
      },
      desconciliar: () => [txt('La conciliación se deshace en el detalle del pago: abra Recaudos, escoja el pago y use «Deshacer conciliación». Queda el motivo en la bitácora.'), ops([{ n: 'Abrir Recaudos', app: { ir: 'recaudos' } }])],
      corregirPago: () => [txt(`Un pago registrado no se edita: un aprobador distinto de quien lo registró lo reversa, con su motivo, y se registra de nuevo bien. ${rol('aprobador') ? '' : quienRol('aprobador')}`.trim()), ops([...(puede('recaudo.reversado') ? [{ n: '↩️ Reversar el pago', v: 'reversa un pago' }] : []), { n: 'Abrir Recaudos', app: { ir: 'recaudos' } }])],
      corregirFactura: (i, p) => {
        const f = p.facturas.length ? fac(p.facturas[0]) : null;
        const n = f ? f.consecutivo : '';
        return [
          txt(`Una factura registrada no se edita, para que nadie cambie lo ya contado. Según lo que esté mal${n ? ` en la ${n}` : ''}:\n• Quedó mal digitada aquí (número, valor, fecha, cliente): un aprobador anula el registro y se registra de nuevo.\n• La factura misma salió mal ante la DIAN: su proveedor emite una nota crédito y se registra aquí.\n• Solo quedó en otro proyecto: un aprobador la pasa al correcto.`),
          ops([...(puede('factura.registro_anulado') ? [{ n: '🧹 Anular el registro', v: `anula el registro de la factura ${n}`.trim() }, { n: '🔀 Cambiar de proyecto', v: `reclasifica la factura ${n}`.trim() }] : []), ...(rol('facturacion') ? [{ n: '📝 Registrar una nota crédito', v: `registra una nota crédito${n ? ` a la factura ${n}` : ''}` }] : []), ...(f ? [{ n: `Abrir la ${n}`, app: { abrir: 'factura', id: f.id } }] : [])]),
          ...(rol('aprobador') ? [] : [txt(quienRol('aprobador'), 'tenue')]),
        ];
      },
      adjuntar: () => [txt('Adjunte el extracto en CSV, con las columnas fecha, descripción, referencia y valor (con sus títulos sirven en cualquier orden). También puede arrastrarlo a esta ventana.'), ops([{ n: '📎 Adjuntar', app: { adjuntar: true } }])],
      cancelaFactura: (i, p) => {
        const n = p.facturas[0] ? fac(p.facturas[0]).consecutivo : p.sinRegistrar[0] || '';
        return [txt(`¿Quiere decir que la factura ${n} ya se pagó, o que hay que anularla?`), ops([{ n: '💵 Se pagó', v: `registra el pago de la factura ${n}` }, { n: '📝 Hay que anularla', v: `anula la factura ${n}` }])];
      },
      concepto: () => [txt('Las tarifas de retención se cambian en Configuración, con su norma. Las facturas ya registradas no cambian.'), ops([{ n: 'Abrir Configuración', app: { ir: 'configuracion' } }])],
      pideNit: () => [txt('Dígame el NIT, por ejemplo «dígito de verificación de 900123456».')],
      dudaFactura: (i, p) => [txt('Ese número está en varias facturas. ¿Cuál?'), ops(p.dudaFactura.map((id) => ({ n: fac(id).consecutivo, det: nCli(fac(id).clienteId), v: 'factura ' + fac(id).consecutivo })))],
      sinFactura: (i, p) => [txt(`La factura ${p.sinRegistrar.join(', ')} no está registrada.`, 'aviso'), ...(puede('factura.registrada') ? [ops([{ n: '🧾 Registrarla', v: `registra la factura ${p.sinRegistrar[0]}` }])] : [])],
      abrirFactura: (i, p) => ((rec.facturaId = p.facturas[0]), app.abrir('factura', p.facturas[0]), [txt(`Abrí la factura ${fac(p.facturas[0]).consecutivo}.`)]),
      estadoCuenta: (i, p) => ((rec.clienteId = p.clienteId), app.abrir('estadoCuenta', p.clienteId), [txt(`Abrí el estado de cuenta de ${nCli(p.clienteId)}.`)]),
      alias: (i, p) => {
        const m = /cuando (?:yo )?(?:te )?dig[ao]s?\s+["«“]?(.+?)["»”]?\s*,?\s*(?:me refiero a|es|significa|quiero decir)\s+(.+)$/i.exec(p.raw);
        if (!m) return [txt('Enséñeme así: «cuando diga la alcaldía me refiero a Municipio de Chía».')];
        const k = L.palabras(m[1]).filter((w) => !/^(la|el|los|las)$/.test(w)).join(' ');
        const x = analizar(m[2], true);
        const v = x.proyectoId && !x.clienteId ? { tipo: 'proyecto', id: x.proyectoId } : x.clienteId ? { tipo: 'cliente', id: x.clienteId } : null;
        if (!v || k.length < 3 || EN_VOCAB.has(k)) return [txt(v ? 'Ese nombre es muy corto o es una palabra que ya uso. Elija otro.' : `No encontré a «${m[2].trim()}» entre los clientes ni los proyectos.`, 'aviso')];
        memoria.set('alias', { ...alias(), [k]: v });
        return [txt(`Aprendido: «${k}» es ${v.tipo === 'cliente' ? nCli(v.id) : nPro(v.id)}. Lo recuerdo en este equipo.`, 'bien')];
      },
    };

    async function responder(i, p) {
      if (i.accion) return empezar(i.accion, p);
      if (i.ir) {
        app.ir(i.ir);
        return [txt(`Abrí ${VISTAS.find((v) => v[0] === i.ir)[1]}.`)];
      }
      if (i.saber) {
        const v = saber(p) ? null : VISTAS.find((x) => x[2].test(p.c));
        return saber(p) || (v ? [txt(`Eso está en ${v[1]}.`), ops([{ n: `Abrir ${v[1]}`, app: { ir: v[0] } }])] : noEntendi(p));
      }
      if (i.fijo) return FIJOS[i.fijo](i, p);
      // Un nombre dudoso se pregunta en vez de suponerlo
      if (p.dudaCliente && p.dudaCliente.length > 1 && !p.clienteId && !i.q.cliente && !p.proyectoId && !/pendientes|numeracion|integridad|dso|uvt|dv|cierres|conciliacion|bitacora/.test(i.consulta)) {
        pendienteCliente = i;
        return [txt('¿De cuál cliente?'), ops(p.dudaCliente.map((id) => ({ n: nCli(id), det: cli(id).documento, consulta: id })))];
      }
      if (p.fechaMala) return [txt(`El «${p.fechaMala}» no existe en el calendario. Dígame la fecha de nuevo.`, 'aviso')];
      // Si hay algo que no conoce, pregunta antes de contestar otra cosa
      const general = !i.q.cliente && !i.q.proyecto && !(i.q.facturas || []).length;
      const nombro = general && /^(saldo|lista|facturado|recaudado|retenido|certificados|vencen|proyectos|cobro|deudores|iva|promedio|gerente|comparar)$/.test(i.consulta) ? desconocido(p) : null;
      const raras = i.seguro || nombro || i.consulta === 'bitacora' ? [] : extranas(p);
      if (!i.seguro && (nombro || raras.length)) {
        const que = nombro || raras.slice(0, 3).join(' ');
        const otras = opcionesParecidas(p).filter((o) => !o.n.includes('Ver ')).slice(0, 3);
        return [
          txt(nombro ? `No encontré a «${que}» entre los clientes ni los proyectos.` : `No sé qué quiere decir «${que}» aquí, y prefiero preguntarle antes que contestar otra cosa.`, 'aviso'),
          ops([{ n: `${nombro ? 'Ver el total general' : `Mostrarme ${NOMBRE_CON[i.consulta] || 'esa consulta'}${de(i.q)}${i.q.periodo ? `, ${i.q.periodo.nombre}` : ''}`}`, consultaFija: { ...i, seguro: true } }, ...otras]),
        ];
      }
      ultimaConsulta = { k: i.consulta, q: i.q };
      if (i.q.cliente) rec.clienteId = i.q.cliente;
      if (i.q.proyecto) rec.proyectoId = i.q.proyecto;
      ultimaTabla = null;
      const r = await CON[i.consulta](i.q);
      if (i.excel && ultimaTabla) r.push(...(await FIJOS.excel()));
      return r;
    }
    let pendienteCliente = null;
    const NOMBRE_CON = { pendientes: 'lo pendiente', saldo: 'lo que nos deben', deudores: 'quién debe más', lista: 'las facturas', vencen: 'lo que vence', facturado: 'lo facturado', recaudado: 'lo recaudado', retenido: 'las retenciones', certificados: 'los certificados pendientes', proyecto: 'el proyecto', proyectos: 'los proyectos', cliente: 'la ficha del cliente', clientes: 'los clientes', anticipos: 'los anticipos', garantias: 'las garantías', numeracion: 'la numeración', comparar: 'la comparación', iva: 'el IVA generado', promedio: 'el promedio mensual', gerente: 'el informe para la gerencia', conciliacion: 'lo que falta por conciliar', cobro: 'el mensaje de cobro' };

    /** «¿y el mes pasado?», «solo las vencidas», «¿y de Andina?»: repite la consulta con el cambio. */
    function seguimiento(p) {
      if (!ultimaConsulta) return null;
      const c = p.c;
      if (!/^(y|e|pero|solo|solamente|ahora|mejor|entonces|del?|en|las?|los?|por|que tal)\b/.test(c) && !/^20\d{2}$/.test(c) && !(p.periodo && c.split(' ').length <= 4)) return null;
      if (c.split(' ').length > 9) return null;
      const n = consultaBase(p);
      if (/^(?:y )?(?:el |en )?(20\d{2})$/.test(c)) n.periodo = { desde: c.slice(-4) + '-01-01', hasta: c.slice(-4) + '-12-31', nombre: c.slice(-4), txt: 'en ' + c.slice(-4) };
      const grupo = /\bpor (cada )?clientes?\b/.test(c) ? 'cliente' : /\bpor (cada )?proyectos?\b/.test(c) ? 'proyecto' : /\bpor mes/.test(c) ? 'mes' : undefined;
      if (grupo) n.grupo = grupo;
      const nuevo = Object.fromEntries(Object.entries(n).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)));
      if (!Object.keys(nuevo).length) return null;
      let k = ultimaConsulta.k;
      if (nuevo.estado && !['lista', 'vencen'].includes(k)) k = 'lista';
      if (nuevo.grupo && !['facturado', 'recaudado'].includes(k)) k = 'facturado';
      if (k === 'cliente' && nuevo.periodo) k = 'facturado';
      if (k === 'proyecto' && !nuevo.proyecto) k = nuevo.cliente ? 'cliente' : 'facturado';
      const q = { ...ultimaConsulta.q, ...nuevo };
      if (nuevo.cliente && !nuevo.proyecto) delete q.proyecto;
      if (nuevo.proyecto && !nuevo.cliente) delete q.cliente;
      if (nuevo.periodo) delete q.contra;
      return { consulta: k, q };
    }

    /** Cuando no entiende, ofrece lo más parecido en vez de inventar. */
    function opcionesParecidas(p) {
      const frases = [
        ...Object.values(ACC).filter((a) => !a.oculta && puede(a.tipo)).flatMap((a) => a.ej.map((x) => ({ n: `${a.ic} ${a.n}`, accion: a.k, texto: a.n + ' ' + x }))),
        ...EJEMPLOS.flatMap((g) => g.ej.map((x) => ({ n: x, v: x, texto: x }))),
      ];
      const w = L.palabras(p.c).filter((x) => !L.VACIAS.has(x) && x.length > 3);
      const r = frases.map((f) => { const y = L.palabras(f.texto); return { f, s: suma(w, (x) => Math.max(0, ...y.map((z) => L.parecido(x, z)))) }; }).filter((x) => x.s >= 0.9).sort((a, b) => b.s - a.s);
      const vistos = new Set();
      const o = r.filter((x) => !vistos.has(x.f.n) && vistos.add(x.f.n)).slice(0, 4).map((x) => ({ n: x.f.n, v: x.f.v, accion: x.f.accion }));
      const quien = p.clienteId ? [{ n: `Ver ${nCli(p.clienteId)}`, v: 'datos de ' + nCli(p.clienteId) }, { n: '¿Cuánto debe?', v: 'cuánto debe ' + nCli(p.clienteId) }] : [];
      return [...quien, ...o].slice(0, 5);
    }
    function noEntendi(p) {
      const o = opcionesParecidas(p);
      return [txt(o.length ? 'No estoy seguro de haber entendido. ¿Es algo de esto?' : 'No entendí. Dígamelo de otra forma, por ejemplo «facturas vencidas» o «registra un pago», o pregúnteme «¿qué sabes hacer?».', 'aviso'), ...(o.length ? [ops(o)] : [])];
    }

    const EJEMPLOS = [
      { t: '🔎 Consultar', ej: ['¿Qué tengo pendiente hoy?', '¿Cuánto nos deben?', '¿Quién debe más?', 'Facturas vencidas', '¿Qué vence esta semana?', '¿Cuánto facturamos el mes pasado?', '¿Cuánto recaudamos este año por cliente?', 'Compara octubre con noviembre', '¿Cuál es el mejor cliente?', '¿Quién paga más tarde?', 'Facturas con más de 30 días de vencidas', 'Promedio mensual de facturación', '¿Cuánto IVA generamos este mes?', 'Informe para el gerente', 'Retenciones sin certificado', '¿Cómo van los proyectos?', '¿Cuánto falta por facturar?', '¿Qué números de factura faltan?', '¿Quién registró la última factura?'] },
      { t: '🧮 Calcular y redactar', ej: ['¿Cuánto es el IVA de 10 millones?', '¿Cuánto es el 3,5 % de 20 millones?', 'Dígito de verificación de 900123456', '¿Cuánto vale la UVT?', 'Redacta un cobro', 'Facturas de este mes en Excel'] },
      { t: '💡 Aprender', ej: ['¿Qué es el CUFE?', '¿Cómo anulo una factura?', '¿Qué es el ReteICA?', '¿Qué es la aceptación tácita?', '¿Cómo concilio con el banco?'] },
    ];

    /* ═══════════ Entrada ═══════════ */
    async function recibir(texto) {
      const s = String(texto || '').trim();
      if (!s) return [];
      try {
        if (ctx) return await continuar(s);
        const t = norma(s);
        if (RE_CANCELA.test(t)) return cancelar();
        const p = analizar(s.replace(/^\s*(?:(?:oye|hola|hey|bueno|buen[oa]s? (?:d[ií]as|tardes|noches))[ ,.]+)?(?:arko\s*[,:.]?\s+)?(?=\S)/i, '') || s);
        const arranque = /^(y|e|pero|solo|solamente|ahora|mejor|entonces|que tal)\b/.test(p.c);
        const seg = arranque ? seguimiento(p) : null;
        const i = seg || detectar(p) || seguimiento(p);
        const dos = i && /^(recaudo|factura)$/.test(i.accion) && /^(.{8,}?)\s+y\s+(?:otr[oa])\s+(.{4,})$/i.exec(s);
        if (dos && ACC[i.accion] && puede(ACC[i.accion].tipo)) {
          luego = `registra ${i.accion === 'recaudo' ? 'un pago' : 'una factura'} ${dos[2]}`;
          const p1 = analizar(dos[1]);
          return [txt('Son dos: vamos uno por uno.', 'tenue'), ...(await responder(i, p1))];
        }
        return await (i ? responder(i, p) : noEntendi(p));
      } catch (e) {
        if (e.name !== 'ErrorNegocio' && typeof console !== 'undefined') console.warn('ARKO', e);
        ctx = null;
        return [txt(e.name === 'ErrorNegocio' ? e.message : `Tuve un problema con esa solicitud y no guardé nada. ${e.message || ''}`, 'malo')];
      }
    }
    /** El usuario pulsa una opción. */
    async function elegir(o) {
      try {
        if (o.consulta && pendienteCliente) {
          const i = pendienteCliente;
          pendienteCliente = null;
          return await responder({ ...i, q: { ...i.q, cliente: o.consulta } }, { raw: '', dudaCliente: [], clienteId: o.consulta });
        }
        if (o.consultaFija) return await responder({ seguro: true, ...o.consultaFija }, { raw: '', t: '', c: '', dudaCliente: [], clienteId: o.consultaFija.q.cliente, proyectoId: o.consultaFija.q.proyecto });
        if (o.app) {
          if (o.cierra) ctx = null;
          if (o.app.ir) app.ir(o.app.ir);
          else if (o.app.abrir) app.abrir(o.app.abrir, o.app.id);
          else if (o.app.reporte) await app.reporte(o.app.reporte, o.app.desde, o.app.hasta, o.app.formato);
          else if (o.app.adjuntar) app.adjuntar();
          return [];
        }
        if (o.accion) return await empezar(o.accion, analizar(''));
        if (o.editar && ctx) {
          const c = ctx.a.campos.find((x) => x.k === o.editar);
          return pedirCambio(c);
        }
        if (o.campo && ctx) {
          const antes = { ...ctx.d };
          if (o.salta) ctx.saltados.add(o.campo);
          else if (o.poner) Object.assign(ctx.d, o.poner);
          else ctx.d[o.campo] = o.valor;
          if (ctx.a.ajustar) ctx.a.ajustar(ctx.d, { [o.campo]: true }, antes);
          return await avanzar();
        }
        return o.v ? await recibir(o.v) : [];
      } catch (e) {
        ctx = null;
        return [txt(`Tuve un problema y no guardé nada. ${e.message || ''}`, 'malo')];
      }
    }

    function bienvenida(corta) {
      const h = dep.hora ? dep.hora() : new Date().getHours();
      const s = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
      const v = saldos({});
      const nov = v.vencidas.length ? ` Hoy hay ${plural(v.vencidas.length, 'factura vencida', 'facturas vencidas')} por ${$p(v.vencido)}.` : '';
      const sug = [{ n: '📋 ¿Qué tengo pendiente hoy?', v: '¿Qué tengo pendiente hoy?' }];
      if (puede('empresa.registrada') && !Object.keys(E().empresas).length) sug.push({ n: '🏛️ Registrar la empresa', v: 'registra la empresa' });
      for (const [k, v2] of [['factura', 'registra una factura'], ['recaudo', 'registra un pago'], ['cliente', 'crea un cliente']]) if (puede(ACC[k].tipo) && (k !== 'factura' || !ACC.factura.previo())) sug.push({ n: `${ACC[k].ic} ${ACC[k].n}`, v: v2 });
      if (v.lista.length) sug.push({ n: '🔎 ¿Quién debe más?', v: '¿quién debe más?' });
      sug.push({ n: '💡 ¿Qué sabes hacer?', v: '¿qué sabes hacer?' });
      return [txt(`${s}, ${yo().nombre.split(' ')[0]}.${corta ? '' : ' Soy ARKO.'}${nov} ¿En qué le ayudo?`), ...(corta ? [] : [txt('Trabajo sin internet y con sus mismos permisos. Antes de registrar algo siempre le muestro un resumen.', 'tenue')]), ops(sug)];
    }

    /** Completa lo que se está escribiendo: clientes, proyectos, facturas y órdenes frecuentes. */
    function sugerir(texto) {
      const s = String(texto || '');
      const t = norma(s);
      if (t.length < 2 || s.length > 200) return [];
      const out = [];
      const ult = (/(\S+)$/.exec(s) || [])[1] || '';
      const u = norma(ult);
      const cabeza = s.slice(0, s.length - ult.length);
      if (!ctx && !/\s\S+\s/.test(s.trim())) for (const g of EJEMPLOS) for (const x of g.ej) if (norma(x).replace(/[¿?]/g, '').split(' ').some((w, i, l) => l.slice(i).join(' ').startsWith(t.replace(/[¿?]/g, '')))) out.push(x);
      if (u.length >= 3) {
        const poner = (nombre) => out.push(cabeza + nombre);
        for (const c of Object.values(E().clientes)) if (c.activo && L.palabras(c.razonSocial).some((w) => w.startsWith(u) && !L.VACIAS.has(w))) poner(c.razonSocial);
        for (const x of Object.values(E().proyectos)) if (norma(x.codigo).startsWith(u) || (/\b(proyecto|obra)\b/.test(t) && L.palabras(x.nombre).some((w) => w.startsWith(u)))) poner(x.codigo);
        if (/\d$/.test(u)) for (const f of facturas()) if (norma(f.consecutivo).startsWith(u.replace('-', '')) && norma(f.consecutivo) !== u) poner(f.consecutivo);
      }
      return [...new Set(out)].filter((x) => norma(x) !== t).slice(0, 4);
    }

    return {
      recibir,
      sugerir,
      elegir,
      adjuntar,
      bienvenida,
      enCurso: () => (ctx ? ctx.a.n : null),
      catalogo: () => ({ acciones: Object.values(ACC).filter((a) => !a.oculta).map((a) => ({ n: a.n, ic: a.ic, ej: a.ej, puede: puede(a.tipo), roles: N.PERMISOS[a.tipo].map((r) => N.ROLES[r]).filter(Boolean) })), consultas: EJEMPLOS }),
      alias: () => Object.entries(alias()).map(([k, v]) => ({ k, nombre: v.tipo === 'cliente' ? nCli(v.id) : nPro(v.id) })),
      olvidar: (k) => { const a = { ...alias() }; delete a[k]; memoria.set('alias', a); },
      _analizar: analizar,
      _detectar: (s) => detectar(analizar(s)),
      _ctx: () => ctx,
    };
  }

  return { crear };
});
