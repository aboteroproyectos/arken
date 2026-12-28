/* ══════════════════════════════════════════════════════════════════════════
   ARKO — el motor de lenguaje del asistente virtual de ARKEN BANK.

   Entiende lo que el usuario escribe en español corriente, sin internet y
   sin inteligencia artificial: todo son reglas, diccionarios y cálculo de
   parecido entre palabras que viajan dentro del programa.

   El camino de una frase:
     1. normalizar: minúsculas, sin tildes, signos fuera (se conservan $ % / @).
     2. números: «ciento ochenta millones», «4 millones y medio», «180 M»,
        «$ 180.000.000» y «12,5 %» se vuelven cifras.
     3. entidades: clientes (por nombre o documento), bancos, créditos, tipos
        de cliente, estados, campos del perfil, dinero, plazos, tasas, fechas,
        teléfonos, correos y documentos de identidad. Se toleran errores de
        escritura (distancia de Damerau-Levenshtein).
     4. intención: la frase, con las entidades reemplazadas por marcadores
        (#CLIENTE, #DINERO…) y los sinónimos por conceptos (NUEVO, VER…),
        se compara con los ejemplos de cada intención. Gana la más parecida.
     5. datos del perfil: «ingreso de 8 millones, el inmueble vale 350 y pide
        250 a 20 años» se reparte campo por campo.

   Aquí no se ejecuta nada ni se toca la pantalla: la interfaz
   (fuente/app/30-arko.js) decide qué hacer con lo entendido, con los permisos
   y la auditoría de siempre. Este archivo también corre en Node, para las
   pruebas (pruebas/arko.mjs).
   ══════════════════════════════════════════════════════════════════════════ */
const Arko = (function(){

  /* ── 1. Normalización ── */
  function plano(s){
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[“”«»"¿?¡!;()[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  /** Separa en fichas: palabras, números (con . , ' internos), $ y %. Conserva correos. */
  function fichas(texto){
    const s = plano(texto);
    const out = [];
    const re = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\d+(?:[.,']\d+)*|[a-zñ]+|[$%/:-]/g;
    let m;
    while ((m = re.exec(s))) out.push({ t:m[0], ini:m.index, fin:m.index + m[0].length });
    return out;
  }

  /* Palabras que no aportan a la intención. */
  const VACIAS = new Set(('a al algo ante con contra de del desde el ella ellas ellos en entre era es esa ese eso esta este esto estos estas ' +
    'fue ha hay la las le les lo los me mi mis muy nos o os para pero por que se sea ser si sin sobre su sus te ti tu tus un una unas unos ' +
    'y ya yo usted ustedes favor porfa porfavor arko oye mira bueno pues entonces tambien ahora mismo solo podrias puedes podes quiero quisiera ' +
    'necesito deseo me gustaria hazme haz dame dime por favor e u cual cuales este esta aqui alli ahi asi tan cada otro otra').split(' '));

  /* ── Distancia entre palabras (errores de escritura) ── */
  function distancia(a, b, tope){
    if (a === b) return 0;
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > tope) return tope + 1;
    let prev2 = null, prev = new Array(lb + 1), cur = new Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++){
      cur[0] = i; let minFila = cur[0];
      for (let j = 1; j <= lb; j++){
        const costo = a[i - 1] === b[j - 1] ? 0 : 1;
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + costo);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v; if (v < minFila) minFila = v;
      }
      if (minFila > tope) return tope + 1;
      prev2 = prev.slice(); const t = prev; prev = cur; cur = t;
    }
    return prev[lb];
  }
  /** Cuántos errores se toleran según el largo de la palabra. */
  function tolerancia(n){ return n <= 4 ? 0 : n <= 7 ? 1 : 2; }
  /** Parecido de dos palabras: 1 igual, 0.85 con un error tolerable, 0 distinto. */
  function parecido(a, b){
    if (a === b) return 1;
    if (/\d/.test(a) || /\d/.test(b)) return 0;
    const raizA = raiz(a), raizB = raiz(b);
    if (raizA === raizB && raizA.length >= 3) return 0.95;
    const tope = tolerancia(Math.min(a.length, b.length));
    if (!tope) return 0;
    return distancia(a, b, tope) <= tope ? 0.85 : 0;
  }
  /** Raíz sencilla: quita plurales y algunas terminaciones verbales comunes. */
  function raiz(p){
    let w = p;
    if (w.length > 4 && /(ciones|siones)$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 4 && /es$/.test(w) && !/[aeiou]es$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 3 && /s$/.test(w)) w = w.slice(0, -1);
    return w;
  }

  /* ── 2. Números escritos con palabras o con cifras ── */
  const UNIDADES = { cero:0, un:1, uno:1, una:1, dos:2, tres:3, cuatro:4, cinco:5, seis:6, siete:7, ocho:8, nueve:9, diez:10, once:11, doce:12, trece:13,
    catorce:14, quince:15, dieciseis:16, diecisiete:17, dieciocho:18, diecinueve:19, veinte:20, veintiun:21, veintiuno:21, veintiuna:21, veintidos:22, veintitres:23,
    veinticuatro:24, veinticinco:25, veintiseis:26, veintisiete:27, veintiocho:28, veintinueve:29, treinta:30, cuarenta:40, cincuenta:50, sesenta:60,
    setenta:70, ochenta:80, noventa:90, cien:100, ciento:100, doscientos:200, doscientas:200, trescientos:300, trescientas:300, cuatrocientos:400,
    cuatrocientas:400, quinientos:500, quinientas:500, seiscientos:600, seiscientas:600, setecientos:700, setecientas:700, ochocientos:800,
    ochocientas:800, novecientos:900, novecientas:900 };
  const ESCALAS = { mil:1e3, millon:1e6, millones:1e6, palo:1e6, palos:1e6, m:1e6, mm:1e6, millardo:1e9, millardos:1e9 };
  const ESCALAS_SUELTAS = { mil:1, millon:1, millones:1, millardo:1, millardos:1 }; // pueden ir sin número delante («mil», «un millón»)

  /** Una cifra escrita: «180.000.000», «1,5», «8,500,000», «12.5», «180'000.000». */
  function cifra(raw, siguienteEsEscala){
    let s = String(raw).replace(/'/g, '.');
    if (!/[.,]/.test(s)) return Number(s);
    const partes = s.split(/[.,]/);
    const seps = s.replace(/[^.,]/g, '');
    const ultima = partes[partes.length - 1];
    // Un solo separador seguido de 1 o 2 cifras, o antes de «millones»: decimal.
    if (seps.length === 1 && (ultima.length !== 3 || siguienteEsEscala)) return Number(partes[0] + '.' + ultima);
    // Separadores mezclados: el último, si no lleva 3 cifras, es el decimal.
    if (new Set(seps).size > 1 && ultima.length !== 3) return Number(partes.slice(0, -1).join('') + '.' + ultima);
    return Number(partes.join(''));
  }

  /**
   * Convierte las fichas en una lista con los números ya resueltos:
   * { t, ini, fin, num?, escala?, dinero?, pct? }. «$» delante o una escala
   * (mil, millones) marcan dinero.
   */
  function resolverNumeros(F){
    const out = [];
    let i = 0;
    const esNumPalabra = (k) => {
      const f = F[k]; if (!f) return false;
      if (/^\d/.test(f.t)) return true;
      if (UNIDADES[f.t] === undefined) return false;
      // «un», «una» y «uno» son artículos salvo delante de una escala o de otro número.
      if (f.t === 'un' || f.t === 'una' || f.t === 'uno'){ const s = F[k + 1]; return !!(s && (ESCALAS_SUELTAS[s.t] || ESCALAS[s.t] && s.t !== 'm' && s.t !== 'mm')); }
      return true;
    };
    while (i < F.length){
      const f = F[i];
      const empieza = esNumPalabra(i) || (ESCALAS_SUELTAS[f.t] && F[i + 1] && (esNumPalabra(i + 1) || ESCALAS[F[i + 1].t]));
      if (!empieza){ out.push(Object.assign({}, f)); i++; continue; }
      let total = 0, grupo = 0, conEscala = false, ultimaEscala = 0, j = i, ultimoFueDecena = false, hubo = false;
      while (j < F.length){
        const g = F[j];
        if (/^\d/.test(g.t)){
          if (hubo && j > i && /^\d/.test(F[j - 1].t)) break; // dos cifras seguidas: dos números
          const sig = F[j + 1];
          grupo += cifra(g.t, !!(sig && ESCALAS[sig.t]));
          hubo = true; ultimoFueDecena = false; j++; continue;
        }
        if (UNIDADES[g.t] !== undefined && (g.t !== 'un' && g.t !== 'una' && g.t !== 'uno' || esNumPalabra(j))){
          const v = UNIDADES[g.t];
          grupo += v; hubo = true; ultimoFueDecena = v >= 20 && v < 100 && v % 10 === 0; j++; continue;
        }
        if (g.t === 'y' && F[j + 1]){
          const s = F[j + 1].t;
          if (ultimoFueDecena && UNIDADES[s] !== undefined && UNIDADES[s] < 10){ j++; continue; }
          if (ultimaEscala && (s === 'medio' || s === 'media')){ total += ultimaEscala / 2; j += 2; ultimaEscala = 0; continue; }
          break;
        }
        if (ESCALAS[g.t] !== undefined && (hubo || ESCALAS_SUELTAS[g.t])){
          // «m» y «mm» solo cuentan pegados a una cifra: «180 m».
          if ((g.t === 'm' || g.t === 'mm') && !hubo) break;
          const e = ESCALAS[g.t];
          if (e === 1e3){ grupo = (grupo || 1) * 1e3; ultimaEscala = 1e3; }
          else { total = (total + (grupo || 1)) * e; grupo = 0; ultimaEscala = e; }
          conEscala = true; hubo = true; ultimoFueDecena = false; j++; continue;
        }
        break;
      }
      if (j === i){ out.push(Object.assign({}, f)); i++; continue; }
      const valor = total + grupo;
      const previo = out[out.length - 1];
      const dinero = conEscala || (previo && previo.t === '$');
      if (previo && previo.t === '$') out.pop();
      let fin = F[j - 1].fin, pct = false;
      if (F[j] && F[j].t === '%'){ pct = true; fin = F[j].fin; j++; }
      else if (F[j] && F[j].t === 'por' && F[j + 1] && F[j + 1].t === 'ciento'){ pct = true; fin = F[j + 1].fin; j += 2; }
      out.push({ t:String(valor), ini:(previo && previo.t === '$' ? previo.ini : F[i].ini), fin, num:valor, dinero:!!dinero, pct, escala:conEscala });
      i = j;
    }
    return out;
  }

  /* ── 3. Diccionarios ── */
  /** Frases de varias palabras, ya normalizadas y partidas. */
  function frases(lista){ return lista.map(f => plano(f).split(' ').filter(Boolean)); }

  const MODULOS = [
    { id:'00', f:['tablero', 'inicio', 'pantalla de inicio', 'pantalla principal', 'resumen general', 'dashboard', 'modulo 00', 'modulo 0', 'modulo cero'] },
    { id:'01', f:['lista de clientes', 'cartera de clientes', 'modulo 01', 'modulo 1', 'modulo uno', 'matriz de viabilidad', 'filtros de clientes'] },
    { id:'02', f:['ficha', 'ficha del cliente', 'perfil del cliente', 'modulo 02', 'modulo 2', 'modulo dos'] },
    { id:'03', f:['modulo 03', 'modulo 3', 'modulo tres', 'documentos del cliente', 'lista de documentos'] },
    { id:'04', f:['bancos y opciones', 'opciones en bancos', 'condiciones por banco', 'condiciones de los bancos', 'modulo 04', 'modulo 4', 'modulo cuatro'] },
    { id:'05', f:['analisis y concepto', 'modulo 05', 'modulo 5', 'modulo cinco'] },
    { id:'06', f:['tipos de credito', 'tipos de creditos', 'catalogo de creditos', 'modulo 06', 'modulo 6', 'modulo seis'] },
    { id:'07', f:['simulador', 'simulador de credito', 'tabla de amortizacion', 'modulo 07', 'modulo 7', 'modulo siete'] },
    { id:'16', f:['centro de ayuda', 'manual', 'guias', 'preguntas frecuentes', 'glosario', 'modulo 16', 'modulo dieciseis'] },
    { id:'admin', f:['administracion', 'usuarios', 'usuarios y roles', 'auditoria', 'registro tecnico'] },
    { id:'config', f:['configuracion', 'ajustes', 'parametros', 'datos de la empresa', 'apariencia', 'preferencias'] }
  ];
  /* Palabras ambiguas: son módulo solo si la frase pide ir a alguna parte (IR, ABRIR, VER). */
  const MODULO_POR_CONCEPTO = { DOC:'03', BANCO:'04', CLIENTE:'01', CONCEPTO:'05', CREDITO:'06', AYUDA:'16', SIMULAR:'07' };

  const PRODUCTOS = {
    hipotecario:['hipotecario', 'credito hipotecario', 'hipoteca', 'credito de vivienda', 'hipotecario de vivienda', 'prestamo hipotecario'],
    leasing_hab:['leasing habitacional', 'leasing de vivienda', 'leasing para vivienda', 'leasing habitacinal'],
    compra_cartera:['compra de cartera', 'compra cartera', 'traslado de credito', 'compra de cartera hipotecaria'],
    lote:['compra de lote', 'credito para lote', 'lote', 'terreno'],
    remodelacion:['remodelacion', 'mejoras', 'remodelar', 'credito de remodelacion', 'reforma'],
    libre_garantia:['libre inversion', 'libre inversion con garantia', 'libre inversion hipotecaria', 'libre destino'],
    constructor:['credito constructor', 'constructor', 'credito de construccion'],
    leasing_inmob:['leasing inmobiliario', 'leasing comercial', 'leasing de oficina', 'leasing de bodega'],
    capital_trabajo:['capital de trabajo', 'tesoreria', 'credito de tesoreria']
  };
  const TIPOS = {
    asalariado:['asalariado', 'asalariada', 'empleado', 'empleada', 'con contrato laboral', 'trabajador dependiente'],
    independiente:['independiente', 'contratista', 'comerciante', 'por prestacion de servicios', 'trabaja por su cuenta'],
    rentista:['rentista', 'rentista de capital', 'vive de rentas', 'arrendador'],
    pensionado:['pensionado', 'pensionada', 'jubilado', 'jubilada'],
    exterior:['residente en el exterior', 'en el exterior', 'vive en el exterior', 'vive afuera', 'exterior', 'extranjero'],
    empresa:['empresa', 'persona juridica', 'sociedad', 'compania', 'sas'],
    constructora:['constructora', 'promotora', 'empresa constructora', 'firma constructora']
  };
  const ESTADOS = {
    prospecto:['prospecto'], en_estudio:['en estudio', 'estudio', 'estudiando', 'analizando'], radicado:['radicado', 'radicada', 'radicamos', 'radicalo', 'radicaron'],
    aprobado:['aprobado', 'aprobada', 'aprobaron'], desembolsado:['desembolsado', 'desembolsada', 'desembolsaron', 'desembolso'],
    negado:['negado', 'negada', 'negaron', 'rechazado', 'rechazada', 'rechazaron'], desistido:['desistido', 'desistida', 'desistio', 'retirado', 'retiro']
  };
  const BANCOS_ALIAS = {
    bco_bancolombia:['bancolombia', 'banco de colombia'], bco_davivienda:['davivienda', 'davi'], bco_bogota:['banco de bogota', 'bogota'],
    bco_bbva:['bbva', 'bbva colombia'], bco_cajasocial:['caja social', 'banco caja social'], bco_fna:['fna', 'fondo nacional del ahorro', 'fondo nacional de ahorro'],
    bco_avvillas:['av villas', 'avvillas', 'banco av villas'], bco_occidente:['banco de occidente', 'occidente'], bco_colpatria:['colpatria', 'scotiabank', 'scotiabank colpatria'],
    bco_itau:['itau', 'banco itau']
  };
  /* Campos del perfil y datos básicos, con las formas en que la gente los nombra. */
  const CAMPOS = {
    ingresoMensual:['ingreso', 'ingresos', 'ingreso mensual', 'salario', 'sueldo', '~gana', '~devenga', 'mesada', 'honorarios', 'ingreso demostrable', '~se gana', '~recibe mensual', '~ganando'],
    ingresosVariables:['ingresos variables', 'variables', 'comisiones', 'horas extra', 'bonificaciones'],
    ingresoCodeudor:['codeudor', 'ingreso del codeudor', '~conyuge', '~esposa', '~esposo', '~pareja', 'ingreso de la esposa', 'ingreso del esposo', 'ingreso del conyuge'],
    cuotasActuales:['cuotas actuales', 'paga en cuotas', 'cuotas de deudas', 'deudas mensuales', 'paga de deudas', 'cuota de deudas', 'cuotas que paga', 'paga mensualmente'],
    saldoDeudas:['saldo de deudas', '~deudas', '~debe', 'saldo deudas', 'total de deudas'],
    puntajeCredito:['puntaje', 'score', 'datacredito', 'puntaje de credito', 'calificacion', 'centrales de riesgo'],
    reportesNegativos:['reportes negativos', 'reporte negativo', 'reportado', 'reportada', 'reportes'],
    patrimonioLiquido:['patrimonio liquido'],
    fechaNacimiento:['fecha de nacimiento', 'nacio', 'nacimiento', 'cumpleanos'],
    fechaIngreso:['fecha de ingreso', 'ingreso al empleo', 'trabaja desde', 'inicio de actividad', 'empezo a trabajar', 'antiguedad desde'],
    tipoContrato:['tipo de contrato', 'contrato'],
    cargo:['cargo', 'ocupacion', 'profesion', 'trabaja como'],
    empleador:['empleador', 'trabaja en', 'empresa donde trabaja', 'empresa en la que trabaja'],
    fechaConstitucion:['fecha de constitucion', 'constituida', 'constitucion'],
    ingresosOperacionales:['ingresos operacionales', 'ventas anuales', 'ventas del ano', 'facturacion', 'factura al ano'],
    utilidadOperacional:['utilidad operacional', 'ebit'], utilidadNeta:['utilidad neta', 'ganancia neta'],
    gastosFinancieros:['gastos financieros', 'intereses pagados'], activoCorriente:['activo corriente'], pasivoCorriente:['pasivo corriente'],
    activoTotal:['activo total', 'activos'], pasivoTotal:['pasivo total', 'pasivos'], patrimonio:['patrimonio'],
    nombreProyecto:['nombre del proyecto', 'proyecto se llama', 'el proyecto se llama'],
    costoTotalProyecto:['costo del proyecto', 'costo total', 'costo total del proyecto', 'presupuesto del proyecto'],
    valorLote:['valor del lote', 'lote vale', 'precio del lote'], valorVentasProyecto:['ventas del proyecto', 'valor de ventas', 'ventas totales'],
    unidadesTotales:['~unidades', 'unidades totales', '~apartamentos', 'casas del proyecto', '~viviendas'],
    unidadesVendidas:['~vendidas', 'unidades vendidas', '~preventas', '~vendio', '~ha vendido', '~lleva vendidas'],
    aportePropio:['aporte propio', 'aporte', 'recursos propios'], licenciaVigente:['licencia', 'licencia de construccion', 'licencia vigente'],
    fiducia:['fiducia', 'encargo fiduciario'], proyectosTerminados:['proyectos terminados', '~experiencia', '~proyectos'],
    valorInmueble:['valor del inmueble', '~inmueble', 'valor de la vivienda', '~precio', 'precio del inmueble', '~casa', '~apartamento', '~apto', '~vivienda', '~vale', '~cuesta', 'avaluo', 'valor comercial', 'valor de la casa', 'valor del apartamento'],
    montoSolicitado:['monto', 'monto solicitado', '~prestamo', '~pide', '~solicita', '~necesita', 'credito por', 'valor del credito', '~financiar', '~le presten', '~prestado', 'prestamo por', 'prestamo de'],
    plazoAnios:['plazo', 'anos de plazo'],
    cuotaInicial:['cuota inicial', 'la inicial', 'de inicial', 'cuota de entrada', 'aporta de inicial'],
    ciudadInmueble:['ciudad del inmueble', 'el inmueble queda en', 'queda en', 'ubicado en', 'esta ubicado en'],
    afiliadoFondo:['afiliado', 'afiliada', 'afiliado al fna', 'afiliada al fna', 'afiliacion', 'cesantias en el fna'],
    esVIS:['vis', 'interes social', 'vivienda de interes social'],
    gravamenes:['gravamenes', 'gravamen', 'embargo', 'limitaciones'],
    /* Datos básicos del cliente (no van en el perfil). */
    telefono:['telefono', 'celular', 'cel', 'movil', 'whatsapp', 'numero de contacto'],
    correo:['correo', 'email', 'e-mail', 'mail'],
    ciudad:['ciudad', 'vive en', 'reside en', 'de la ciudad'],
    documento:['cedula', 'cc', 'nit', 'numero de documento', 'documento de identidad', 'identificacion', 'cedula de ciudadania'],
    asesor:['asesor', 'asesora', 'responsable', 'lo atiende', 'la atiende'],
    nombre:['nombre', 'se llama', 'llamado', 'llamada', 'de nombre', 'a nombre de']
  };
  const BASICOS = ['telefono', 'correo', 'ciudad', 'documento', 'asesor', 'nombre'];
  const TIPO_CAMPO = { telefono:'texto', correo:'texto', ciudad:'texto', documento:'texto', asesor:'texto', nombre:'texto', cuotaInicial:'dinero' };
  /* Lo que se dice del codeudor o del cónyuge va a sus campos, no a los del titular. */
  const DEL_CODEUDOR = { ingresoMensual:'ingresoCodeudor', cuotasActuales:'cuotasCodeudor', puntajeCredito:'puntajeCodeudor', reportesNegativos:'reportesNegativosCodeudor', saldoDeudas:'cuotasCodeudor' };
  const SUJETO_CODEUDOR = /^(codeudor|codeudora|conyuge|esposa|esposo|pareja|companero|companera|fiador|fiadora)$/;

  /* Sinónimos → conceptos. Un concepto pesa más que una palabra suelta. */
  const CONCEPTOS = {
    NUEVO:['nuevo', 'nueva', 'crear', 'crea', 'creame', 'cree', 'creemos', 'alta', 'inscribe', 'inscribir', 'abrir un', 'nuevos'],
    REGISTRAR:['registra', 'registrar', 'registre', 'registrale', 'guarda', 'guardar', 'guardale', 'pon', 'ponle', 'poner', 'coloca', 'colocale', 'agrega', 'agregar',
      'agregale', 'anade', 'anadir', 'anadele', 'ingresa', 'ingresale', 'actualiza', 'actualizar', 'actualizale', 'cambia', 'cambiar', 'cambiale', 'modifica',
      'modificar', 'modificale', 'establece', 'fija', 'fijale', 'define', 'cargale', 'sube', 'subele', 'corrige', 'corregir', 'asigna', 'asignale'],
    NOTA:['nota', 'notas', 'anota', 'anotar', 'apunta', 'apuntar', 'recordatorio', 'observacion', 'comentario', 'anotacion', 'recuerda'],
    ABRIR:['abre', 'abrir', 'abreme', 'abra', 'abrelo', 'abrela', 'selecciona', 'trabajemos', 'trabajar con', 'elige', 'escoge'],
    IR:['ir', 've', 'vaya', 'vamos', 'llevame', 'lleva', 'navega', 'entra', 'entrar', 'pasame', 'regresa', 'vuelve', 'volver', 'devuelveme'],
    VER:['ver', 'muestra', 'muestrame', 'mostrar', 'ensena', 'ensename', 'despliega', 'visualiza', 'consulta', 'consultar', 'revisa', 'revisar', 'mira', 'mirar'],
    BUSCAR:['busca', 'buscar', 'buscame', 'encuentra', 'encontrar', 'localiza', 'localizar', 'filtra', 'filtrar', 'filtrame'],
    LISTA:['lista', 'listar', 'listado', 'listame', 'todos', 'todas', 'cuales', 'quienes', 'relacion'],
    CONTAR:['cuantos', 'cuantas', 'cantidad', 'numero de', 'total de', 'conteo', 'cuenta'],
    MARCAR:['marca', 'marcar', 'marcalo', 'marcala', 'pasa', 'pasar', 'pasalo', 'pasala', 'mueve', 'mover', 'muevelo', 'quedo', 'queda', 'deja', 'dejalo', 'dejala'],
    ESTADO:['estado', 'etapa', 'fase'],
    QUIERE:['quiere', 'solicita', 'desea', 'interesa', 'aplica a', 'aspira'],
    MEJOR:['mejor', 'conviene', 'recomiendas', 'recomienda', 'recomendacion', 'ideal', 'optima', 'opcion', 'opciones', 'alternativa', 'alternativas', 'sugieres'],
    VIABLE:['viable', 'viables', 'viabilidad', 'aprueba', 'aprobaria', 'presta', 'prestaria', 'prestan', 'prestarian', 'califica', 'cumple', 'dictamen', 'pasaria', 'le sale'],
    FALTA:['falta', 'faltan', 'faltante', 'faltantes', 'pendiente', 'pendientes', 'vencido', 'vencidos', 'vencen', 'vence', 'sin leer', 'incompleto', 'incompletos', 'incompleta'],
    DOC:['documento', 'documentos', 'papeles', 'soportes', 'requisitos', 'archivos', 'certificados', 'papeleria', 'documentacion'],
    PIDE:['pide', 'piden', 'exige', 'exigen', 'requiere', 'requieren', 'necesita', 'necesitan', 'hay que llevar', 'debe presentar', 'se necesitan'],
    RESUMEN:['resumen', 'resume', 'resumeme', 'como va', 'situacion', 'como esta', 'cuentame', 'novedades', 'estado general', 'panorama'],
    SIMULAR:['simula', 'simular', 'simulacion', 'simulame', 'calcula', 'calcular', 'calculame', 'cuanto pagaria', 'cuanto paga', 'cuanto queda', 'cuanto saldria', 'cuanto seria', 'cuanto daria'],
    CUOTA:['cuota', 'cuotas mensuales', 'mensualidad', 'pago mensual'],
    CAPACIDAD:['capacidad', 'maximo', 'cuanto le prestan', 'cuanto le prestarian', 'cuanto puede pedir', 'cuanto alcanza', 'alcanza', 'hasta cuanto', 'cuanto le dan', 'cuanto puede'],
    EMITIR:['emite', 'emitir', 'emitele', 'genera', 'generar', 'generale', 'expide', 'expedir', 'elabora', 'elaborar', 'prepara', 'preparar', 'redacta', 'saca', 'sacar'],
    CONCEPTO:['concepto', 'conceptos', 'concepto de viabilidad', 'carta de viabilidad'],
    RESPALDO:['respaldo', 'respaldos', 'backup', 'copia de seguridad', 'copia de respaldo', 'respalda', 'respaldar'],
    DEMO:['demostracion', 'demo', 'datos de prueba', 'clientes de ejemplo', 'ejemplos', 'datos de ejemplo'],
    DESHACER:['deshaz', 'deshacer', 'deshacelo', 'revierte', 'revertir', 'anula', 'anular', 'me equivoque', 'reversa', 'reversar', 'devuelve el cambio', 'echa para atras'],
    HISTORIAL:['historial', 'que hice', 'que hemos hecho', 'que has hecho', 'que registraste', 'actividad', 'bitacora', 'ultimos cambios', 'que paso hoy'],
    TASA:['tasa', 'tasas', 'interes', 'intereses', 'efectiva anual'],
    IMPRIMIR:['imprime', 'imprimir', 'imprimelo', 'imprimela', 'pdf', 'descarga', 'descargar', 'descargame', 'bajar', 'exporta', 'exportar', 'exportame', 'excel', 'csv'],
    COMPARAR:['compara', 'comparar', 'comparacion', 'comparativo', 'versus', 'vs', 'frente a', 'diferencia entre'],
    ELIMINAR:['elimina', 'eliminar', 'eliminalo', 'eliminala', 'borra', 'borrar', 'borralo', 'borrala', 'suprime', 'quita', 'quitar'],
    SALUDO:['hola', 'buenas', 'buenos dias', 'buenas tardes', 'buenas noches', 'saludos', 'hey', 'que tal', 'buen dia', 'quiubo'],
    GRACIAS:['gracias', 'muchas gracias', 'perfecto', 'excelente', 'genial', 'muy bien', 'super', 'chevere', 'bacano'],
    ADIOS:['chao', 'adios', 'hasta luego', 'nos vemos', 'hasta manana', 'me voy'],
    AYUDA:['ayuda', 'ayudame', 'ayudarme', 'que puedes hacer', 'que sabes hacer', 'que haces', 'funciones', 'comandos', 'capaz', 'para que sirves', 'instrucciones'],
    QUIEN:['quien eres', 'como te llamas', 'tu nombre', 'que eres'],
    QUE_ES:['que es', 'que significa', 'significa', 'significado', 'definicion', 'definir', 'explica', 'explicame', 'explicar', 'en que consiste', 'para que sirve', 'que quiere decir', 'diferencia'],
    COMO:['como hago', 'como se', 'como puedo', 'como creo', 'como cargo', 'como emito', 'como hacer', 'pasos para', 'como registro', 'como cambio', 'como agrego', 'como', 'de que manera'],
    CLIENTE:['cliente', 'clientes', 'cartera', 'solicitante', 'solicitantes', 'deudor'],
    BANCO:['banco', 'bancos', 'entidad', 'entidades', 'financiera'],
    CREDITO:['credito', 'creditos', 'prestamo', 'prestamos', 'producto', 'productos'],
    SALIR:['salir', 'cerrar sesion', 'cierra sesion', 'cierra la sesion', 'desconectar', 'logout'],
    SI:['si', 'dale', 'ok', 'okay', 'okey', 'confirmo', 'confirmar', 'hazlo', 'adelante', 'de acuerdo', 'claro', 'correcto', 'afirmativo', 'listo', 'hagale', 'sip', 'exacto'],
    NO:['no', 'cancela', 'cancelar', 'olvidalo', 'detente', 'mejor no', 'negativo', 'dejalo asi', 'ya no'],
    HOY:['hoy', 'esta semana', 'ultimos'],
    VOZ:['voz', 'en voz alta', 'hablame', 'habla', 'lee en voz', 'silencio', 'callate', 'sin voz']
  };

  /* Índices: primera palabra de cada frase → entradas, para buscar rápido. */
  /* «~» delante de una frase: solo cuenta si va pegada a una cifra («gana 8 millones», «vale 350»). */
  function indexar(dic, tag, prioridad){
    const L = [];
    Object.keys(dic).forEach(k => dic[k].forEach(txt => {
      const condicional = /^~/.test(txt);
      L.push({ clave:k, f:plano(txt.replace(/^~/, '')).split(' ').filter(Boolean), tag, prioridad:prioridad || 0, condicional });
    }));
    L.sort((a, b) => b.f.length - a.f.length);
    return L;
  }
  const IDX = { producto:indexar(PRODUCTOS, 'producto', 5), tipo:indexar(TIPOS, 'tipo', 3), estado:indexar(ESTADOS, 'estado', 2), banco:indexar(BANCOS_ALIAS, 'banco', 6),
    campo:indexar(CAMPOS, 'campo', 1), concepto:indexar(CONCEPTOS, 'concepto', 0), modulo:indexar(MODULOS.reduce((o, m) => (o[m.id] = m.f, o), {}), 'modulo', 4) };
  /* Productos, módulos, tipos, estados y campos se buscan juntos: en cada posición gana la frase más larga. */
  const IDX_ENTIDADES = IDX.producto.concat(IDX.modulo, IDX.tipo, IDX.estado, IDX.campo).sort((a, b) => b.f.length - a.f.length);

  /** Palabras de los diccionarios: un nombre de cliente de una sola palabra no puede ser una de ellas. */
  const PALABRAS_DIC = new Set();
  Object.values(IDX).forEach(L => L.forEach(e => e.f.forEach(w => PALABRAS_DIC.add(w))));

  /** ¿La frase f empieza en la ficha i? Devuelve el parecido medio (0 si no). */
  function casa(T, i, f, exacto){
    let s = 0;
    for (let k = 0; k < f.length; k++){
      const t = T[i + k]; if (!t || t.num !== undefined) return 0;
      const p = exacto || f[k].length <= 3 ? (t.t === f[k] ? 1 : 0) : parecido(t.t, f[k]);
      if (!p) return 0;
      s += p;
    }
    return s / f.length;
  }
  /** Busca las frases de un índice en las fichas. No se solapan: gana la más larga. */
  /** ¿Hay una cifra cerca de la frase (hasta 4 fichas después o 2 antes)? */
  function cifraCerca(T, ini, fin){
    for (let k = fin; k < Math.min(T.length, fin + 4); k++) if (T[k].num !== undefined) return true;
    for (let k = Math.max(0, ini - 2); k < ini; k++) if (T[k].num !== undefined) return true;
    return false;
  }
  function buscar(T, L, usadas, opts){
    const out = [];
    for (let i = 0; i < T.length; i++){
      if (usadas[i]) continue;
      let mejor = null;
      for (const e of L){
        if (mejor && e.f.length < mejor.e.f.length) break;
        if (e.f.some((_, k) => usadas[i + k])) continue;
        const p = casa(T, i, e.f, opts && opts.exacto);
        if (!p) continue;
        // Palabras cortas, solo exactas.
        if (p < 1 && e.f.length === 1 && e.f[0].length < 6) continue;
        if (e.condicional && !cifraCerca(T, i, i + e.f.length)) continue;
        if (!mejor || p > mejor.p || (p === mejor.p && e.prioridad > mejor.e.prioridad)) mejor = { e, p };
      }
      if (mejor){
        const e = mejor.e;
        out.push({ clave:e.clave, tag:e.tag, ini:i, fin:i + e.f.length, p:mejor.p, frase:e.f.join(' ') });
        for (let k = 0; k < e.f.length; k++) usadas[i + k] = true;
        i += e.f.length - 1;
      }
    }
    return out;
  }

  /* ── Clientes por nombre ── */
  const NO_NOMBRE = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'sas', 's', 'a', 'ltda', 'sa', 'e', 'hijos', 'cia', 'y/o']);
  function nombreFichas(n){ return plano(n).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter(w => w && !NO_NOMBRE.has(w)); }
  /**
   * Encuentra un cliente nombrado en la frase. clientes: [{ id, nombre, documento }].
   * Devuelve { id, nombre, ini, fin, p } o null; y los empates en .empates.
   */
  function buscarCliente(T, clientes, usadas){
    if (!clientes || !clientes.length) return null;
    // Por documento: la cifra exacta.
    for (let i = 0; i < T.length; i++){
      if (usadas[i]) continue;
      const crudo = T[i].crudo || T[i].t;
      const dig = String(crudo).replace(/\D/g, '');
      if (dig.length >= 5){
        const c = clientes.find(x => String(x.documento || '').replace(/\D/g, '') === dig || String(x.documento || '').replace(/\D/g, '').slice(0, -1) === dig);
        if (c) return { id:c.id, nombre:c.nombre, ini:i, fin:i + 1, p:1, porDocumento:true };
      }
    }
    const cand = [];
    clientes.forEach(c => {
      const N = nombreFichas(c.nombre); if (!N.length) return;
      // Recorre la frase buscando el tramo más largo de palabras del nombre.
      let mejor = null;
      for (let i = 0; i < T.length; i++){
        if (usadas[i] || T[i].num !== undefined || VACIAS.has(T[i].t) && T[i].t.length < 4) continue;
        let j = i, suma = 0, vistas = new Set();
        while (j < T.length && !usadas[j] && T[j].num === undefined){
          const w = T[j].t;
          if (NO_NOMBRE.has(w) && j > i){ j++; continue; }
          let p = 0, cual = -1;
          N.forEach((n, k) => { if (vistas.has(k)) return; const q = n.length < 4 ? (n === w ? 1 : 0) : parecido(w, n); if (q > p){ p = q; cual = k; } });
          if (!p) break;
          vistas.add(cual); suma += p; j++;
        }
        while (j > i && NO_NOMBRE.has(T[j - 1].t)) j--;
        if (vistas.size){
          const unico = vistas.size === 1 ? N[[...vistas][0]] : null;
          // Una sola palabra: que no sea del diccionario y que tenga al menos 3 letras.
          if (unico && (PALABRAS_DIC.has(T[i].t) || VACIAS.has(T[i].t) || T[i].t.length < 3 || suma < 0.95)) continue;
          const p = suma / Math.max(N.length, vistas.size) * 0.6 + suma / vistas.size * 0.4 + (vistas.size > 1 ? 0.2 : 0);
          if (!mejor || p > mejor.p) mejor = { id:c.id, nombre:c.nombre, ini:i, fin:j, p, palabras:vistas.size };
        }
      }
      if (mejor) cand.push(mejor);
    });
    if (!cand.length) return null;
    cand.sort((a, b) => b.p - a.p || b.palabras - a.palabras);
    const r = cand[0];
    r.empates = cand.filter(x => x !== r && Math.abs(x.p - r.p) < 0.05 && x.palabras === r.palabras);
    return r.p >= 0.45 ? r : null;
  }

  /* ── Fechas ── */
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  function iso(a, m, d){
    const f = new Date(a, m - 1, d);
    if (f.getFullYear() !== a || f.getMonth() !== m - 1 || f.getDate() !== d) return null;
    return a + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }
  /** Fechas en el texto plano: 15/03/1980, 1980-03-15, 15 de marzo de 1980, marzo de 2020. */
  function fechas(s, hoy){
    const out = [];
    let m;
    const r1 = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/g;
    while ((m = r1.exec(s))){ let a = +m[3]; if (a < 100) a += a > 30 ? 1900 : 2000; const v = iso(a, +m[2], +m[1]); if (v) out.push({ v, ini:m.index, fin:m.index + m[0].length }); }
    const r2 = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
    while ((m = r2.exec(s))){ const v = iso(+m[1], +m[2], +m[3]); if (v) out.push({ v, ini:m.index, fin:m.index + m[0].length }); }
    const r3 = new RegExp('\\b(?:(\\d{1,2}) de )?(' + MESES.join('|') + ')(?: de| del)? (\\d{4})\\b', 'g');
    while ((m = r3.exec(s))){ const v = iso(+m[3], MESES.indexOf(m[2]) + 1, m[1] ? +m[1] : 1); if (v) out.push({ v, ini:m.index, fin:m.index + m[0].length }); }
    if (hoy){
      const h = /\bhoy\b/.exec(s); if (h) out.push({ v:hoy, ini:h.index, fin:h.index + 3, relativa:true });
    }
    return out.filter((x, i) => !out.some((y, j) => j !== i && y.ini <= x.ini && y.fin >= x.fin && (y.fin - y.ini) > (x.fin - x.ini)));
  }

  /* ── 4. Intenciones: ejemplos con marcadores y conceptos ── */
  const INTENCIONES = [
    { id:'saludo', e:['SALUDO', 'SALUDO ARKO'] },
    { id:'gracias', e:['GRACIAS', 'GRACIAS ARKO'] },
    { id:'despedida', e:['ADIOS'] },
    { id:'quien', e:['QUIEN', 'que eres QUIEN'] },
    { id:'capacidades', e:['AYUDA', 'que AYUDA', 'que puedo pedir', 'que puedo decir', 'AYUDA ARKO'] },
    { id:'confirmar', e:['SI', 'SI SI', 'SI hazlo', 'SI confirmo'] },
    { id:'negar', e:['NO', 'NO gracias', 'NO NO'] },
    { id:'ir_modulo', e:['IR #MODULO', 'ABRIR #MODULO', 'VER #MODULO', '#MODULO', 'IR DOC', 'ABRIR DOC', 'VER DOC', 'IR BANCO', 'IR CLIENTE', 'VER LISTA CLIENTE', 'IR CONCEPTO', 'ABRIR CONCEPTO',
      'IR CREDITO', 'IR SIMULAR', 'ABRIR SIMULAR', 'IR AYUDA', 'ABRIR AYUDA', 'VER DOC #CLIENTE', 'ABRIR DOC #CLIENTE', 'IR #MODULO #CLIENTE', 'ABRIR #MODULO #CLIENTE', 'VER #MODULO #CLIENTE', 'IR atras'] },
    { id:'crear_cliente', e:['NUEVO CLIENTE', 'NUEVO CLIENTE #TIPO', 'NUEVO CLIENTE nombre', 'REGISTRAR NUEVO CLIENTE', 'REGISTRAR CLIENTE NUEVO', 'NUEVO #TIPO', 'NUEVO CLIENTE #TIPO #CAMPO',
      'NUEVO CLIENTE #CAMPO', 'NUEVO CLIENTE QUIERE #PRODUCTO', 'NUEVO #TIPO QUIERE #PRODUCTO', 'llego CLIENTE NUEVO', 'tengo CLIENTE NUEVO', 'NUEVO CLIENTE #TIPO #DINERO', 'NUEVO solicitante'] },
    { id:'abrir_cliente', e:['ABRIR #CLIENTE', 'ABRIR CLIENTE #CLIENTE', 'VER #CLIENTE', 'VER CLIENTE #CLIENTE', '#CLIENTE', 'IR #CLIENTE', 'trabajar #CLIENTE', 'ABRIR ficha #CLIENTE', 'VER ficha #CLIENTE'] },
    { id:'buscar_cliente', e:['BUSCAR CLIENTE', 'BUSCAR #CLIENTE', 'BUSCAR CLIENTE nombre', 'BUSCAR', 'BUSCAR CLIENTE documento', 'BUSCAR CLIENTE #CAMPO'] },
    { id:'listar_clientes', e:['VER CLIENTE', 'LISTA CLIENTE', 'VER LISTA CLIENTE', 'VER CLIENTE #ESTADO', 'CLIENTE #ESTADO', 'LISTA CLIENTE #ESTADO', 'VER CLIENTE #TIPO', 'CLIENTE #TIPO', 'LISTA CLIENTE #TIPO',
      'CLIENTE VIABLE #BANCO', 'LISTA CLIENTE VIABLE #BANCO', 'VER CLIENTE VIABLE', 'LISTA CLIENTE VIABLE', 'CLIENTE DOC FALTA', 'VER CLIENTE DOC FALTA', 'LISTA CLIENTE DOC FALTA', 'CLIENTE QUIERE #PRODUCTO',
      'VER CLIENTE #PRODUCTO', 'BUSCAR CLIENTE #ESTADO', 'BUSCAR CLIENTE #TIPO', 'BUSCAR CLIENTE VIABLE #BANCO', 'BUSCAR CLIENTE #PRODUCTO', 'VER CLIENTE #DINERO', 'CLIENTE ganan #DINERO', 'LISTA #ESTADO', 'VER #ESTADO'] },
    { id:'contar_clientes', e:['CONTAR CLIENTE', 'CONTAR CLIENTE tengo', 'CONTAR CLIENTE #ESTADO', 'CONTAR #ESTADO', 'CONTAR CLIENTE #TIPO', 'CONTAR CLIENTE VIABLE', 'CONTAR CLIENTE VIABLE #BANCO', 'CONTAR CLIENTE DOC FALTA', 'CONTAR CONCEPTO'] },
    { id:'registrar_dato', e:['REGISTRAR #CAMPO #DINERO', '#CAMPO #DINERO', '#CAMPO #NUM', 'REGISTRAR #CAMPO', '#CAMPO #FECHA', 'REGISTRAR #CAMPO #CLIENTE #DINERO', '#CLIENTE #CAMPO #DINERO', '#CAMPO #CLIENTE #DINERO',
      'REGISTRAR #CAMPO #TEXTO', '#CAMPO #PLAZO', '#DINERO #PLAZO', '#CAMPO #DINERO #PLAZO', 'REGISTRAR #PLAZO', '#CLIENTE QUIERE #PRODUCTO', 'QUIERE #PRODUCTO', 'REGISTRAR #PRODUCTO', 'CLIENTE QUIERE #PRODUCTO',
      '#CLIENTE #CAMPO #FECHA', '#EDAD', 'tiene #EDAD', '#CLIENTE tiene #EDAD', '#CAMPO #ANIO', 'REGISTRAR #CAMPO #CORREO', 'REGISTRAR #CAMPO #TEL', '#CAMPO #TEL', '#CAMPO #CORREO', '#CAMPO #DOCID', 'QUIERE #PRODUCTO #DINERO', '#CAMPO #PCT'] },
    { id:'cambiar_estado', e:['MARCAR #ESTADO', 'MARCAR #CLIENTE #ESTADO', 'REGISTRAR ESTADO #ESTADO', 'ESTADO #ESTADO', 'ESTADO #CLIENTE #ESTADO', '#CLIENTE ESTADO #ESTADO', 'MARCAR CLIENTE #ESTADO', '#CLIENTE #ESTADO',
      'REGISTRAR #CLIENTE #ESTADO', 'ya #ESTADO', 'credito #ESTADO', 'BANCO #ESTADO', 'le #ESTADO credito', '#BANCO #ESTADO credito'] },
    { id:'agregar_nota', e:['NOTA', 'REGISTRAR NOTA', 'NOTA #CLIENTE', 'NOTA que', 'REGISTRAR NOTA #CLIENTE', 'NOTA CLIENTE'] },
    { id:'mejor_opcion', e:['MEJOR', 'MEJOR #CLIENTE', 'MEJOR BANCO', 'MEJOR BANCO #CLIENTE', 'BANCO MEJOR', 'que BANCO VIABLE', 'que BANCO VIABLE #CLIENTE', 'donde VIABLE', 'MEJOR BANCO #PRODUCTO',
      'BANCO VIABLE', 'VER MEJOR', 'MEJOR CREDITO', 'que BANCO le conviene', 'VER BANCO VIABLE #CLIENTE', 'COMPARAR BANCO', 'COMPARAR BANCO #CLIENTE', 'VER BANCO #CLIENTE', 'BANCO #CLIENTE'] },
    { id:'viable_banco', e:['VIABLE #BANCO', '#CLIENTE VIABLE #BANCO', 'es VIABLE #BANCO', 'VIABLE #CLIENTE #BANCO', '#BANCO VIABLE', '#BANCO', 'y #BANCO', 'dictamen #BANCO', 'VER dictamen #BANCO', '#BANCO #CLIENTE',
      'VIABLE #PRODUCTO #BANCO', '#BANCO #PRODUCTO'] },
    { id:'capacidad', e:['CAPACIDAD', 'CAPACIDAD #CLIENTE', 'CAPACIDAD #DINERO', 'CAPACIDAD ganando #DINERO', 'CAPACIDAD #CAMPO #DINERO', 'CAPACIDAD prestar', 'cuanto VIABLE', 'cuanto le VIABLE', 'monto maximo', 'CAPACIDAD pago'] },
    { id:'docs_faltantes', e:['DOC FALTA', 'que DOC FALTA', 'DOC FALTA #CLIENTE', 'FALTA', 'que FALTA', 'que le FALTA', 'FALTA #CLIENTE', 'VER DOC FALTA', 'DOC vencidos', 'que DOC tiene', 'DOC #CLIENTE', 'estado DOC'] },
    { id:'docs_requeridos', e:['DOC PIDE #PRODUCTO', 'que DOC PIDE #PRODUCTO', 'DOC #PRODUCTO', 'DOC #TIPO', 'DOC PIDE #TIPO', 'DOC #PRODUCTO #TIPO', 'que DOC PIDE #PRODUCTO #TIPO', 'requisitos #PRODUCTO', 'DOC PIDE', 'que DOC PIDE', 'que se PIDE #PRODUCTO'] },
    { id:'resumen', e:['RESUMEN', 'RESUMEN #CLIENTE', 'como va #CLIENTE', 'RESUMEN CLIENTE', 'VER RESUMEN', 'que tal va #CLIENTE', 'como esta #CLIENTE', 'RESUMEN cartera', 'RESUMEN hoy', 'que hay pendiente', 'que tengo pendiente', 'que hago hoy'] },
    { id:'simular', e:['SIMULAR', 'SIMULAR #DINERO', 'SIMULAR #DINERO #PLAZO', 'SIMULAR #DINERO #PLAZO #PCT', 'CUOTA #DINERO', 'CUOTA #DINERO #PLAZO', 'CUOTA #DINERO #PLAZO #PCT', 'SIMULAR CUOTA', 'SIMULAR CUOTA #DINERO #PLAZO',
      'cuanto CUOTA', 'cuanto CUOTA #DINERO', 'de cuanto CUOTA', 'SIMULAR CREDITO #DINERO', 'cuanto pagaria #DINERO #PLAZO', 'SIMULAR #CLIENTE', 'CUOTA #CLIENTE', 'cuanto CUOTA #CLIENTE'] },
    { id:'emitir_concepto', e:['EMITIR CONCEPTO', 'EMITIR CONCEPTO #CLIENTE', 'EMITIR CONCEPTO #BANCO', 'EMITIR CONCEPTO #CLIENTE #BANCO', 'NUEVO CONCEPTO', 'CONCEPTO #CLIENTE #BANCO', 'EMITIR', 'EMITIR CONCEPTO pdf', 'EMITIR carta', 'EMITIR dictamen'] },
    { id:'tasa_banco', e:['TASA #BANCO', 'TASA #BANCO #PRODUCTO', 'TASA #PRODUCTO #BANCO', 'TASA #PRODUCTO', 'que TASA #BANCO', 'TASA BANCO', 'cual BANCO TASA', 'BANCO MEJOR TASA', 'MEJOR TASA', 'MEJOR TASA #PRODUCTO', 'COMPARAR TASA'] },
    { id:'eliminar_cliente', e:['ELIMINAR CLIENTE', 'ELIMINAR #CLIENTE', 'ELIMINAR CLIENTE #CLIENTE'] },
    { id:'borrar_nota', e:['ELIMINAR NOTA', 'ELIMINAR NOTA #CLIENTE', 'ELIMINAR ultima NOTA', 'ELIMINAR ultima NOTA #CLIENTE'] },
    { id:'actualizar_tasa', e:['TASA #BANCO #PCT', 'TASA #BANCO #NUM', 'REGISTRAR TASA #BANCO #PCT', 'REGISTRAR TASA #BANCO #NUM', 'TASA #PRODUCTO #BANCO #PCT', 'REGISTRAR TASA #PRODUCTO #BANCO #PCT', '#BANCO TASA #PCT'] },
    { id:'parametros', e:['salario minimo', 'smmlv', 'tope vis', 'cual salario minimo', 'cuanto salario minimo'] },
    { id:'imprimir', e:['IMPRIMIR CONCEPTO', 'IMPRIMIR CONCEPTO #CLIENTE', 'IMPRIMIR', 'IMPRIMIR CLIENTE', 'IMPRIMIR LISTA CLIENTE', 'IMPRIMIR SIMULAR', 'IMPRIMIR tabla', 'IMPRIMIR amortizacion'] },
    { id:'deshacer', e:['DESHACER', 'DESHACER ultimo', 'DESHACER cambio', 'DESHACER eso'] },
    { id:'historial', e:['HISTORIAL', 'VER HISTORIAL', 'HISTORIAL HOY', 'que REGISTRAR', 'HISTORIAL ARKO', 'que hiciste'] },
    { id:'respaldo', e:['RESPALDO', 'NUEVO RESPALDO', 'EMITIR RESPALDO', 'descarga RESPALDO', 'descargar RESPALDO', 'REGISTRAR RESPALDO', 'haz RESPALDO'] },
    { id:'demostracion', e:['DEMO', 'cargar DEMO', 'VER DEMO', 'cargar DEMO CLIENTE', 'quiero probar', 'probar programa'] },
    { id:'cargar_documentos', e:['cargar DOC', 'subir DOC', 'adjuntar DOC', 'REGISTRAR DOC', 'cargar DOC #CLIENTE', 'leer DOC', 'escanear DOC', 'subir archivo', 'cargar certificado'] },
    { id:'explicar', e:['QUE_ES', 'QUE_ES #PRODUCTO', 'QUE_ES #TIPO', 'QUE_ES palabra', 'QUE_ES DSCR', 'QUE_ES VIS', 'QUE_ES ley', 'explica CONCEPTO', 'QUE_ES CONCEPTO', 'QUE_ES #ESTADO', 'diferencia #PRODUCTO #PRODUCTO', 'QUE_ES #CAMPO'] },
    { id:'como_hacer', e:['COMO', 'COMO NUEVO CLIENTE', 'COMO EMITIR CONCEPTO', 'COMO cargar DOC', 'COMO REGISTRAR', 'COMO se calcula', 'COMO funciona', 'COMO cambiar', 'COMO agregar BANCO', 'COMO RESPALDO', 'COMO usar'] },
    { id:'salir', e:['SALIR'] },
    { id:'voz', e:['VOZ', 'activa VOZ', 'desactiva VOZ', 'lee VOZ', 'habla'] }
  ];

  /** Convierte una frase en su forma canónica: marcadores, conceptos y palabras restantes. */
  function canonica(T, marcas){
    const out = [];
    const usadas = {};
    marcas.forEach(m => { for (let k = m.ini; k < m.fin; k++) usadas[k] = true; out.push({ pos:m.ini, t:m.marca }); });
    const C = buscar(T, IDX.concepto, Object.assign({}, usadas));
    C.forEach(c => { for (let k = c.ini; k < c.fin; k++) usadas[k] = true; out.push({ pos:c.ini, t:c.clave }); });
    T.forEach((t, i) => {
      if (usadas[i] || VACIAS.has(t.t) || /^[$%/:-]$/.test(t.t)) return;
      out.push({ pos:i, t:t.num !== undefined ? '#NUM' : raiz(t.t) });
    });
    return out.sort((a, b) => a.pos - b.pos).map(x => x.t);
  }
  /** Lo mismo para un ejemplo escrito a mano: las mayúsculas son conceptos y #… marcadores. */
  function canonicaEjemplo(e){
    return e.split(' ').filter(Boolean).flatMap(w => {
      if (/^#/.test(w) || /^[A-Z_]+$/.test(w)) return [w];
      const T = resolverNumeros(fichas(w));
      return canonica(T, []);
    });
  }
  INTENCIONES.forEach(it => { it.c = it.e.map(canonicaEjemplo); });

  const peso = t => /^#/.test(t) ? 2.2 : /^[A-Z_]+$/.test(t) ? 2 : 1;
  function similitud(A, B){
    // A: frase del usuario; B: ejemplo.
    if (!A.length || !B.length) return 0;
    const usadosA = new Array(A.length).fill(false);
    let comun = 0;
    B.forEach(b => {
      let mejor = 0, idx = -1;
      A.forEach((a, i) => {
        if (usadosA[i]) return;
        const p = a === b ? 1 : (/^[#A-Z]/.test(a) || /^[#A-Z]/.test(b)) ? 0 : parecido(a, b);
        if (p > mejor){ mejor = p; idx = i; }
      });
      if (idx >= 0){ usadosA[idx] = true; comun += mejor * peso(b); }
    });
    const totB = B.reduce((s, b) => s + peso(b), 0), totA = A.reduce((s, a) => s + peso(a), 0);
    return 0.62 * comun / totB + 0.38 * comun / totA;
  }

  /* ── 5. Entender ── */
  /**
   * contexto: { clientes:[{id,nombre,documento}], bancos:[{id,nombre}], hoy:'aaaa-mm-dd' }
   * Devuelve { texto, intencion, confianza, alternativas:[{intencion, confianza}], entidades, datos, canon }.
   */
  function entender(texto, contexto){
    contexto = contexto || {};
    const original = String(texto || '').trim();
    const s = plano(original);
    const F = fichas(original);
    F.forEach(f => { f.crudo = f.t; });
    const T = resolverNumeros(F);
    const usadas = {};
    const E = { clientes:[], bancos:[], productos:[], tipos:[], estados:[], modulos:[], campos:[], dinero:[], numeros:[], plazos:[], porcentajes:[], fechas:[], telefonos:[], correos:[], documentos:[], edades:[], anios:[] };
    const marcas = [];
    const marcar = (lista, m, marca, extra) => { lista.push(Object.assign({}, m, extra || {})); marcas.push({ ini:m.ini, fin:m.fin, marca }); for (let k = m.ini; k < m.fin; k++) usadas[k] = true; };

    // Correos y teléfonos (antes que los números).
    T.forEach((t, i) => {
      if (/@/.test(t.t)){ marcar(E.correos, { ini:i, fin:i + 1, v:t.t }, '#CORREO'); }
    });
    T.forEach((t, i) => {
      if (usadas[i] || t.num === undefined || t.escala || t.pct) return;
      const crudo = (F.find(f => f.ini === t.ini) || {}).crudo || t.t;
      const dig = String(crudo).replace(/\D/g, '');
      if (/^3\d{9}$/.test(dig) || /^60\d{8}$/.test(dig)){ marcar(E.telefonos, { ini:i, fin:i + 1, v:dig }, '#TEL'); return; }
      const ant = T[i - 1] && T[i - 1].t;
      if (dig.length >= 6 && /^(cedula|cc|nit|documento|identificacion|ce|pasaporte|numero)$/.test(ant || '')){
        const dv = T[i + 1] && T[i + 1].t === '-' && T[i + 2] && T[i + 2].num !== undefined ? '-' + T[i + 2].t : '';
        marcar(E.documentos, { ini:i, fin:i + (dv ? 3 : 1), v:crudo + dv }, '#DOCID');
      }
    });
    // Fechas, sobre el texto plano: se marcan las fichas que cubren.
    fechas(s, contexto.hoy).forEach(fe => {
      const ini = T.findIndex(t => t.ini >= fe.ini), finIdx = T.findIndex(t => t.ini >= fe.fin);
      const fin = finIdx < 0 ? T.length : finIdx;
      if (ini < 0 || ini >= fin || Array.from({ length:fin - ini }, (_, k) => usadas[ini + k]).some(Boolean)) return;
      marcar(E.fechas, { ini, fin, v:fe.v }, '#FECHA');
    });
    // Cliente nombrado (antes que los diccionarios, que tienen palabras comunes).
    const cli = buscarCliente(T, contexto.clientes, usadas);
    // Bancos: los de partida y los que el usuario creó.
    const idxBancos = IDX.banco.concat(indexar((contexto.bancos || []).reduce((o, b) => { if (!BANCOS_ALIAS[b.id]) o[b.id] = [b.nombre]; return o; }, {}), 'banco', 6)).sort((a, b) => b.f.length - a.f.length);
    const bancosOk = new Set((contexto.bancos || []).map(b => b.id));
    const B = buscar(T, idxBancos, Object.assign({}, usadas)).filter(b => !bancosOk.size || bancosOk.has(b.clave));
    // Si el cliente y un banco se pisan (un cliente «Bogotá…»), gana el más largo.
    const pisa = (a, b) => a && b && a.ini < b.fin && b.ini < a.fin;
    if (cli && !B.some(b => pisa(b, cli) && (b.fin - b.ini) >= (cli.fin - cli.ini))){
      marcar(E.clientes, cli, '#CLIENTE');
    }
    B.forEach(b => { if (!Array.from({ length:b.fin - b.ini }, (_, k) => usadas[b.ini + k]).some(Boolean)) marcar(E.bancos, b, '#BANCO'); });
    const LISTA = { producto:[E.productos, '#PRODUCTO'], modulo:[E.modulos, '#MODULO'], tipo:[E.tipos, '#TIPO'], estado:[E.estados, '#ESTADO'], campo:[E.campos, '#CAMPO'] };
    buscar(T, IDX_ENTIDADES, Object.assign({}, usadas)).forEach(m => marcar(LISTA[m.tag][0], m, LISTA[m.tag][1]));
    // Números: plazos, porcentajes, dinero y cifras sueltas.
    T.forEach((t, i) => {
      if (usadas[i] || t.num === undefined) return;
      const sig = T[i + 1] && T[i + 1].t;
      const prev = T[i - 1] && T[i - 1].t, prev2 = T[i - 2] && T[i - 2].t, sig2 = T[i + 2] && T[i + 2].t, sig3 = T[i + 3] && T[i + 3].t;
      /* «tiene 45 años», «45 años de edad», «edad de 45 años»: es la edad, no el plazo. */
      if ((sig === 'anos' || sig === 'ano') && (/^(tiene|edad|cumple|cumplio)$/.test(prev || '') || /^(edad|tiene)$/.test(prev2 || '') && prev === 'de' || (sig2 === 'de' && sig3 === 'edad'))){
        marcar(E.edades, { ini:i, fin:i + 2 + (sig2 === 'de' && sig3 === 'edad' ? 2 : 0), v:t.num }, '#EDAD'); return; }
      if (sig === 'anos' || sig === 'ano'){ marcar(E.plazos, { ini:i, fin:i + 2, v:t.num, unidad:'anios' }, '#PLAZO'); return; }
      /* Un año suelto («nació en 1980»): no es dinero. */
      if (!t.dinero && !t.escala && t.num >= 1900 && t.num <= 2100 && Math.round(t.num) === t.num && /^(en|del|de|ano)$/.test(prev || '')){ marcar(E.anios, { ini:i, fin:i + 1, v:t.num }, '#ANIO'); return; }
      if (sig === 'meses' || sig === 'mes'){ marcar(E.plazos, { ini:i, fin:i + 2, v:t.num, unidad:'meses' }, '#PLAZO'); return; }
      const ant = T[i - 1] && T[i - 1].t, ant2 = T[i - 2] && T[i - 2].t;
      if (t.pct || (t.num <= 40 && !t.dinero && (ant === 'tasa' || ant2 === 'tasa' || (ant === 'al' && !t.escala)))){ marcar(E.porcentajes, { ini:i, fin:i + 1, v:t.num }, '#PCT'); return; }
      if (t.dinero || t.num >= 10000){ marcar(E.dinero, { ini:i, fin:i + 1, v:t.num }, '#DINERO'); return; }
      marcar(E.numeros, { ini:i, fin:i + 1, v:t.num }, '#NUM');
    });

    const canon = canonica(T, marcas);
    // Puntaje de cada intención.
    const puntajes = INTENCIONES.map(it => ({ intencion:it.id, confianza:Math.max(...it.c.map(ej => similitud(canon, ej))) }));
    ajustar(puntajes, E, canon, s);
    puntajes.sort((a, b) => b.confianza - a.confianza);
    const datos = extraerDatos(T, E, s);
    const r = { texto:original, plano:s, intencion:puntajes[0].confianza >= 0.42 ? puntajes[0].intencion : 'desconocida',
      confianza:Math.round(puntajes[0].confianza * 100) / 100, alternativas:puntajes.slice(0, 4).map(p => ({ intencion:p.intencion, confianza:Math.round(p.confianza * 100) / 100 })),
      entidades:E, datos, canon, fichas:T };
    r.resto = restoLibre(T, usadas);
    r.notaTexto = textoDeNota(original);
    return r;
  }

  /** Reglas que corrigen el puntaje de los ejemplos con lo que se sabe de la frase. */
  function ajustar(P, E, canon, s){
    const sube = (id, v) => { const p = P.find(x => x.intencion === id); if (p) p.confianza = Math.min(1, p.confianza + v); };
    const baja = (id, v) => { const p = P.find(x => x.intencion === id); if (p) p.confianza = Math.max(0, p.confianza - v); };
    const tiene = c => canon.indexOf(c) >= 0;
    const valores = E.dinero.length + E.numeros.length + E.plazos.length + E.fechas.length + E.telefonos.length + E.correos.length + E.documentos.length + E.porcentajes.length;
    // Datos del perfil con valor: registrar, salvo que pida simular, crear o la capacidad.
    if (E.campos.length && (valores || E.productos.length) && !tiene('SIMULAR') && !tiene('CUOTA') && !tiene('CAPACIDAD') && !tiene('NUEVO') && !tiene('QUE_ES') && !tiene('COMO')) sube('registrar_dato', 0.25);
    if (tiene('NUEVO') && (tiene('CLIENTE') || E.tipos.length)) sube('crear_cliente', 0.2);
    if (tiene('NUEVO') && tiene('CONCEPTO')) { sube('emitir_concepto', 0.25); baja('crear_cliente', 0.4); }
    if (tiene('NUEVO') && tiene('RESPALDO')) { sube('respaldo', 0.3); baja('crear_cliente', 0.4); }
    if ((tiene('SIMULAR') || tiene('CUOTA')) && !tiene('CAPACIDAD')) { sube('simular', 0.15); baja('registrar_dato', 0.3); }
    if (tiene('CAPACIDAD')) { sube('capacidad', 0.2); baja('registrar_dato', 0.3); baja('simular', 0.1); }
    if (E.estados.length && (tiene('MARCAR') || tiene('ESTADO') || tiene('REGISTRAR'))) sube('cambiar_estado', 0.2);
    if (E.estados.length && (tiene('VER') || tiene('LISTA') || tiene('CONTAR') || tiene('CLIENTE') && !E.clientes.length)) baja('cambiar_estado', 0.25);
    if (tiene('CONTAR')) { sube('contar_clientes', 0.15); baja('listar_clientes', 0.1); }
    if (tiene('QUE_ES')) { sube('explicar', 0.15); baja('registrar_dato', 0.3); }
    if (tiene('COMO') && !/como (va|esta|le va|vamos)/.test(s)) { sube('como_hacer', 0.15); baja('crear_cliente', 0.25); baja('emitir_concepto', 0.25); baja('respaldo', 0.25); }
    if (/^\s*(si|no|ok|dale|listo|cancela|cancelar)\s*$/.test(s)) { sube(/^(no|cancela|cancelar)/.test(s) ? 'negar' : 'confirmar', 0.3); }
    if (!/^(si|no)\b/.test(s) && canon.length > 2) { baja('confirmar', 0.3); baja('negar', 0.3); }
    if (E.bancos.length && tiene('TASA')) { sube('tasa_banco', 0.2); baja('viable_banco', 0.2); }
    if (tiene('TASA') && !tiene('SIMULAR') && !tiene('CUOTA') && !E.dinero.length) { sube('tasa_banco', 0.2); baja('mejor_opcion', 0.25); }
    if (E.bancos.length && tiene('VIABLE') && !tiene('CLIENTE')) sube('viable_banco', 0.1);
    if (tiene('DOC') && tiene('PIDE') && (E.productos.length || E.tipos.length)) { sube('docs_requeridos', 0.2); baja('docs_faltantes', 0.2); }
    if (tiene('DOC') && tiene('FALTA')) sube('docs_faltantes', 0.1);
    if (tiene('ELIMINAR') && !tiene('CLIENTE') && !E.clientes.length) baja('eliminar_cliente', 0.3);
    if (canon[0] === 'NOTA' || /^\s*(nota|anota|apunta)\b/.test(s)) { sube('agregar_nota', 0.2); baja('ir_modulo', 0.2); }
    if (tiene('ELIMINAR') && tiene('NOTA')) { sube('borrar_nota', 0.35); baja('agregar_nota', 0.5); baja('eliminar_cliente', 0.4); }
    /* Un campo sí/no con su negación («no tiene reportes») es un dato, no una respuesta «no». */
    const siNo = E.campos.some(c => ((Catalogo.campo(c.clave) || {}).tipo) === 'si/no');
    if (siNo && !tiene('QUE_ES') && !tiene('COMO')) { sube('registrar_dato', 0.35); baja('negar', 0.5); baja('confirmar', 0.5); }
    if (E.edades.length || E.anios.length && E.campos.some(c => c.clave === 'fechaNacimiento')) { sube('registrar_dato', 0.3); baja('simular', 0.3); }
    if (E.campos.some(c => c.clave === 'cuotaInicial')) { baja('simular', 0.4); sube('registrar_dato', 0.2); }
    if (E.bancos.length && tiene('TASA') && (E.porcentajes.length || E.numeros.some(n => n.v > 0 && n.v < 40)) && !tiene('SIMULAR') && !tiene('CUOTA')) { sube('actualizar_tasa', 0.35); baja('tasa_banco', 0.3); }
    if (/\b(smmlv|salario minimo|minimo legal|tope vis|tope de vis|tope de la vis)\b/.test(s) && !/\d/.test(s)) { sube('parametros', 0.6); baja('registrar_dato', 0.5); baja('listar_clientes', 0.5); }
    if (tiene('IMPRIMIR')) { sube('imprimir', 0.25); baja('ir_modulo', 0.3); baja('emitir_concepto', 0.15); baja('respaldo', tiene('RESPALDO') ? 0 : 0.2); }
    if (tiene('IMPRIMIR') && tiene('RESPALDO')) { sube('respaldo', 0.3); baja('imprimir', 0.3); }
    if (E.modulos.length || ((tiene('IR') || tiene('ABRIR')) && Object.keys(MODULO_POR_CONCEPTO).some(tiene))) sube('ir_modulo', 0.1);
    if (E.clientes.length && E.modulos.length === 0 && (tiene('ABRIR') || tiene('VER')) && !tiene('DOC') && !tiene('CONCEPTO')) sube('abrir_cliente', 0.1);
  }

  /** Lo que la frase dice que no se volvió entidad ni palabra vacía (para buscar en la ayuda o como nombre). */
  function restoLibre(T, usadas){ return T.filter((t, i) => !usadas[i]).map(t => t.t).filter(w => !VACIAS.has(w)).join(' '); }

  /** Texto de una nota: lo que sigue a «que», «:» o a la palabra nota. */
  function textoDeNota(original){
    const m = /(?:nota|anota|anotar|apunta|apuntar|recuerda|observaci[oó]n|comentario)\s*(?:de|para)?\s*(?:[^:]{0,40}?)?(?::\s*|\bque\s+)(.+)$/i.exec(original);
    if (m) return m[1].trim();
    const m2 = /(?:nota|anota|apunta)\s*:?\s*(.+)$/i.exec(original);
    return m2 ? m2[1].trim() : '';
  }

  /** Nombre y otros textos libres de «crear cliente»: lo que viene tras «llamado», «se llama», «de nombre» o «nombre». */
  function nombreLibre(original){
    const PAL = "[A-Za-zÁÉÍÓÚÑáéíóúñü][A-Za-zÁÉÍÓÚÑáéíóúñü.'&-]*";
    const NOMBRE = '(' + PAL + '(?:\\s+(?:de|del|la|los|las|y|&|' + PAL + ')){0,7})';
    const disparadores = ['llamad[oa]', 'se llama', 'de nombre', 'a nombre de', 'nombre(?: es)?', 'cliente(?: nuev[oa])?', 'nuev[oa]', 'crea(?:r|me)?'];
    // Donde empiezan los demás datos: tipo, cédula, ciudad, montos…
    const corte = /\s+(?:asalariad[oa]|independiente|rentista|pensionad[oa]|jubilad[oa]|empresa|constructora|promotora|empleado|empleada|contratista|con|que|quien|tipo|c[eé]dula|cc|nit|documento|tel[eé]fono|celular|correo|ciudad|vive|de\s+\d|quiere|solicita|pide|necesita|gana|ingreso|salario|sueldo|por|para|en|y\s+(?:quiere|gana|pide|su|tel|cel|correo|vive|es)|residente|del\s+exterior|es)\b.*$/i;
    const GEN = /^(nuevo|nueva|un|una|el|la|para|que|cliente|persona|natural|juridica|jurídica|llamad[oa])$/i;
    const NO = /^(nuevo|nueva|un|una|el|la|para|que|cliente|asalariad[oa]|independiente|rentista|pensionad[oa]|empresa|constructora|persona|natural|juridica|jurídica)$/i;
    for (const d of disparadores){
      const re = new RegExp('(?:^|\\s)' + d + '\\s*:?\\s+' + NOMBRE, 'i');
      const m = re.exec(original);
      if (!m) continue;
      let partes = m[1].trim().split(/\s+/);
      // Fuera las palabras genéricas del comienzo; un tipo en minúscula también («cliente asalariado Juan»).
      while (partes.length > 1 && (GEN.test(partes[0]) || NO.test(partes[0]) && partes[0] === partes[0].toLowerCase())) partes.shift();
      partes = partes.join(' ').replace(corte, '').trim().replace(/[.,;]+$/, '').split(/\s+/).filter(Boolean);
      if (partes.length === 1 && NO.test(partes[0])) continue;
      if (!partes.length) continue;
      return partes.map(w => /^(de|del|la|los|las|y)$/i.test(w) ? w.toLowerCase() : /^(sas|s\.a\.s\.?|ltda|s\.a\.)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    }
    return '';
  }

  /**
   * Reparte los valores entre los campos nombrados: cada campo toma el primer
   * valor de su tipo que aparezca después de él y antes del campo siguiente.
   * Devuelve [{ k, valor, texto }].
   */
  function extraerDatos(T, E, s){
    const out = [];
    const valores = []
      .concat(E.dinero.map(x => ({ ini:x.ini, tipo:'dinero', v:x.v })))
      .concat(E.numeros.map(x => ({ ini:x.ini, tipo:'numero', v:x.v })))
      .concat(E.porcentajes.map(x => ({ ini:x.ini, tipo:'pct', v:x.v })))
      .concat(E.fechas.map(x => ({ ini:x.ini, tipo:'fecha', v:x.v })))
      .concat(E.telefonos.map(x => ({ ini:x.ini, tipo:'tel', v:x.v })))
      .concat(E.correos.map(x => ({ ini:x.ini, tipo:'correo', v:x.v })))
      .concat(E.documentos.map(x => ({ ini:x.ini, tipo:'docid', v:x.v })))
      .sort((a, b) => a.ini - b.ini);
    const usados = new Set();
    let C = E.campos.slice().sort((a, b) => a.ini - b.ini).map(c => Object.assign({}, c));
    /* «el codeudor gana 3 millones», «la esposa tiene cuotas de 800 mil»: el sujeto cambia el campo. */
    const sujetos = T.map((t, i) => SUJETO_CODEUDOR.test(t.t) ? i : -1).filter(i => i >= 0);
    if (sujetos.length){
      C.forEach(c => {
        if (!DEL_CODEUDOR[c.clave]) return;
        const j = sujetos.filter(x => x < c.ini).pop();
        // El sujeto vale hasta que aparezca otro campo del titular o «el titular / él / ella».
        if (j !== undefined && c.ini - j <= 5 && !T.slice(j + 1, c.ini).some(t => /^(titular|cliente|el|ella)$/.test(t.t) && t.t !== 'el')) c.clave = DEL_CODEUDOR[c.clave];
      });
      // El sujeto solo («codeudor») ya no es un campo si a continuación viene uno de los suyos.
      C = C.filter(c => !(c.clave === 'ingresoCodeudor' && C.some(o => o !== c && o.ini > c.ini && o.ini - c.fin <= 3 && /Codeudor$/.test(o.clave))));
    }
    const tipoDe = k => TIPO_CAMPO[k] || (Catalogo.campo(k) || {}).tipo || 'texto';
    C.forEach((c, n) => {
      const hasta = C[n + 1] ? C[n + 1].ini : Infinity;
      const tipo = tipoDe(c.clave);
      const acepta = v => {
        if (tipo === 'dinero') return v.tipo === 'dinero' || v.tipo === 'numero' && v.v >= 100 || v.tipo === 'pct' && c.clave === 'montoSolicitado';
        if (tipo === 'numero') return v.tipo === 'numero' || v.tipo === 'dinero' && c.clave !== 'plazoAnios';
        if (tipo === 'fecha') return v.tipo === 'fecha';
        if (c.clave === 'telefono') return v.tipo === 'tel' || v.tipo === 'numero' || v.tipo === 'dinero';
        if (c.clave === 'correo') return v.tipo === 'correo';
        if (c.clave === 'documento') return v.tipo === 'docid' || v.tipo === 'dinero' || v.tipo === 'numero';
        return false;
      };
      let v = valores.find(x => !usados.has(x) && x.ini > c.ini && x.ini < hasta && acepta(x));
      // También vale el valor justo antes («8 millones de salario»), si no es de otro campo.
      if (!v) v = valores.slice().reverse().find(x => !usados.has(x) && x.ini < c.ini && x.ini >= (C[n - 1] ? C[n - 1].fin : 0) && acepta(x) && c.ini - x.ini <= 3);
      if (v){
        usados.add(v);
        let valor = v.v;
        if (c.clave === 'documento' && v.tipo !== 'docid'){ const f = T[v.ini]; valor = (f && (f.crudo || f.t)) || String(v.v); }
        if (c.clave === 'telefono') valor = String(v.v);
        if (v.tipo === 'pct') { out.push({ k:c.clave, valor:null, pctDelValor:v.v, campo:c }); return; }
        out.push({ k:c.clave, valor, campo:c });
        return;
      }
      if (tipo === 'fecha' && E.anios.length){ out.push({ k:c.clave, valor:null, soloAnio:E.anios[0].v, campo:c }); return; }
      if (tipo === 'si/no'){
        const tramo = T.slice(c.fin, Math.min(hasta, c.fin + 4)).map(t => t.t);
        const antes = T.slice(Math.max(0, c.ini - 3), c.ini).map(t => t.t);
        const neg = antes.concat(tramo).some(w => /^(no|sin|ningun|ninguna|ninguno|nada)$/.test(w));
        out.push({ k:c.clave, valor:!neg, campo:c });
        return;
      }
      if (tipo === 'texto' || tipo === 'opciones'){
        const tramo = T.slice(c.fin, Math.min(hasta, T.length)).filter(t => t.num === undefined || c.clave === 'nombreProyecto');
        let txt = tramo.map(t => t.crudo || t.t).join(' ').replace(/^(es|de|del|la|el|en|como|:)\s+/g, '').replace(/^(es|de|del|la|el|en|como)\s+/g, '').trim();
        txt = txt.replace(/\s+(y|,)\s*$/, '').split(/\s+(?:y|,)\s+(?=\S+\s)/)[0];
        if (c.clave === 'tipoContrato'){
          const op = ['indefinido', 'fijo', 'obra', 'prestacion'].find(w => txt.indexOf(w) >= 0);
          const mapa = { indefinido:'Término indefinido', fijo:'Término fijo', obra:'Obra o labor', prestacion:'Prestación de servicios' };
          if (op) out.push({ k:c.clave, valor:mapa[op], campo:c });
          return;
        }
        if (txt && txt.length <= 80 && !/^(cliente|su|el|la)$/.test(txt)) out.push({ k:c.clave, valor:txt, campo:c, texto:true });
      }
    });
    // Plazo sin decir «plazo»: «a 20 años».
    if (!out.some(d => d.k === 'plazoAnios') && E.plazos.length){
      const p = E.plazos[0];
      out.push({ k:'plazoAnios', valor:p.unidad === 'meses' ? Math.round(p.v / 12 * 10) / 10 : p.v, campo:null });
    }
    // Crédito nombrado: es el que solicita.
    if (E.productos.length) out.push({ k:'producto', valor:E.productos[0].clave, campo:null });
    // Teléfono, correo y documento sin decir el campo.
    if (!out.some(d => d.k === 'telefono') && E.telefonos.length) out.push({ k:'telefono', valor:E.telefonos[0].v, campo:null });
    if (!out.some(d => d.k === 'correo') && E.correos.length) out.push({ k:'correo', valor:E.correos[0].v, campo:null });
    if (!out.some(d => d.k === 'documento') && E.documentos.length) out.push({ k:'documento', valor:E.documentos[0].v, campo:null });
    // La edad no es un campo: ARKO pide la fecha de nacimiento.
    if (E.edades.length) out.push({ k:'edad', valor:E.edades[0].v, campo:null });
    return out;
  }

  /* ── Búsqueda en la ayuda (BM25 sencillo) ── */
  /** Raíz más agresiva, solo para buscar en la ayuda: «emito», «emite» y «emitir» dan «emit». */
  function raizAyuda(w){
    w = raiz(w);
    const m = /^(.{4,}?)(amos|emos|imos|ando|iendo|ados|idos|adas|idas|ado|ido|ada|ida|ar|er|ir|as|es|an|en|a|e|o)$/.exec(w);
    return m ? m[1] : w;
  }
  function terminos(t){ return plano(String(t).replace(/<[^>]+>/g, ' ')).split(/[^a-z0-9]+/).filter(w => w.length > 1 && !VACIAS.has(w) && !/^(como|hago|puedo|hacer|pasos)$/.test(w)).map(raizAyuda); }
  /** docs: [{ id, titulo, texto, tipo, ... }]. */
  function indice(docs){
    const D = docs.map(d => { const tt = terminos(d.titulo), tx = terminos(d.texto); return { d, tt, tx, largo:tt.length * 2 + tx.length }; });
    const df = {};
    D.forEach(x => new Set(x.tt.concat(x.tx)).forEach(w => df[w] = (df[w] || 0) + 1));
    const medio = D.reduce((s, x) => s + x.largo, 0) / Math.max(1, D.length);
    return { D, df, medio, n:D.length };
  }
  function consultar(I, pregunta, max){
    const Q = Array.from(new Set(terminos(pregunta)));
    if (!Q.length || !I || !I.n) return [];
    const k1 = 1.4, b = 0.7;
    const res = I.D.map(x => {
      let s = 0;
      Q.forEach(q => {
        // El término o uno parecido (errores de escritura).
        const cuenta = arr => arr.reduce((n, w) => n + (w === q ? 1 : (q.length > 4 && parecido(w, q) >= 0.85 ? 0.7 : 0)), 0);
        const f = cuenta(x.tt) * 2.5 + cuenta(x.tx);
        if (!f) return;
        const df = I.df[q] || 1;
        const idf = Math.log(1 + (I.n - df + 0.5) / (df + 0.5));
        s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * x.largo / I.medio));
      });
      return { doc:x.d, puntaje:s };
    }).filter(r => r.puntaje > 0).sort((a, c) => c.puntaje - a.puntaje);
    return res.slice(0, max || 3);
  }

  /** Clientes cuyo nombre se parece a alguna palabra de la frase («laurra» → Laura), para sugerir. */
  function parecidos(texto, clientes){
    const W = fichas(texto).map(f => f.t).filter(w => w.length >= 4 && !VACIAS.has(w) && !PALABRAS_DIC.has(w) && !/\d/.test(w));
    return (clientes || []).map(c => {
      const N = nombreFichas(c.nombre);
      const p = W.reduce((s, w) => s + Math.max(0, ...N.map(n => n.length >= 4 ? parecido(w, n) : 0)), 0);
      return { c, p };
    }).filter(x => x.p >= 0.85).sort((a, b) => b.p - a.p).map(x => x.c);
  }

  /** Nombre del campo para mostrar. */
  function etiquetaCampo(k){
    const B = { telefono:'Teléfono', correo:'Correo', ciudad:'Ciudad', documento:'Cédula o NIT', asesor:'Asesor responsable', nombre:'Nombre', producto:'Crédito que solicita' };
    return B[k] || (Catalogo.campo(k) || {}).lab || k;
  }

  return { plano, fichas, resolverNumeros, distancia, parecido, parecidos, entender, extraerDatos, nombreLibre, textoDeNota, indice, consultar, etiquetaCampo,
    INTENCIONES, MODULOS, MODULO_POR_CONCEPTO, BASICOS, PRODUCTOS, TIPOS, ESTADOS, CAMPOS };
})();
