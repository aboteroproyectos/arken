/* ══════════════════════════════════════════════════════════════════════════
   ARKO — el asistente virtual de ARKEN BANK.

   Conversa con el usuario en español, entiende lo que pide con el motor de
   fuente/nucleo/60-arko.js y lo EJECUTA en el programa: crea clientes,
   registra datos del perfil, cambia estados, anota, calcula, compara bancos,
   emite conceptos, navega y explica. Funciona sin internet y sin ninguna IA.

   Reglas:
   · Toda escritura pasa por Modelo, que exige el permiso del rol y deja la
     auditoría. ARKO, además, anota en la auditoría cada acción con lo que el
     usuario pidió («ARKO · …»).
   · Lo que se puede deshacer se deshace con «deshacer» (cambios del perfil,
     estado, notas y clientes creados). Lo que no tiene vuelta (emitir un
     concepto, eliminar un cliente) pide confirmación antes.
   · La conversación de cada usuario queda en este equipo (localStorage) y se
     ve otra vez al abrir ARKO.
   ══════════════════════════════════════════════════════════════════════════ */
const ArkoUI = (function(){
  const MAX_HISTORIAL = 160;
  let montado = false, abierto = false;
  let pendiente = null;              // pregunta o confirmación en curso
  const deshacer = [];               // [{ descripcion, revertir }]
  const memoria = { cliente:null, intencion:null, banco:null, producto:null, modulo:null, moduloAnterior:null, r:null };
  let historial = [];                // [{ de:'u'|'a', html, fecha }]
  let acciones = [];                 // [{ fecha, pedido, hecho }]
  let botonesVivos = {};             // id → fn
  let recuerdo = [], recuerdoPos = -1;
  let indiceAyuda = null;

  /* ── Utilidades ── */
  const clave = s => 'arko-' + s + '-' + (Sesion.usuario ? Sesion.usuario.usuario : '');
  function guardarLocal(){
    try {
      localStorage.setItem(clave('historial'), JSON.stringify(historial.slice(-MAX_HISTORIAL)));
      localStorage.setItem(clave('acciones'), JSON.stringify(acciones.slice(-300)));
    } catch(e){}
  }
  function cargarLocal(){
    try { historial = JSON.parse(localStorage.getItem(clave('historial')) || '[]'); } catch(e){ historial = []; }
    try { acciones = JSON.parse(localStorage.getItem(clave('acciones')) || '[]'); } catch(e){ acciones = []; }
  }
  function nombreCorto(c){ return c ? String(c.nombre).split(/\s+/).slice(0, 2).join(' ') : ''; }
  function primerNombre(){ const u = Sesion.usuario; return u ? String(u.nombre || u.usuario).split(/\s+/)[0] : ''; }
  function lista(items){ return '<ul class="arko-l">' + items.map(x => '<li>' + x + '</li>').join('') + '</ul>'; }
  function b(texto, cmd, clase){ return { t:texto, cmd, clase }; }
  function bf(texto, fn, clase){ return { t:texto, fn, clase }; }
  function contexto(){
    return { clientes:(S.clientes || []).map(c => ({ id:c.id, nombre:c.nombre, documento:c.documento })),
      bancos:Modelo.bancos().map(x => ({ id:x.id, nombre:x.nombre })), hoy:Util.hoyISO() };
  }
  async function registrar(pedido, hecho, clienteId){
    acciones.push({ fecha:new Date().toISOString(), pedido, hecho });
    guardarLocal();
    try { await Auditoria.registrar('ARKO', 'asistente', '«' + String(pedido).slice(0, 160) + '» → ' + hecho, clienteId || null); } catch(e){ RegistroTecnico.anotar('ARKO auditoría', e); }
  }
  function moduloNombre(id){ const m = MODULOS.find(x => x.id === id); return id === 'admin' ? 'Administración' : id === 'config' ? 'Configuración' : m ? m.id + ' · ' + m.nombre : id; }

  /* ── Montaje del panel ── */
  function montar(){
    if (montado) return;
    montado = true;
    const fab = document.createElement('button');
    fab.id = 'arkoFab'; fab.className = 'arko-fab'; fab.type = 'button'; fab.title = 'ARKO, su asistente (Ctrl + K)';
    fab.setAttribute('aria-label', 'Abrir ARKO, el asistente');
    fab.innerHTML = '<span class="arko-fab-ic" aria-hidden="true">' + icono() + '</span><span class="arko-fab-t">ARKO</span>';
    fab.style.display = 'none';
    fab.onclick = () => alternar();
    document.body.appendChild(fab);
    const p = document.createElement('aside');
    p.id = 'arko'; p.className = 'arko'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'ARKO, asistente virtual');
    p.innerHTML =
      '<div class="arko-head"><div class="arko-id"><span class="arko-av">' + icono() + '</span><div><div class="arko-nm">ARKO</div>' +
        '<div class="arko-sb">Asistente de ARKEN BANK · sin internet</div></div></div>' +
        '<div class="arko-hb"><button type="button" class="arko-ib" id="arkoVoz" title="Leer las respuestas en voz alta" aria-label="Voz">🔈</button>' +
        '<button type="button" class="arko-ib" id="arkoLimpiar" title="Borrar la conversación de la pantalla" aria-label="Borrar conversación">⟲</button>' +
        '<button type="button" class="arko-ib" id="arkoCerrar" title="Cerrar (Esc)" aria-label="Cerrar">✕</button></div></div>' +
      '<div class="arko-msgs" id="arkoMsgs" aria-live="polite"></div>' +
      '<div class="arko-sug" id="arkoSug"></div>' +
      '<div class="arko-pie"><div class="arko-auto" id="arkoAuto" role="listbox"></div>' +
        '<textarea id="arkoTxt" rows="1" placeholder="Escriba lo que necesita… (por ejemplo: «crea un cliente asalariado llamado Ana Ruiz»)" aria-label="Mensaje para ARKO" spellcheck="true"></textarea>' +
        '<button type="button" class="btn primary sm" id="arkoEnviar" aria-label="Enviar">Enviar</button></div>';
    document.body.appendChild(p);
    const txt = $('#arkoTxt');
    $('#arkoEnviar').onclick = () => enviar();
    $('#arkoCerrar').onclick = () => cerrar();
    $('#arkoLimpiar').onclick = () => { historial = []; guardarLocal(); pintarTodo(); saludar(true); };
    $('#arkoVoz').onclick = () => { Voz.alternar(); pintarVoz(); };
    txt.addEventListener('keydown', e => {
      const auto = $('#arkoAuto');
      if (e.key === 'Enter' && !e.shiftKey){
        const act = $('.arko-auto-i.on', auto);
        e.preventDefault();
        // Enter envía lo escrito; si eligió una sugerencia con las flechas, envía la sugerencia.
        if (act && auto.classList.contains('show') && !/\s$/.test(act.dataset.t)){ txt.value = act.dataset.t; }
        else if (act && auto.classList.contains('show')){ txt.value = act.dataset.t; ocultarAuto(); return; }
        enviar(); return;
      }
      if (e.key === 'Escape'){ if (auto.classList.contains('show')) ocultarAuto(); else cerrar(); return; }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && auto.classList.contains('show')){
        e.preventDefault();
        const items = $$('.arko-auto-i', auto); let i = items.findIndex(x => x.classList.contains('on'));
        items.forEach(x => x.classList.remove('on'));
        i = e.key === 'ArrowDown' ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
        items[i].classList.add('on'); return;
      }
      if (e.key === 'Tab' && auto.classList.contains('show')){ const act = $('.arko-auto-i.on', auto) || $('.arko-auto-i', auto); if (act){ e.preventDefault(); txt.value = act.dataset.t; ocultarAuto(); } return; }
      if (e.key === 'ArrowUp' && !txt.value && recuerdo.length){ e.preventDefault(); recuerdoPos = Math.max(0, (recuerdoPos < 0 ? recuerdo.length : recuerdoPos) - 1); txt.value = recuerdo[recuerdoPos]; }
    });
    txt.addEventListener('input', () => { autoAjustar(txt); autocompletar(txt.value); });
    p.addEventListener('click', e => {
      const x = e.target.closest('[data-arko]');
      if (x){ e.preventDefault(); const fn = botonesVivos[x.dataset.arko]; if (fn) fn(); return; }
      const c = e.target.closest('[data-arko-cmd]');
      if (c){ e.preventDefault(); enviar(c.dataset.arkoCmd); }
      const a = e.target.closest('.arko-auto-i');
      if (a){ txt.value = a.dataset.t; ocultarAuto(); txt.focus(); }
    });
    document.addEventListener('keydown', e => {
      if (!Sesion.usuario) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.code === 'Space')){ e.preventDefault(); alternar(); }
    });
  }
  function icono(){ return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5a1.5 1.5 0 0 1 1.5 1.5v1.05A7 7 0 0 1 19 12v4.5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V12a7 7 0 0 1 5.5-6.95V4A1.5 1.5 0 0 1 12 2.5zM9 11.5a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5zm6 0a1.25 1.25 0 1 0 0 2.5 1.25 1.25 0 0 0 0-2.5zM9.5 16a.75.75 0 0 0 0 1.5h5a.75.75 0 0 0 0-1.5h-5zM2.75 12a.75.75 0 0 1 .75.75v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 .75-.75zm18.5 0a.75.75 0 0 1 .75.75v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 .75-.75z"/></svg>'; }
  function autoAjustar(t){ t.style.height = 'auto'; t.style.height = Math.min(120, t.scrollHeight) + 'px'; }

  function abrir(){
    montar();
    $('#arko').classList.add('open'); abierto = true; document.body.classList.add('arko-abierto');
    $('#arkoFab').classList.add('on');
    if (!$('#arkoMsgs').children.length) pintarTodo();
    if (!historial.length) saludar();
    pintarSugerencias(); pintarVoz();
    setTimeout(() => { const t = $('#arkoTxt'); if (t) t.focus(); }, 30);
  }
  function cerrar(){ if (!montado) return; $('#arko').classList.remove('open'); $('#arkoFab').classList.remove('on'); abierto = false; document.body.classList.remove('arko-abierto'); ocultarAuto(); Voz.callar(); }
  function alternar(){ if (abierto) cerrar(); else abrir(); }

  /* ── Mensajes ── */
  function pintarTodo(){
    const box = $('#arkoMsgs'); if (!box) return;
    box.innerHTML = historial.map(m => burbuja(m, true)).join('');
    box.scrollTop = box.scrollHeight;
  }
  function burbuja(m, viejo){
    return '<div class="arko-m ' + (m.de === 'u' ? 'u' : 'a') + (viejo ? ' viejo' : '') + '"><div class="arko-b">' + m.html + '</div><div class="arko-t">' + Util.fmtSello(m.fecha).slice(11) + '</div></div>';
  }
  function decir(de, html){
    const m = { de, html, fecha:new Date().toISOString() };
    historial.push(m); if (historial.length > MAX_HISTORIAL) historial.shift();
    guardarLocal();
    const box = $('#arkoMsgs'); if (!box) return;
    box.insertAdjacentHTML('beforeend', burbuja(m));
    box.scrollTop = box.scrollHeight;
  }
  /** Respuesta de ARKO: { html, botones:[{t, cmd}|{t, fn}], voz }. */
  function responderCon(r){
    if (!r) return;
    if (typeof r === 'string') r = { html:r };
    let html = r.html;
    if (r.botones && r.botones.length){
      html += '<div class="arko-acc">' + r.botones.map(x => {
        if (x.fn){ const id = Util.uid('ab'); botonesVivos[id] = x.fn; return '<button type="button" class="btn xs ' + (x.clase || '') + '" data-arko="' + id + '">' + esc(x.t) + '</button>'; }
        return '<button type="button" class="btn xs ' + (x.clase || 'ghost') + '" data-arko-cmd="' + esc(x.cmd) + '">' + esc(x.t) + '</button>';
      }).join('') + '</div>';
    }
    decir('a', html);
    Voz.leer(r.voz || html);
    pintarSugerencias();
  }

  /* ── Sugerencias según el módulo y el cliente abierto ── */
  function sugerencias(){
    const c = Modelo.activo(), n = c ? nombreCorto(c) : '';
    const m = Sesion.modulo;
    const L = [];
    if (pendiente && pendiente.opciones) return pendiente.opciones;
    if (pendiente && pendiente.tipo === 'confirmar') return ['Sí', 'No'];
    if (!(S.clientes || []).length) L.push('Cargar la demostración', 'Crear un cliente', '¿Qué puedes hacer?');
    if (m === '00' || m === '01'){ L.push('¿Qué tengo pendiente hoy?', 'Clientes con documentos vencidos', '¿Cuántos clientes están radicados?'); }
    if (c){
      const pf = c.perfil || {};
      if (!pf.producto) L.push('Quiere hipotecario');
      if (Catalogo.esNatural(c.tipo) && !pf.ingresoMensual) L.push('Su ingreso es de 6 millones');
      if (!pf.montoSolicitado) L.push('Pide 150 millones a 20 años');
      if (m === '03') L.push('¿Qué documentos le faltan?');
      if (m === '05') L.push('Emitir el concepto');
      L.push('¿Cuál es la mejor opción para ' + n + '?', 'Resumen de ' + n);
      if (m === '04' || m === '05') L.push('¿Y en Davivienda?');
    }
    if (m === '07') L.push('Simula 200 millones a 20 años al 12 %');
    if (m === '04') L.push('¿Qué banco tiene la mejor tasa en hipotecario?');
    if (m === '16') L.push('¿Qué es leasing habitacional?', '¿Cómo emito un concepto?');
    if (acciones.length && deshacer.length) L.push('Deshacer');
    L.push('¿Qué puedes hacer?');
    return Array.from(new Set(L)).slice(0, 5);
  }
  function pintarSugerencias(){
    const s = $('#arkoSug'); if (!s) return;
    s.innerHTML = sugerencias().map(t => '<button type="button" class="arko-chip" data-arko-cmd="' + esc(t) + '">' + esc(t) + '</button>').join('');
  }
  function pintarVoz(){ const v = $('#arkoVoz'); if (v){ v.textContent = Voz.activa() ? '🔊' : '🔈'; v.title = Voz.disponible() ? (Voz.activa() ? 'Voz activada: ARKO lee sus respuestas' : 'Leer las respuestas en voz alta') : 'Este navegador no tiene voces instaladas'; v.classList.toggle('on', Voz.activa()); } }

  /* ── Autocompletar ── */
  const PLANTILLAS = [
    'crea un cliente asalariado llamado ', 'crea un cliente independiente llamado ', 'crea una constructora llamada ', 'abre a ', 'busca al cliente ',
    'su ingreso es de ', 'el inmueble vale ', 'pide  a 20 años', 'quiere hipotecario', 'quiere leasing habitacional', 'su puntaje es ', 'su fecha de nacimiento es ',
    'marca como radicado en ', 'marca como aprobado', 'anota que ', '¿cuál es la mejor opción?', '¿es viable en Bancolombia?', '¿qué documentos le faltan?',
    '¿qué documentos pide un hipotecario para independiente?', 'simula 200 millones a 20 años al 12 %', '¿cuánto le prestan con un ingreso de 6 millones?',
    'emite el concepto', 'resumen del cliente', '¿qué tengo pendiente hoy?', 'clientes con documentos vencidos', 'clientes viables en Davivienda',
    '¿cuántos clientes están radicados?', '¿qué tasa tiene Davivienda en hipotecario?', '¿qué banco tiene la mejor tasa?', 'ir a documentos', 'abre el simulador',
    'haz un respaldo', 'deshacer', '¿qué hice hoy?', '¿qué es leasing habitacional?', '¿cómo emito un concepto?', 'cargar la demostración'
  ];
  function autocompletar(v){
    const auto = $('#arkoAuto'); if (!auto) return;
    const q = Arko.plano(v);
    if (q.length < 2){ ocultarAuto(); return; }
    const nombres = (S.clientes || []).map(c => 'abre a ' + c.nombre);
    const L = PLANTILLAS.concat(nombres).filter(t => { const p = Arko.plano(t); return p.indexOf(q) === 0 || (q.length > 3 && p.indexOf(q) > 0); }).slice(0, 5);
    if (!L.length || (L.length === 1 && Arko.plano(L[0]) === q)){ ocultarAuto(); return; }
    auto.innerHTML = L.map(t => '<div class="arko-auto-i" role="option" data-t="' + esc(t) + '">' + esc(t) + '</div>').join('') + '<div class="arko-auto-h">Tab completa · ↑↓ elige · Enter envía</div>';
    auto.classList.add('show');
  }
  function ocultarAuto(){ const a = $('#arkoAuto'); if (a){ a.classList.remove('show'); a.innerHTML = ''; } }

  /* ── Saludo y resumen del día ── */
  function saludar(corto){
    const h = new Date().getHours();
    const sal = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
    const L = Modelo.clientes();
    let html = '<p><b>' + sal + ', ' + esc(primerNombre()) + '.</b> Soy ARKO, su asistente. Escríbame lo que necesita como se lo diría a un compañero: yo lo hago en el programa y lo dejo registrado.</p>';
    if (!corto){
      if (!L.length) html += '<p>Aún no hay clientes. Puedo crear el primero o cargar la demostración para que conozca el programa.</p>';
      else html += agendaHtml();
    }
    responderCon({ html, botones:!L.length ? [b('Cargar la demostración', 'cargar la demostración', 'primary'), b('Crear un cliente', 'crear un cliente nuevo'), b('¿Qué puedes hacer?', '¿qué puedes hacer?')] :
      [b('¿Qué tengo pendiente hoy?', '¿qué tengo pendiente hoy?'), b('¿Qué puedes hacer?', '¿qué puedes hacer?')], voz:sal + '. Soy ARKO, ¿en qué le ayudo?' });
  }
  function agendaHtml(){
    const L = Modelo.clientes();
    const ev = L.map(c => ({ c, ctx:Modelo.contexto(c) }));
    const venc = ev.filter(x => x.ctx.docs.vencidos.length), falt = ev.filter(x => x.ctx.docs.faltantes.length && ['prospecto', 'en_estudio'].indexOf(x.c.estado || 'prospecto') >= 0);
    const listos = ev.filter(x => { if (['prospecto', 'en_estudio'].indexOf(x.c.estado || 'prospecto') < 0 || x.ctx.docs.faltantes.length) return false; const r = Modelo.mejor(x.c); return r && Filtros.VIABLES.indexOf(r.dictamen) >= 0; });
    const rad = L.filter(c => c.estado === 'radicado');
    const items = [];
    if (listos.length) items.push('<b>' + listos.length + '</b> cliente(s) con documentos completos y viables, listos para emitir concepto: ' + listos.slice(0, 4).map(x => enlaceCliente(x.c)).join(', ') + '.');
    if (venc.length) items.push('<b>' + venc.length + '</b> con documentos vencidos: ' + venc.slice(0, 4).map(x => enlaceCliente(x.c)).join(', ') + '.');
    if (falt.length) items.push('<b>' + falt.length + '</b> en curso con documentos por cargar.');
    if (rad.length) items.push('<b>' + rad.length + '</b> radicado(s) en el banco, esperando respuesta.');
    const ref = Modelo.bancos().filter(x => x.activo !== false && x.referencia).length;
    if (ref) items.push(ref + ' banco(s) siguen con condiciones de referencia: conviene confirmarlas.');
    return items.length ? '<p>Para hoy:</p>' + lista(items) : '<p>Todo al día: no hay documentos vencidos ni clientes listos esperando concepto.</p>';
  }
  function enlaceCliente(c){ return '<button type="button" class="arko-lnk" data-arko-cmd="' + esc('abre a ' + c.nombre) + '">' + esc(nombreCorto(c)) + '</button>'; }

  /* ── Enviar ── */
  let ocupado = false;
  async function enviar(texto){
    const t = $('#arkoTxt');
    const v = String(texto !== undefined ? texto : t.value).trim();
    if (!v || ocupado) return;
    if (texto === undefined){ t.value = ''; autoAjustar(t); }
    ocultarAuto();
    recuerdo.push(v); recuerdoPos = -1;
    decir('u', esc(v));
    ocupado = true;
    $('#arko').classList.add('pensando');
    try { responderCon(await procesar(v)); }
    catch(e){
      RegistroTecnico.anotar('ARKO', e);
      responderCon({ html:'<p>' + (e && e.permiso ? '🔒 ' : '⚠ ') + esc(e && e.message ? e.message : String(e)) + '</p>' });
    }
    finally { ocupado = false; $('#arko').classList.remove('pensando'); }
  }

  /* ── El corazón: entender y ejecutar ── */
  async function procesar(texto){
    const r = Arko.entender(texto, contexto());
    // 1. ¿Responde a algo que ARKO preguntó?
    if (pendiente){
      const p = pendiente;
      if (p.tipo === 'confirmar'){
        if (r.intencion === 'confirmar'){ pendiente = null; return await p.si(); }
        if (r.intencion === 'negar'){ pendiente = null; return p.no ? p.no() : { html:'<p>Listo, no hago nada.</p>' }; }
        pendiente = null; // otra cosa: se olvida la confirmación
      } else if (p.tipo === 'pregunta'){
        if (r.intencion === 'negar'){ pendiente = null; return { html:'<p>Bien, lo dejamos así.</p>' }; }
        const res = await p.responder(texto, r);
        if (res !== undefined && res !== false) return res;
        // No era una respuesta: se trata como un pedido nuevo.
        pendiente = null;
      }
    }
    // 2. Pedidos que siguen al anterior: «¿y en Davivienda?», «¿y para leasing?».
    seguirConversacion(r);
    memoria.r = r;
    const fn = INTENCION[r.intencion] || INTENCION.desconocida;
    const out = await fn(r, texto);
    memoria.intencion = r.intencion;
    return out;
  }
  function seguirConversacion(r){
    const E = r.entidades, sinOtra = !E.clientes.length && !E.campos.length && !E.estados.length && !E.modulos.length;
    const previa = memoria.intencion;
    if (E.bancos.length && sinOtra && r.canon.length <= 3 && ['tasa_banco', 'emitir_concepto', 'mejor_opcion', 'viable_banco', 'simular'].indexOf(previa) >= 0)
      r.intencion = previa === 'mejor_opcion' ? 'viable_banco' : previa;
    if (E.productos.length && !E.bancos.length && sinOtra && r.canon.length <= 3 && ['tasa_banco', 'docs_requeridos', 'explicar', 'mejor_opcion', 'viable_banco'].indexOf(previa) >= 0){
      r.intencion = previa;
      if (previa === 'viable_banco' && memoria.banco) r.bancoPrevio = memoria.banco;
    }
    // «¿y Carlos?»: solo el nombre, tras una consulta sobre otro cliente.
    if (E.clientes.length && r.canon.length === 1 && r.canon[0] === '#CLIENTE' && /^\s*(y|y\s+(a|de|para))\b/.test(r.plano) && ['mejor_opcion', 'docs_faltantes', 'resumen', 'simular', 'viable_banco', 'capacidad'].indexOf(previa) >= 0) r.intencion = previa;
  }

  /** El cliente del pedido: el nombrado, el abierto o el último mencionado. Si no hay, pregunta. */
  function clienteDe(r, reintentar){
    const E = r.entidades;
    if (E.clientes.length){
      const x = E.clientes[0];
      if (x.empates && x.empates.length){
        const ops = [x].concat(x.empates).map(y => Modelo.cliente(y.id)).filter(Boolean);
        pedir({ pregunta:true, opciones:ops.map(c => c.nombre), responder:async (t, r2) => {
          const n = Number((t.match(/\d+/) || [])[0]);
          const c = n && ops[n - 1] ? ops[n - 1] : (r2.entidades.clientes[0] && Modelo.cliente(r2.entidades.clientes[0].id));
          if (!c) return false;
          pendiente = null;
          r.entidades.clientes = [{ id:c.id, nombre:c.nombre }];
          return reintentar ? await reintentar(r) : undefined;
        } });
        return { pregunta:{ html:'<p>Hay ' + ops.length + ' clientes que se parecen. ¿Cuál?</p>' + lista(ops.map((c, i) => (i + 1) + '. ' + esc(c.nombre))), botones:ops.map(c => b(c.nombre, c.nombre)) } };
      }
      const c = Modelo.cliente(x.id);
      if (c){ usarCliente(c); return { c }; }
    }
    const c = Modelo.activo() || (memoria.cliente && Modelo.cliente(memoria.cliente));
    if (c) return { c };
    if (!reintentar) return { c:null };
    pedir({ responder:async (t, r2) => {
      if (!r2.entidades.clientes.length) return false;
      pendiente = null;
      r.entidades.clientes = r2.entidades.clientes;
      return await reintentar(r);
    } });
    const L = Modelo.clientes().slice(0, 5);
    return { pregunta:{ html:'<p>¿De qué cliente? Dígame su nombre o su documento.</p>', botones:L.map(c => b(nombreCorto(c), c.nombre)) } };
  }
  /** Abre el cliente (si no es el abierto) para que el usuario vea lo que ARKO hace. */
  function usarCliente(c){
    memoria.cliente = c.id;
    if (Sesion.clienteActivo !== c.id){ Sesion.analisis = null; Sesion.simulador = null; Modelo.abrir(c.id); App.render(); }
  }
  function pedir(p){ pendiente = Object.assign({ tipo:'pregunta' }, p); }
  function confirmar(html, si, opciones){ pendiente = { tipo:'confirmar', si, no:opciones && opciones.no }; return { html:html + '<p class="arko-q">¿Confirmo?</p>', botones:[b('Sí', 'sí', 'primary'), b('No', 'no')] }; }
  function ir(m){ if (Sesion.modulo !== m){ memoria.moduloAnterior = Sesion.modulo; App.ir(m); } }
  function puedeOExplica(accion){ if (!Permisos.puede(accion)){ Permisos.exigir(accion); } }

  /* ── Datos: cifras cortas («350», «800»), rangos razonables por campo ──
     Rango normal de cada campo de dinero, en pesos. Una cifra corta se lee en
     millones o en miles según cuál de las dos cae en el rango («vale 400» →
     400 millones; «cuotas de 800» → 800 mil). Lo que queda fuera del rango
     se registra solo si el usuario lo confirma. */
  const RANGOS = {
    ingresoMensual:[300000, 500e6], ingresosVariables:[0, 300e6], ingresoCodeudor:[300000, 500e6], cuotasActuales:[0, 200e6], cuotasCodeudor:[0, 200e6],
    saldoDeudas:[0, 20e9], patrimonioLiquido:[0, 200e9], valorInmueble:[10e6, 50e9], montoSolicitado:[1e6, 50e9],
    ingresosOperacionales:[10e6, 5e12], utilidadOperacional:[-1e12, 1e12], utilidadNeta:[-1e12, 1e12], gastosFinancieros:[0, 1e12],
    activoCorriente:[0, 5e12], pasivoCorriente:[0, 5e12], activoTotal:[0, 1e13], pasivoTotal:[0, 1e13], patrimonio:[-1e12, 1e13],
    costoTotalProyecto:[50e6, 5e12], valorLote:[0, 1e12], valorVentasProyecto:[50e6, 5e12], aportePropio:[0, 5e12], cuotaInicial:[0, 50e9],
    puntajeCredito:[150, 950], puntajeCodeudor:[150, 950], plazoAnios:[1, 40], unidadesTotales:[1, 5000], unidadesVendidas:[0, 5000], proyectosTerminados:[0, 500]
  };
  const enRango = (k, v) => { const r = RANGOS[k]; return !r || (v >= r[0] && v <= r[1]); };
  function interpretarValor(k, v){
    const def = Catalogo.campo(k);
    const tipo = k === 'cuotaInicial' ? 'dinero' : def ? def.tipo : 'texto';
    const notas = [];
    if (tipo === 'dinero' && typeof v === 'number'){
      if (v > 0 && v < 10000){
        const mill = v * 1e6, mil = v * 1e3;
        const elegido = enRango(k, mill) ? mill : enRango(k, mil) ? mil : null;
        if (elegido === null) return { error:'No sé si ' + Util.cant(v) + ' son millones o miles para «' + Arko.etiquetaCampo(k).toLowerCase() + '». Escríbalo completo, por ejemplo «' + Util.cant(v) + ' millones».' };
        notas.push('Tomé ' + Util.cant(v) + ' como ' + money(elegido) + (elegido === mill ? ' (millones).' : ' (miles).'));
        v = elegido;
      }
      v = Util.redondear(v);
    }
    if (k === 'plazoAnios' && typeof v === 'number' && v > 40){ notas.push('Tomé ' + v + ' como meses: ' + Util.numero(Math.round(v / 12 * 10) / 10, (v % 12) ? 1 : 0) + ' años.'); v = Math.round(v / 12 * 10) / 10; }
    if ((k === 'puntajeCredito' || k === 'puntajeCodeudor') && (v < 150 || v > 950)) return { error:'El puntaje de DataCrédito va de 150 a 950; ' + v + ' no está en ese rango.' };
    if (tipo === 'fecha' && v && v > Util.hoyISO() && k !== 'fechaIngreso') return { error:'La fecha ' + Util.fmtFecha(v) + ' está en el futuro.' };
    const fuera = typeof v === 'number' && !enRango(k, v);
    return { v, notas, fuera };
  }
  function mostrarValor(k, v){
    const def = Catalogo.campo(k);
    if (v === '' || v === null || v === undefined) return '—';
    if (k === 'producto') return esc((Catalogo.producto(v) || {}).nombre || v);
    if (!def) return esc(v);
    if (def.tipo === 'dinero') return money(v);
    if (def.tipo === 'fecha') return Util.fmtFecha(v);
    if (def.tipo === 'si/no') return v === true ? 'Sí' : v === false ? 'No' : '—';
    if (k === 'plazoAnios') return esc(v) + ' años';
    return esc(v);
  }

  /** Aplica una lista de datos a un cliente; devuelve el resumen de lo cambiado. */
  async function aplicarDatos(c, datos, pedido, op){
    const camposCli = Catalogo.camposPara(c.tipo).map(x => x.k);
    const basicos = {}, perfil = {}, filas = [], avisos = [], fuera = [];
    const pf0 = c.perfil || {};
    /* Lo que no es un campo directo: edad, año suelto, monto en %, cuota inicial. */
    const valorDe = k => { const d = datos.find(x => x.k === k && x.valor !== null && x.valor !== undefined); return d ? interpretarValor(k, d.valor).v : Number(pf0[k]) || null; };
    datos = datos.flatMap(d => {
      if (d.k === 'edad'){ const n = Number(d.valor), a = new Date().getFullYear() - n;
        avisos.push('Para la edad necesito la fecha de nacimiento (por ejemplo «nació el 15/03/' + (a - 1) + '»): con ' + n + ' años nació en ' + (a - 1) + ' o ' + a + '. La edad cambia con el tiempo; la fecha no.'); return []; }
      if (d.soloAnio){ avisos.push('Para «' + Arko.etiquetaCampo(d.k).toLowerCase() + '» necesito día, mes y año, por ejemplo «15/03/' + d.soloAnio + '».'); return []; }
      if (d.pctDelValor){
        const valor = valorDe('valorInmueble');
        if (!valor){ avisos.push('Para pedir el ' + Util.pct(d.pctDelValor, 0) + ' necesito el valor del inmueble.'); return []; }
        avisos.push('El ' + Util.pct(d.pctDelValor, 0) + ' de ' + money(valor) + ' es ' + money(valor * d.pctDelValor / 100) + '.');
        return [{ k:'montoSolicitado', valor:Util.redondear(valor * d.pctDelValor / 100) }];
      }
      if (d.k === 'cuotaInicial'){
        const ci = interpretarValor('cuotaInicial', d.valor);
        if (ci.error){ avisos.push(ci.error); return []; }
        avisos.push(...ci.notas);
        const valor = valorDe('valorInmueble');
        if (!valor){ avisos.push('Con la cuota inicial de ' + money(ci.v) + ' necesito el valor del inmueble para calcular el monto.'); return []; }
        if (ci.v >= valor){ avisos.push('La cuota inicial (' + money(ci.v) + ') no puede ser igual o mayor que el valor del inmueble (' + money(valor) + ').'); return []; }
        avisos.push('Con una cuota inicial de ' + money(ci.v) + ', el monto a financiar es ' + money(valor - ci.v) + '.');
        return [{ k:'montoSolicitado', valor:valor - ci.v }];
      }
      return [d];
    });
    datos.forEach(d => {
      if (d.k === 'nombre') return;
      if (Arko.BASICOS.indexOf(d.k) >= 0){
        if (String(c[d.k] || '') === String(d.valor)) return;
        basicos[d.k] = String(d.valor);
        filas.push([Arko.etiquetaCampo(d.k), esc(c[d.k] || '—'), esc(d.valor)]);
        return;
      }
      if (d.k === 'producto'){
        if (!Catalogo.productosPara(c.tipo).some(p => p.id === d.valor)){ avisos.push((Catalogo.producto(d.valor) || {}).nombre + ' no aplica a ' + (Catalogo.tipoCliente(c.tipo) || {}).nombre.toLowerCase() + '. Aplican: ' + Catalogo.productosPara(c.tipo).map(p => p.corto).join(', ') + '.'); return; }
      } else if (camposCli.indexOf(d.k) < 0){ avisos.push('«' + Arko.etiquetaCampo(d.k) + '» no se usa para ' + (Catalogo.tipoCliente(c.tipo) || {}).nombre.toLowerCase() + '.'); return; }
      const iv = interpretarValor(d.k, d.valor);
      if (iv.error){ avisos.push(iv.error); return; }
      avisos.push(...iv.notas);
      if (iv.fuera && !(op && op.forzar)) fuera.push(Arko.etiquetaCampo(d.k) + ': ' + mostrarValor(d.k, iv.v));
      if (String((c.perfil || {})[d.k]) === String(iv.v)) return;
      perfil[d.k] = iv.v;
      filas.push([Arko.etiquetaCampo(d.k), mostrarValor(d.k, (c.perfil || {})[d.k]), mostrarValor(d.k, iv.v)]);
    });
    if (!filas.length) return { filas, avisos };
    /* Cifras poco comunes: no se registran sin que el usuario lo confirme. */
    if (fuera.length) return { filas:[], avisos, fuera };
    const previo = Util.copia(c);
    /* La auditoría y la cruz de coherencia comparan con los datos que existían antes. */
    if (perfil.cuotasActuales && Number(perfil.ingresoMensual || pf0.ingresoMensual) && perfil.cuotasActuales > Number(perfil.ingresoMensual || pf0.ingresoMensual)) avisos.push('Ojo: las cuotas actuales quedan por encima del ingreso mensual. Revise las dos cifras.');
    if (Object.keys(basicos).length) await Modelo.guardarCliente(Object.assign({}, c, basicos));
    if (Object.keys(perfil).length) await Modelo.actualizarPerfil(c.id, perfil, null);
    const desc = filas.map(f => f[0] + ': ' + textoPlano(f[2])).join('; ');
    apilarDeshacer('los datos de ' + nombreCorto(c) + ' (' + desc + ')', () => restaurarParcial(c.id, previo, Object.keys(basicos), Object.keys(perfil)));
    await registrar(pedido, 'registró en ' + c.nombre + ': ' + desc, c.id);
    return { filas, avisos };
  }
  function textoPlano(h){ return String(h).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'); }
  function tablaCambios(filas){
    return '<table class="arko-tb"><thead><tr><th>Dato</th><th>Antes</th><th>Ahora</th></tr></thead><tbody>' +
      filas.map(f => '<tr><td>' + esc(f[0]) + '</td><td class="muted">' + f[1] + '</td><td><b>' + f[2] + '</b></td></tr>').join('') + '</tbody></table>';
  }
  function apilarDeshacer(descripcion, revertir){ deshacer.push({ descripcion, revertir }); if (deshacer.length > 25) deshacer.shift(); }
  /** Deshacer devuelve solo los campos que ARKO cambió: lo que se editó después, en la ficha o en otra parte, se respeta. */
  async function restaurarParcial(id, previo, basicos, perfil){
    const actual = Modelo.cliente(id); if (!actual) throw new Error('El cliente ya no existe.');
    const r = Util.copia(actual);
    (basicos || []).forEach(k => { if (previo[k] === undefined) delete r[k]; else r[k] = previo[k]; });
    r.perfil = r.perfil || {};
    (perfil || []).forEach(k => { const v = (previo.perfil || {})[k]; if (v === undefined) delete r.perfil[k]; else r.perfil[k] = v; });
    await Modelo.guardarCliente(r);
  }

  /** Lo que conviene registrar después, según lo que le falta al cliente para el análisis. */
  function siguientePaso(c){
    c = Modelo.cliente(c.id) || c;
    const pf = c.perfil || {}, nat = Catalogo.esNatural(c.tipo);
    if (!pf.producto) return { txt:'¿Qué crédito solicita? Para ' + (Catalogo.tipoCliente(c.tipo) || {}).corto.toLowerCase() + ' aplican: ' + Catalogo.productosPara(c.tipo).map(p => p.corto).join(', ') + '.',
      botones:Catalogo.productosPara(c.tipo).slice(0, 4).map(p => b(p.corto, 'quiere ' + p.corto.toLowerCase())), campo:'producto' };
    const prod = Catalogo.producto(pf.producto);
    const faltan = [];
    if (nat && !pf.ingresoMensual) faltan.push(['ingresoMensual', 'el ingreso mensual', 'Su ingreso es de 6 millones']);
    if (!nat && prod.clase !== 'constructor' && !pf.ingresosOperacionales) faltan.push(['ingresosOperacionales', 'los ingresos operacionales del último año', 'Ingresos operacionales de 2.000 millones']);
    if (prod.clase === 'constructor' && !pf.costoTotalProyecto) faltan.push(['costoTotalProyecto', 'el costo total del proyecto', 'Costo del proyecto 8.000 millones']);
    if (prod.inmueble && !pf.valorInmueble) faltan.push(['valorInmueble', 'el valor del inmueble', 'El inmueble vale 300 millones']);
    if (!pf.montoSolicitado) faltan.push(['montoSolicitado', 'el monto solicitado', 'Pide 200 millones']);
    if (!pf.plazoAnios) faltan.push(['plazoAnios', 'el plazo', 'A 20 años']);
    if (!faltan.length) return null;
    return { txt:'Para analizarlo me falta ' + faltan.map(x => x[1]).join(', ').replace(/, ([^,]*)$/, ' y $1') + '.', botones:faltan.slice(0, 3).map(x => b(x[2], x[2])), campo:faltan[0][0] };
  }
  /** Si el usuario responde solo con una cifra o una fecha, va al campo que ARKO pidió. */
  function esperarDato(c, campo){
    if (!campo) return;
    pedir({ responder:async (t, r) => {
      if (r.intencion !== 'registrar_dato' && r.intencion !== 'desconocida' && r.intencion !== 'capacidad') return false;
      let datos = r.datos.slice();
      if (!datos.length){
        const E = r.entidades;
        const def = Catalogo.campo(campo) || {};
        const v = def.tipo === 'fecha' ? (E.fechas[0] || {}).v : campo === 'producto' ? (E.productos[0] || {}).clave : campo === 'plazoAnios' ? ((E.plazos[0] || E.numeros[0] || {}).v) : ((E.dinero[0] || E.numeros[0] || {}).v);
        if (v === undefined) return false;
        datos = [{ k:campo, valor:v }];
      }
      pendiente = null;
      return await INTENCION.registrar_dato(Object.assign(r, { datos, entidades:Object.assign({}, r.entidades, { clientes:[{ id:c.id, nombre:c.nombre }] }) }), t);
    } });
  }

  /* ════════════════════ Lo que ARKO sabe hacer ════════════════════ */
  const INTENCION = {};

  INTENCION.saludo = () => { saludar(); return null; };
  INTENCION.gracias = () => ({ html:'<p>Con gusto, ' + esc(primerNombre()) + '. Aquí estoy para lo que necesite.</p>' });
  INTENCION.despedida = () => ({ html:'<p>Hasta pronto. Todo lo que hicimos quedó guardado y registrado en la auditoría.</p>' });
  INTENCION.quien = () => ({ html:'<p>Soy <b>ARKO</b>, el asistente de ARKEN BANK. Entiendo lo que me escribe en español y lo hago en el programa: creo clientes, registro sus datos, reviso documentos, comparo bancos, simulo cuotas y emito conceptos. ' +
    'Trabajo sin internet y sin inteligencia artificial externa: todo pasa aquí, en su equipo, y cada acción queda en la auditoría con su usuario.</p>' });
  INTENCION.capacidades = () => ({ html:'<p>Esto es lo que puedo hacer. Pídamelo con sus palabras:</p>' + lista([
      '<b>Clientes:</b> «crea un cliente asalariado llamado Ana Ruiz, cédula 52123456, quiere hipotecario», «abre a Laura», «busca a Ríos».',
      '<b>Registrar datos:</b> «gana 8 millones y medio, el inmueble vale 350 y pide 250 a 20 años», «su puntaje es 780», «tiene 45 años», «la cuota inicial es de 80 millones», «el codeudor gana 4 millones», «no tiene reportes», «teléfono 3001234567».',
      '<b>Estados y notas:</b> «marca como radicado en Bancolombia», «anota que traerá el extracto el lunes», «elimina la nota».',
      '<b>Análisis:</b> «¿cuál es la mejor opción?», «¿es viable en Davivienda?», «¿cuánto le prestan?», «emite el concepto».',
      '<b>Documentos:</b> «¿qué le falta?», «¿qué documentos pide un leasing para independiente?».',
      '<b>Cálculos:</b> «simula 200 millones a 20 años al 12 %», «¿qué banco tiene la mejor tasa en hipotecario?», «sube la tasa de Davivienda hipotecario a 13 %», «¿cuál es el salario mínimo?».',
      '<b>Cartera:</b> «¿qué tengo pendiente hoy?», «clientes viables en el FNA», «¿cuántos están aprobados?».',
      '<b>Programa:</b> «ir a documentos», «haz un respaldo», «imprime el concepto», «exporta los clientes a Excel», «deshacer», «¿qué hice hoy?», «¿qué es DSCR?», «¿cómo emito un concepto?».'
    ]) + '<p class="small muted">Atajo: Ctrl + K abre y cierra este panel. Con ↑ recupera lo último que escribió.</p>',
    botones:[b('¿Qué tengo pendiente hoy?', '¿qué tengo pendiente hoy?'), b('Crear un cliente', 'crear un cliente nuevo')] });
  INTENCION.confirmar = () => ({ html:'<p>No tengo nada pendiente por confirmar. ¿Qué necesita?</p>' });
  INTENCION.negar = () => ({ html:'<p>Entendido.</p>' });
  INTENCION.voz = (r) => {
    const apagar = /silencio|callate|sin voz|desactiva|apaga/.test(r.plano);
    if (apagar ? Voz.activa() : !Voz.activa()) Voz.alternar();
    pintarVoz();
    if (!Voz.disponible()) return { html:'<p>Este navegador no tiene voces instaladas para leer en voz alta. Le sigo respondiendo por escrito.</p>' };
    return { html:'<p>' + (Voz.activa() ? 'Listo: leo mis respuestas en voz alta, con la voz del equipo (sin internet).' : 'Listo: dejo de leer en voz alta.') + '</p>' };
  };
  INTENCION.salir = () => confirmar('<p>Cierro su sesión.</p>', async () => { setTimeout(() => App.salir(), 400); return { html:'<p>Sesión cerrada. Hasta pronto.</p>' }; });

  /* ── Navegar ── */
  INTENCION.ir_modulo = (r) => {
    let m = r.entidades.modulos[0] && r.entidades.modulos[0].clave;
    if (!m) for (const k of Object.keys(Arko.MODULO_POR_CONCEPTO)) if (r.canon.indexOf(k) >= 0){ m = Arko.MODULO_POR_CONCEPTO[k]; break; }
    if (!m && /atras|anterior|volver|regresa/.test(r.plano)) m = memoria.moduloAnterior || '00';
    if (!m) return INTENCION.buscar_cliente(r);
    if (r.entidades.clientes.length){ const c = Modelo.cliente(r.entidades.clientes[0].id); if (c) usarCliente(c); }
    const def = MODULOS.find(x => x.id === m);
    if (def && def.cliente && !Modelo.activo()) return { html:'<p>' + esc(moduloNombre(m)) + ' trabaja sobre un cliente. ¿Cuál abro?</p>', botones:Modelo.clientes().slice(0, 5).map(c => b(nombreCorto(c), 'abre ' + c.nombre + ' en ' + def.corto.toLowerCase())) };
    if ((m === 'admin') && !(Permisos.puede('administrar') || Permisos.puede('respaldar'))) Permisos.exigir('administrar');
    ir(m);
    return { html:'<p>Listo, abrí <b>' + esc(moduloNombre(m)) + '</b>' + (Modelo.activo() && def && def.cliente ? ' de ' + esc(Modelo.activo().nombre) : '') + '.</p>' };
  };

  /* ── Clientes ── */
  INTENCION.crear_cliente = async (r, texto) => {
    puedeOExplica('crearCliente');
    const borrador = { nombre:Arko.nombreLibre(texto), tipo:(r.entidades.tipos[0] || {}).clave || '', datos:r.datos.filter(d => d.k !== 'nombre') };
    return await completarCreacion(borrador, texto);
  };
  async function completarCreacion(bz, texto){
    if (!bz.nombre){
      pedir({ responder:async (t, r2) => {
        const n = Arko.nombreLibre('nombre ' + t) || t.trim();
        if (!n || n.length < 2) return false;
        bz.nombre = n; if (!bz.tipo && r2.entidades.tipos[0]) bz.tipo = r2.entidades.tipos[0].clave;
        bz.datos = bz.datos.concat(r2.datos.filter(d => d.k !== 'nombre' && !bz.datos.some(x => x.k === d.k)));
        pendiente = null; return await completarCreacion(bz, texto);
      } });
      return { html:'<p>Con gusto creo el cliente. ¿Cómo se llama (nombre completo o razón social)?</p>' };
    }
    if (!bz.tipo){
      const ops = Catalogo.TIPOS_CLIENTE;
      pedir({ opciones:ops.map(t => t.corto), responder:async (t, r2) => {
        let tipo = r2.entidades.tipos[0] && r2.entidades.tipos[0].clave;
        const n = Number((t.match(/^\s*(\d)\s*$/) || [])[1]); if (!tipo && n && ops[n - 1]) tipo = ops[n - 1].id;
        if (!tipo){ const x = ops.find(o => Arko.parecido(Arko.plano(t), Arko.plano(o.corto)) >= 0.85); if (x) tipo = x.id; }
        if (!tipo) return false;
        bz.tipo = tipo; pendiente = null; return await completarCreacion(bz, texto);
      } });
      return { html:'<p>¿Qué tipo de cliente es <b>' + esc(bz.nombre) + '</b>?</p>' + lista(ops.map((t, i) => (i + 1) + '. ' + esc(t.nombre))), botones:ops.map(t => b(t.corto, t.corto)) };
    }
    const iguales = (S.clientes || []).filter(c => Util.normaliza(c.nombre) === Util.normaliza(bz.nombre));
    if (iguales.length && !bz.duplicadoOk){
      return confirmar('<p>Ya existe un cliente llamado <b>' + esc(iguales[0].nombre) + '</b>. ¿Creo otro con el mismo nombre?</p>', async () => { bz.duplicadoOk = true; return await completarCreacion(bz, texto); },
        { no:() => { usarCliente(iguales[0]); ir('02'); return { html:'<p>No creé otro: abrí la ficha de ' + esc(iguales[0].nombre) + '.</p>' }; } });
    }
    const basicos = { nombre:bz.nombre, tipo:bz.tipo };
    bz.datos.filter(d => Arko.BASICOS.indexOf(d.k) >= 0).forEach(d => { basicos[d.k] = String(d.valor); });
    const c = await Modelo.guardarCliente(basicos);
    Sesion.analisis = null; Sesion.simulador = null; Modelo.abrir(c.id); memoria.cliente = c.id;
    apilarDeshacer('la creación de ' + c.nombre, async () => { await Modelo.borrarCliente(c.id); });
    await registrar(texto, 'creó el cliente ' + c.nombre + ' (' + Catalogo.tipoCliente(c.tipo).nombre + ')', c.id);
    const resto = bz.datos.filter(d => Arko.BASICOS.indexOf(d.k) < 0);
    let extra = { filas:[], avisos:[] };
    if (resto.length) extra = await aplicarDatos(Modelo.cliente(c.id), resto, texto);
    ir('02');
    const sig = siguientePaso(c);
    esperarDato(c, sig && sig.campo);
    return { html:'<p>✓ Creé a <b>' + esc(c.nombre) + '</b> como ' + esc(Catalogo.tipoCliente(c.tipo).nombre.toLowerCase()) + ' y abrí su ficha.</p>' +
      (extra.filas.length ? tablaCambios(extra.filas) : '') + avisosHtml(extra.avisos) + (sig ? '<p>' + esc(sig.txt) + '</p>' : ''),
      botones:(sig ? sig.botones : []).concat([bf('Deshacer', () => enviar('deshacer'))]) };
  }
  function avisosHtml(a){ return a && a.length ? '<div class="arko-av-l">' + a.map(x => '<div>ⓘ ' + esc(x) + '</div>').join('') + '</div>' : ''; }

  INTENCION.abrir_cliente = (r) => {
    const x = clienteDe(r, INTENCION.abrir_cliente);
    if (x.pregunta) return x.pregunta;
    if (!r.entidades.clientes.length) return INTENCION.buscar_cliente(r);
    const c = x.c;
    const enCliente = MODULOS.find(m => m.id === Sesion.modulo && m.cliente);
    if (!enCliente) ir('02');
    return { html:'<p>Abrí a <b>' + esc(c.nombre) + '</b>.</p>' + resumenCorto(c), botones:[b('Mejor opción', '¿cuál es la mejor opción?'), b('¿Qué le falta?', '¿qué le falta?'), b('Documentos', 'ir a documentos')] };
  };
  INTENCION.buscar_cliente = (r) => {
    if (r.entidades.clientes.length) return INTENCION.abrir_cliente(r);
    const q = (r.resto || '').replace(/\b(cliente|clientes|busca|buscar|buscame|encuentra|a|al|la|el)\b/g, ' ').trim();
    if (!q) return { html:'<p>¿A quién busco? Dígame el nombre, el documento, la ciudad o el proyecto.</p>' };
    const L = Filtros.aplicar(Filtros.evaluar(Modelo.clientes()), Object.assign({}, Filtros.VACIO, { texto:q }));
    if (!L.length){
      const P = Arko.parecidos(q, contexto().clientes).slice(0, 4);
      if (P.length) return { html:'<p>No encontré «' + esc(q) + '». ¿Quiso decir…?</p>', botones:P.map(c => b(c.nombre, 'abre a ' + c.nombre)) };
    }
    if (L.length === 1){ usarCliente(L[0].c); ir('02'); return { html:'<p>Encontré a <b>' + esc(L[0].c.nombre) + '</b> y abrí su ficha.</p>' }; }
    Sesion.filtros = Object.assign({}, Filtros.VACIO, { texto:q }); ir('01');
    if (!L.length) return { html:'<p>No encontré clientes con «' + esc(q) + '».</p>', botones:[b('Crear cliente ' + q, 'crea un cliente llamado ' + q)] };
    return { html:'<p>Encontré ' + L.length + ' clientes con «' + esc(q) + '» y los dejé filtrados en la lista.</p>', botones:L.slice(0, 6).map(x => b(nombreCorto(x.c), 'abre a ' + x.c.nombre)) };
  };
  function filtrosDe(r){
    const E = r.entidades, f = Object.assign({}, Filtros.VACIO);
    const desc = [];
    if (E.tipos[0]){ f.tipo = E.tipos[0].clave; desc.push((Catalogo.tipoCliente(f.tipo) || {}).corto.toLowerCase()); }
    if (E.estados[0]){ f.estado = E.estados[0].clave; desc.push(Modelo.estado(f.estado).n.toLowerCase()); }
    if (E.productos[0]){ f.producto = E.productos[0].clave; desc.push('que piden ' + Catalogo.producto(f.producto).corto.toLowerCase()); }
    if (E.bancos[0]){ f.banco = E.bancos[0].clave; desc.push('viables en ' + (Modelo.banco(f.banco) || {}).nombre); }
    if (r.canon.indexOf('FALTA') >= 0){ f.docs = /vencid|vence/.test(r.plano) ? 'vencidos' : 'incompletos'; desc.push(f.docs === 'vencidos' ? 'con documentos vencidos' : 'con documentos por cargar'); }
    else if (/alerta/.test(r.plano)){ f.docs = 'alertas'; desc.push('con alertas de coherencia'); }
    const dinero = E.dinero[0];
    if (dinero){
      const mas = /\b(mas|mayor|sobre|encima|superior|minimo|desde)\b/.test(r.plano), menos = /\b(menos|menor|debajo|inferior|maximo|hasta)\b/.test(r.plano);
      const esIngreso = E.campos.some(x => x.clave === 'ingresoMensual') || /ganan|ingreso/.test(r.plano);
      const k = esIngreso ? 'ingreso' : 'monto';
      if (menos) f[k + 'Max'] = dinero.v; else f[k + 'Min'] = dinero.v;
      desc.push((esIngreso ? 'con ingreso ' : 'con monto ') + (menos ? 'hasta ' : 'desde ') + money(dinero.v));
      void mas;
    }
    const viablesSinBanco = r.canon.indexOf('VIABLE') >= 0 && !f.banco;
    return { f, desc, viablesSinBanco };
  }
  INTENCION.listar_clientes = (r) => {
    const { f, desc, viablesSinBanco } = filtrosDe(r);
    let L = Filtros.aplicar(Filtros.evaluar(Modelo.clientes()), f);
    if (viablesSinBanco){ L = L.filter(x => x.mejor && Filtros.VIABLES.indexOf(x.mejor.dictamen) >= 0); desc.push('viables en algún banco'); }
    Sesion.filtros = f; Sesion.pestanas.cli = 'lista'; ir('01');
    const t = desc.length ? ' ' + desc.join(', ') : '';
    if (!L.length) return { html:'<p>No hay clientes' + esc(t) + '.</p>' + (Filtros.cuantos(f) ? '<p class="small muted">Dejé el filtro puesto en la lista; «quita los filtros» para verlos todos.</p>' : '') };
    return { html:'<p>' + L.length + ' cliente(s)' + esc(t) + (Filtros.cuantos(f) ? '. Los dejé filtrados en la lista' : '') + ':</p>' +
      lista(L.slice(0, 10).map(x => enlaceCliente(x.c) + ' · ' + esc(Modelo.estado(x.c.estado).n) + (x.mejor ? ' · ' + esc(Motor.dictamen(x.mejor.dictamen).n) + ' en ' + esc(x.mejor.banco) : ''))) + (L.length > 10 ? '<p class="small muted">… y ' + (L.length - 10) + ' más en la lista.</p>' : ''),
      botones:Filtros.cuantos(f) ? [bf('Quitar los filtros', () => { Sesion.filtros = {}; App.render(); responderCon({ html:'<p>Quité los filtros.</p>' }); })] : [] };
  };
  INTENCION.contar_clientes = (r) => {
    if (r.canon.indexOf('CONCEPTO') >= 0){ const k = Modelo.conceptos(); const hoy = k.filter(x => x.fecha.slice(0, 10) === Util.hoyISO()).length; return { html:'<p>Hay <b>' + k.length + '</b> concepto(s) emitidos' + (hoy ? ', ' + hoy + ' hoy' : '') + '.</p>' }; }
    const { f, desc, viablesSinBanco } = filtrosDe(r);
    let L = Filtros.aplicar(Filtros.evaluar(Modelo.clientes()), f);
    if (viablesSinBanco){ L = L.filter(x => x.mejor && Filtros.VIABLES.indexOf(x.mejor.dictamen) >= 0); desc.push('viables'); }
    let html = '<p>Hay <b>' + L.length + '</b> cliente(s)' + (desc.length ? ' ' + esc(desc.join(', ')) : '') + '.</p>';
    if (!Filtros.cuantos(f) && !viablesSinBanco && L.length){
      html += lista(ESTADOS_CLIENTE.map(e => [e, L.filter(x => (x.c.estado || 'prospecto') === e.id).length]).filter(x => x[1]).map(x => esc(x[0].n) + ': <b>' + x[1] + '</b>'));
    }
    return { html, botones:L.length && Filtros.cuantos(f) ? [b('Verlos', r.texto.replace(/cu[aá]nt[oa]s/i, 'muestra los'))] : [] };
  };
  INTENCION.eliminar_cliente = async (r, texto) => {
    puedeOExplica('borrarCliente');
    if (!r.entidades.clientes.length && !Modelo.activo()) return { html:'<p>¿Qué cliente elimino? Dígame su nombre.</p>' };
    const x = clienteDe(r, (r2) => INTENCION.eliminar_cliente(r2, texto)); if (x.pregunta) return x.pregunta;
    const c = x.c;
    const ok = await UI.confirmar({ titulo:'Eliminar cliente', mensaje:'ARKO va a borrar a ' + c.nombre + ' y sus ' + Modelo.documentos(c.id).length + ' documento(s). No se puede deshacer. Sus conceptos emitidos se conservan en Administración › Conceptos emitidos.', palabra:'ELIMINAR', textoAceptar:'Eliminar', claseAceptar:'danger' });
    if (!ok) return { html:'<p>No eliminé a ' + esc(c.nombre) + '.</p>' };
    await Modelo.borrarCliente(c.id);
    await registrar(texto, 'eliminó el cliente ' + c.nombre);
    memoria.cliente = null; ir('01');
    return { html:'<p>Eliminé a ' + esc(c.nombre) + ' con sus documentos y conceptos.</p>' };
  };

  /* ── Registrar datos ── */
  INTENCION.registrar_dato = async (r, texto) => {
    puedeOExplica('editarCliente');
    const x = clienteDe(r, (r2) => INTENCION.registrar_dato(r2, texto)); if (x.pregunta) return x.pregunta;
    const c = x.c;
    if (!c) return { html:'<p>¿A qué cliente le registro eso? Abra uno o dígame su nombre.</p>' };
    let datos = r.datos.filter(d => d.k !== 'nombre' || r.entidades.campos.some(m => m.clave === 'nombre'));
    // Nombre: «cámbiale el nombre a …».
    datos = datos.map(d => d.k === 'nombre' ? Object.assign({}, d, { valor:Arko.nombreLibre(texto) || d.valor }) : d);
    if (datos.some(d => d.k === 'nombre')){
      const n = datos.find(d => d.k === 'nombre').valor;
      datos = datos.filter(d => d.k !== 'nombre');
      if (n && n !== c.nombre){ const previo = Util.copia(c); await Modelo.guardarCliente(Object.assign({}, c, { nombre:n })); apilarDeshacer('el cambio de nombre', () => restaurarParcial(c.id, previo, ['nombre'], [])); await registrar(texto, 'cambió el nombre de ' + c.nombre + ' a ' + n, c.id); }
    }
    if (!datos.length){
      const campo = r.entidades.campos[0];
      if (campo){ esperarDato(c, campo.clave); return { html:'<p>¿Cuál es ' + esc(Arko.etiquetaCampo(campo.clave).toLowerCase()) + ' de ' + esc(nombreCorto(c)) + '?</p>' }; }
      return INTENCION.desconocida(r);
    }
    let res = await aplicarDatos(Modelo.cliente(c.id), datos, texto);
    if (res.fuera) return confirmar(avisosHtml(res.avisos) + '<p>Estas cifras son poco comunes para ' + esc(nombreCorto(c)) + ':</p>' + lista(res.fuera.map(esc)),
      async () => { res = await aplicarDatos(Modelo.cliente(c.id), datos, texto, { forzar:true }); App.render(); return res.filas.length ? { html:'<p>✓ Registré en <b>' + esc(c.nombre) + '</b>:</p>' + tablaCambios(res.filas), botones:[bf('Deshacer', () => enviar('deshacer'))] } : { html:'<p>No había nada que cambiar.</p>' }; },
      { no:() => ({ html:'<p>No registré nada. Dígame la cifra completa, por ejemplo «800 mil» o «8 millones».</p>' }) });
    if (!res.filas.length) return { html:(res.avisos.length ? avisosHtml(res.avisos) : '<p>Eso ya estaba registrado así en ' + esc(nombreCorto(c)) + '.</p>') };
    App.render();
    const c2 = Modelo.cliente(c.id);
    const sig = siguientePaso(c2);
    esperarDato(c2, sig && sig.campo);
    const mejor = !sig ? Modelo.mejor(c2) : null;
    return { html:'<p>✓ Registré en <b>' + esc(c2.nombre) + '</b>:</p>' + tablaCambios(res.filas) + avisosHtml(res.avisos) +
      (sig ? '<p>' + esc(sig.txt) + '</p>' : mejor ? '<p>Con esto, la mejor opción es <b>' + esc(mejor.banco) + '</b> (' + esc(mejor.productoNombre) + '): ' + tagDictamen(mejor.dictamen, true) + '.</p><p class="small">' + esc(Concepto.resumen(mejor)) + '</p>' : ''),
      botones:(sig ? sig.botones : [b('Ver opciones', '¿cuál es la mejor opción?')]).concat([bf('Deshacer', () => enviar('deshacer'))]) };
  };
  INTENCION.cambiar_estado = async (r, texto) => {
    puedeOExplica('editarCliente');
    const x = clienteDe(r, (r2) => INTENCION.cambiar_estado(r2, texto)); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return { html:'<p>¿De qué cliente cambio el estado?</p>' };
    const e = r.entidades.estados[0];
    if (!e) return { html:'<p>¿A qué estado lo paso?</p>', botones:ESTADOS_CLIENTE.map(s => b(s.n, 'marca como ' + s.n.toLowerCase())) };
    if ((c.estado || 'prospecto') === e.clave) return { html:'<p>' + esc(nombreCorto(c)) + ' ya está en «' + esc(Modelo.estado(e.clave).n) + '».</p>' };
    const previo = Util.copia(c);
    const banco = r.entidades.bancos[0] && Modelo.banco(r.entidades.bancos[0].clave);
    const nota = banco ? sello() + Modelo.estado(e.clave).n + ' en ' + banco.nombre + '.' : '';
    await Modelo.guardarCliente(Object.assign({}, c, { estado:e.clave }, nota ? { notas:(c.notas ? c.notas + '\n' : '') + nota } : {}));
    apilarDeshacer('el cambio de estado de ' + nombreCorto(c), () => restaurarParcial(c.id, previo, ['estado'].concat(nota ? ['notas'] : []), []));
    await registrar(texto, 'cambió el estado de ' + c.nombre + ' de «' + Modelo.estado(c.estado).n + '» a «' + Modelo.estado(e.clave).n + '»' + (banco ? ' (' + banco.nombre + ')' : ''), c.id);
    App.render();
    const extra = e.clave === 'radicado' && !banco ? '<p class="small muted">Si me dice en qué banco («radicado en Davivienda»), lo anoto.</p>' : '';
    return { html:'<p>✓ <b>' + esc(c.nombre) + '</b> pasó de «' + esc(Modelo.estado(c.estado).n) + '» a ' + tagEstado(e.clave) + (banco ? ' en ' + esc(banco.nombre) : '') + '.</p>' + extra, botones:[bf('Deshacer', () => enviar('deshacer'))] };
  };
  function sello(){ return '[' + Util.fmtSello(new Date().toISOString()) + ' · ' + (Sesion.usuario ? Sesion.usuario.usuario : '') + '] '; }
  INTENCION.agregar_nota = async (r, texto) => {
    puedeOExplica('editarCliente');
    const x = clienteDe(r, (r2) => INTENCION.agregar_nota(r2, texto)); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return { html:'<p>¿A qué cliente le anoto eso?</p>' };
    let nota = r.notaTexto;
    if (r.entidades.clientes.length && nota){ const n = Arko.plano(nota); const nm = Arko.plano(r.entidades.clientes[0].nombre).split(' ')[0]; if (n.indexOf(nm) === 0) nota = nota.split(/\s+/).slice(1).join(' '); }
    if (!nota){
      pedir({ responder:async (t) => { pendiente = null; return await INTENCION.agregar_nota(Object.assign({}, r, { notaTexto:t }), texto + ': ' + t); } });
      return { html:'<p>¿Qué le anoto a ' + esc(nombreCorto(c)) + '?</p>' };
    }
    const previo = Util.copia(c);
    const linea = sello() + nota.charAt(0).toUpperCase() + nota.slice(1);
    await Modelo.guardarCliente(Object.assign({}, c, { notas:(c.notas ? c.notas + '\n' : '') + linea }));
    apilarDeshacer('la nota de ' + nombreCorto(c), async () => {
      // Quita solo esa línea: si después se escribieron otras notas, se quedan.
      const a = Modelo.cliente(c.id); if (!a) return;
      const L = String(a.notas || '').split('\n'), i = L.lastIndexOf(linea);
      if (i >= 0) L.splice(i, 1);
      await Modelo.guardarCliente(Object.assign({}, a, { notas:L.join('\n') }));
    });
    await registrar(texto, 'anotó en ' + c.nombre + ': ' + nota, c.id);
    App.render();
    return { html:'<p>✓ Anoté en las notas de <b>' + esc(c.nombre) + '</b>:</p><blockquote class="arko-q">' + esc(linea) + '</blockquote>', botones:[bf('Deshacer', () => enviar('deshacer'))] };
  };

  /* ── Análisis ── */
  function resumenCorto(c){
    const pf = c.perfil || {}, ctx = Modelo.contexto(c), r = Modelo.mejor(c);
    const it = [
      esc((Catalogo.tipoCliente(c.tipo) || {}).nombre || '') + ' · ' + tagEstado(c.estado),
      'Crédito: ' + (pf.producto ? esc(Catalogo.producto(pf.producto).nombre) : '<i>sin elegir</i>') + (pf.montoSolicitado ? ' por ' + money(pf.montoSolicitado) : '') + (pf.plazoAnios ? ' a ' + pf.plazoAnios + ' años' : ''),
      'Documentos: ' + ctx.docs.cargados + ' de ' + ctx.docs.requeridos + ' obligatorios' + (ctx.docs.vencidos.length ? ' · <b class="bad-txt">' + ctx.docs.vencidos.length + ' vencido(s)</b>' : '') + (ctx.alertas.length ? ' · ' + ctx.alertas.length + ' alerta(s)' : '')
    ];
    if (r) it.push('Mejor opción: <b>' + esc(r.banco) + '</b> · ' + tagDictamen(r.dictamen, true) + ((r.cifras || {}).cuotaAprobable ? ' · cuota ' + money(r.cifras.cuotaAprobable) : ''));
    return lista(it);
  }
  INTENCION.resumen = (r) => {
    if (!r.entidades.clientes.length && (!Modelo.activo() || /pendiente|hoy|cartera|general|que hago/.test(r.plano))){
      const L = Modelo.clientes();
      if (!L.length) return { html:'<p>Aún no hay clientes.</p>', botones:[b('Crear un cliente', 'crear un cliente nuevo'), b('Cargar la demostración', 'cargar la demostración')] };
      return { html:'<p>Su cartera: <b>' + L.length + '</b> cliente(s).</p>' + agendaHtml(), botones:[b('Clientes con documentos vencidos', 'clientes con documentos vencidos'), b('¿Cuántos por estado?', '¿cuántos clientes tengo?')] };
    }
    const x = clienteDe(r, INTENCION.resumen); if (x.pregunta) return x.pregunta;
    const c = x.c;
    const notas = String(c.notas || '').split('\n').filter(Boolean);
    const sig = siguientePaso(c);
    return { html:'<p><b>' + esc(c.nombre) + '</b></p>' + resumenCorto(c) + (notas.length ? '<p class="small">Última nota: ' + esc(notas[notas.length - 1]) + '</p>' : '') + (sig ? '<p>' + esc(sig.txt) + '</p>' : ''),
      botones:[b('Mejor opción', '¿cuál es la mejor opción?'), b('¿Qué le falta?', '¿qué documentos le faltan?')].concat(sig ? sig.botones.slice(0, 1) : []) };
  };
  function filaOpcion(o){
    const cf = o.cifras || {};
    return '<b>' + esc(o.banco) + '</b> · ' + esc((Catalogo.producto(o.producto) || {}).corto || '') + ' · ' + tagDictamen(o.dictamen, true) +
      (cf.montoAprobable ? ' · hasta ' + money(cf.montoAprobable) : '') + (cf.cuotaAprobable ? ' · cuota ' + money(cf.cuotaAprobable) : '') + (cf.tasaEA ? ' · ' + Util.pct(cf.tasaEA, 2) + ' E.A.' : '');
  }
  INTENCION.mejor_opcion = (r) => {
    const x = clienteDe(r, INTENCION.mejor_opcion); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return { html:'<p>¿Para qué cliente? Abra uno o dígame su nombre.</p>' };
    const prod = (r.entidades.productos[0] || {}).clave || null;
    const ops = Modelo.opciones(c, prod).filter(o => o.dictamen !== 'no_ofrece');
    if (!ops.length) return { html:'<p>Ningún banco activo ofrece ' + (prod ? esc(Catalogo.producto(prod).nombre.toLowerCase()) : 'los créditos de este cliente') + '.</p>' };
    const top = ops[0];
    if (top.dictamen === 'incompleto'){
      const sig = siguientePaso(c); esperarDato(c, sig && sig.campo);
      return { html:'<p>Todavía no puedo comparar los bancos para ' + esc(nombreCorto(c)) + ': falta ' + esc((top.faltan || []).join(', ').toLowerCase()) + '.</p>' + (sig ? '<p>' + esc(sig.txt) + '</p>' : ''), botones:sig ? sig.botones : [] };
    }
    memoria.banco = top.bancoId;
    const viables = ops.filter(o => Filtros.VIABLES.indexOf(o.dictamen) >= 0);
    return { html:'<p>Para <b>' + esc(c.nombre) + '</b>, la mejor opción es <b>' + esc(top.banco) + '</b>: ' + tagDictamen(top.dictamen) + '.</p><p class="small">' + esc(Concepto.resumen(top)) + '</p>' +
      (ops.length > 1 ? '<p>Le siguen:</p>' + lista(ops.slice(1, 4).map(filaOpcion)) : '') + '<p class="small muted">' + viables.length + ' de ' + ops.length + ' opciones son viables.' + (top.referencia ? ' Las condiciones de ' + esc(top.banco) + ' son de referencia: confírmelas con el banco.' : '') + '</p>',
      botones:[bf('Ver el análisis', () => { Sesion.analisis = { bancoId:top.bancoId, producto:top.producto }; ir('05'); responderCon({ html:'<p>Abrí el análisis de ' + esc(top.banco) + '.</p>' }); }),
        Permisos.puede('emitirConcepto') ? b('Emitir el concepto', 'emite el concepto de ' + top.banco, 'primary') : null, bf('Comparar en Bancos', () => { ir('04'); responderCon({ html:'<p>Abrí 04 · Bancos y opciones.</p>' }); })].filter(Boolean) };
  };
  INTENCION.viable_banco = (r) => {
    const bancoId = (r.entidades.bancos[0] || {}).clave || r.bancoPrevio || memoria.banco;
    if (!bancoId) return INTENCION.mejor_opcion(r);
    const x = clienteDe(r, INTENCION.viable_banco); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return { html:'<p>¿Para qué cliente lo reviso?</p>' };
    const banco = Modelo.banco(bancoId); if (!banco) return { html:'<p>No encuentro ese banco.</p>' };
    memoria.banco = bancoId;
    const prod = (r.entidades.productos[0] || {}).clave || (c.perfil || {}).producto || null;
    let res;
    if (prod) res = Modelo.evaluar(c, bancoId, prod);
    else res = Modelo.opciones(c).find(o => o.bancoId === bancoId) || null;
    if (!res) return { html:'<p>' + esc(banco.nombre) + ' no tiene créditos para este cliente.</p>' };
    if (res.dictamen === 'no_ofrece') return { html:'<p>' + esc(res.motivo || banco.nombre + ' no ofrece ese crédito.') + '</p>', botones:[b('¿Cuál es la mejor opción?', '¿cuál es la mejor opción?')] };
    if (res.dictamen === 'incompleto') return { html:'<p>No puedo evaluarlo en ' + esc(banco.nombre) + ': falta ' + esc((res.faltan || []).join(', ').toLowerCase()) + '.</p>' };
    const malos = (res.criterios || []).filter(k => k.estado === 'bad' || k.estado === 'warn').slice(0, 4);
    return { html:'<p>En <b>' + esc(banco.nombre) + '</b> (' + esc(res.productoNombre) + '), ' + esc(nombreCorto(c)) + ' queda ' + tagDictamen(res.dictamen) + '.</p><p class="small">' + esc(Concepto.resumen(res)) + '</p>' +
      (malos.length ? '<p>Lo que pesa:</p>' + lista(malos.map(k => (k.estado === 'bad' ? '✕ ' : '! ') + '<b>' + esc(k.nombre) + '</b>: ' + esc(k.valor) + ' (exige ' + esc(k.limite) + ')')) : ''),
      botones:[bf('Ver el análisis', () => { Sesion.analisis = { bancoId, producto:res.producto }; ir('05'); responderCon({ html:'<p>Abrí el análisis de ' + esc(banco.nombre) + '.</p>' }); }),
        Permisos.puede('emitirConcepto') && Filtros.VIABLES.concat(['no_viable']).indexOf(res.dictamen) >= 0 ? b('Emitir el concepto', 'emite el concepto de ' + banco.nombre, 'primary') : null].filter(Boolean) };
  };
  INTENCION.capacidad = (r) => {
    const P = S.parametros;
    const ingresoDado = r.entidades.dinero[0] ? r.entidades.dinero[0].v : null;
    if (!ingresoDado){
      const x = clienteDe(r, INTENCION.capacidad); if (x.pregunta) return x.pregunta;
      const c = x.c;
      if (!c) return { html:'<p>Dígame el ingreso mensual, por ejemplo «¿cuánto le prestan a alguien que gana 6 millones?».</p>' };
      const top = Modelo.mejor(c);
      if (!top || top.dictamen === 'incompleto'){ const sig = siguientePaso(c); esperarDato(c, sig && sig.campo); return { html:'<p>Para calcular cuánto le prestan a ' + esc(nombreCorto(c)) + ' me falta información.</p>' + (sig ? '<p>' + esc(sig.txt) + '</p>' : ''), botones:sig ? sig.botones : [] }; }
      const cf = top.cifras || {};
      return { html:'<p>A <b>' + esc(c.nombre) + '</b> le prestarían hasta <b>' + money(cf.montoAprobable || 0) + '</b> en ' + esc(top.banco) + ' (' + esc(top.productoNombre) + ')' + (cf.cuotaAprobable ? ', con una cuota de ' + money(cf.cuotaAprobable) : '') + '.</p><p class="small">' + esc(Concepto.resumen(top)) + '</p>' };
    }
    const ingreso = ingresoDado < 10000 ? ingresoDado * 1e6 : ingresoDado;
    const plazo = r.entidades.plazos[0] ? (r.entidades.plazos[0].unidad === 'meses' ? r.entidades.plazos[0].v / 12 : r.entidades.plazos[0].v) : 20;
    const prod = (r.entidades.productos[0] || {}).clave || 'hipotecario';
    const base = Bancos.BASE[prod] || Bancos.BASE.hipotecario;
    const tasa = r.entidades.porcentajes[0] ? r.entidades.porcentajes[0].v : base.tasaEA;
    const tope = Math.min(base.cuotaIngresoMax || 30, ['hipotecario', 'leasing_hab', 'compra_cartera'].indexOf(prod) >= 0 ? P.cuotaIngresoLey546 : 99);
    const cuotaMax = ingreso * tope / 100;
    const im = Motor.tasaMensual(tasa), n = Math.round(plazo * 12), seg = (base.seguroMensualPct || 0) / 100;
    const factor = Motor.cuota(1, im, n) + seg;
    const monto = factor > 0 ? Motor.aCentenaMil ? Motor.aCentenaMil(cuotaMax / factor) : Math.floor(cuotaMax / factor) : 0;
    const finMax = (prod === 'hipotecario' ? P.finNoVISLey546 : base.finNoVIS || 70);
    return { html:'<p>Con un ingreso familiar de <b>' + money(ingreso) + '</b>, en ' + esc(Catalogo.producto(prod).nombre.toLowerCase()) + ' a ' + Util.cant(plazo) + ' años y ' + Util.pct(tasa, 2) + ' E.A.:</p>' +
      lista(['Cuota máxima: <b>' + money(cuotaMax) + '</b> (' + tope + ' % del ingreso' + (tope === P.cuotaIngresoLey546 ? ', Ley 546' : '') + ').', 'Monto que alcanza: <b>' + money(monto) + '</b>, sin otras deudas.',
        'Vivienda de hasta <b>' + money(monto / finMax * 100) + '</b> si financian el ' + finMax + ' % (No VIS).']) + '<p class="small muted">Es un cálculo de referencia: cada banco aplica su tasa, sus seguros y el endeudamiento actual.</p>',
      botones:[bf('Abrir en el simulador', () => { Sesion.simulador = { monto, tasa, anios:plazo, seguro:base.seguroMensualPct || 0, ingreso, valor:'' }; ir('07'); responderCon({ html:'<p>Abrí el simulador con esos valores.</p>' }); })] };
  };
  INTENCION.simular = (r) => {
    const E = r.entidades, c = (E.clientes.length ? Modelo.cliente(E.clientes[0].id) : null) || Modelo.activo();
    const pf = (c && c.perfil) || {};
    const prod = (E.productos[0] || {}).clave || pf.producto || 'hipotecario';
    const base = Bancos.BASE[prod] || Bancos.BASE.hipotecario;
    let monto = E.dinero[0] ? E.dinero[0].v : Number(pf.montoSolicitado) || null;
    if (monto && monto < 10000) monto *= 1e6;
    if (!monto){ pedir({ responder:async (t, r2) => { if (!r2.entidades.dinero.length) return false; pendiente = null; return INTENCION.simular(Object.assign(r2, { entidades:Object.assign({}, r2.entidades, { plazos:r2.entidades.plazos.length ? r2.entidades.plazos : E.plazos, porcentajes:r2.entidades.porcentajes.length ? r2.entidades.porcentajes : E.porcentajes }) })); } });
      return { html:'<p>¿De cuánto es el crédito que simulo? Por ejemplo: «200 millones a 20 años al 12 %».</p>' }; }
    const plazo = E.plazos[0] ? (E.plazos[0].unidad === 'meses' ? E.plazos[0].v / 12 : E.plazos[0].v) : Number(pf.plazoAnios) || 20;
    let tasa = E.porcentajes[0] ? E.porcentajes[0].v : null, origenTasa = '';
    const banco = E.bancos[0] && Modelo.banco(E.bancos[0].clave);
    if (tasa === null && banco){ tasa = Bancos.condiciones(banco, prod).tasaEA; origenTasa = ' (la de ' + banco.nombre + ')'; }
    if (tasa === null){ tasa = base.tasaEA; origenTasa = ' (referencia de ' + Catalogo.producto(prod).corto.toLowerCase() + ')'; }
    const meses = Math.round(plazo * 12), seguro = base.seguroMensualPct || 0;
    const A = Motor.amortizacion(monto, tasa, meses, seguro);
    const c1 = A.filas[0].cuota;
    const ingreso = c && Catalogo.esNatural(c.tipo) ? Filtros.ingresoDe(c) : 0;
    const total = A.filas.reduce((t, f) => t + f.cuota, 0);
    return { html:'<p>Simulación de <b>' + money(monto) + '</b> a ' + Util.cant(plazo) + ' años (' + meses + ' meses) al ' + Util.pct(tasa, 2) + ' E.A.' + esc(origenTasa) + ':</p>' +
      lista(['Primera cuota: <b>' + money(c1) + '</b> (' + money(A.cuotaFinanciera) + ' + seguros)', 'Total de intereses: ' + money(A.totalIntereses), 'Total pagado: ' + money(total)].concat(ingreso ? ['Cuota / ingreso de ' + esc(nombreCorto(c)) + ': <b>' + Util.pct(c1 / ingreso * 100, 1) + '</b> (máximo ' + S.parametros.cuotaIngresoLey546 + ' % en vivienda)'] : [])),
      botones:[bf('Ver la tabla en el simulador', () => { Sesion.simulador = { monto, tasa, anios:plazo, seguro, ingreso:ingreso || '', valor:pf.valorInmueble || '' }; ir('07'); responderCon({ html:'<p>Abrí el simulador con la tabla de amortización.</p>' }); })] };
  };
  INTENCION.tasa_banco = (r) => {
    const c = Modelo.activo();
    const prod = (r.entidades.productos[0] || {}).clave || (c && c.perfil.producto) || 'hipotecario';
    const pn = Catalogo.producto(prod).nombre.toLowerCase();
    if (r.entidades.bancos.length){
      const L = r.entidades.bancos.map(x => Modelo.banco(x.clave)).filter(Boolean);
      memoria.banco = L[0] && L[0].id;
      return { html:lista(L.map(bco => Bancos.ofrece(bco, prod) ? '<b>' + esc(bco.nombre) + '</b>: ' + Util.pct(Bancos.condiciones(bco, prod).tasaEA, 2) + ' E.A. en ' + esc(pn) : esc(bco.nombre) + ' no ofrece ' + esc(pn) + '.')) +
        (L.some(x => x.referencia) ? '<p class="small muted">Valor de referencia, sin confirmar con el banco. Se actualiza en 04 · Bancos › Condiciones.</p>' : '') };
    }
    const L = Modelo.bancos().filter(x => x.activo !== false && Bancos.ofrece(x, prod)).map(x => ({ x, t:Bancos.condiciones(x, prod).tasaEA })).sort((a, z) => a.t - z.t);
    if (!L.length) return { html:'<p>Ningún banco activo ofrece ' + esc(pn) + '.</p>' };
    return { html:'<p>Tasas en ' + esc(pn) + ', de la más baja a la más alta:</p>' + lista(L.slice(0, 6).map((y, i) => (i ? '' : '★ ') + '<b>' + esc(y.x.nombre) + '</b>: ' + Util.pct(y.t, 2) + ' E.A.')) +
      '<p class="small muted">Son las condiciones registradas en el programa' + (L.some(y => y.x.referencia) ? ' (algunas de referencia, sin confirmar)' : '') + '. La viabilidad depende también del perfil del cliente.</p>' };
  };
  /* «La tasa de Bancolombia es 11,9»: actualiza la condición, con confirmación y deshacer. */
  INTENCION.actualizar_tasa = async (r, texto) => {
    puedeOExplica('editarBancos');
    const bco = r.entidades.bancos[0] && Modelo.banco(r.entidades.bancos[0].clave);
    if (!bco) return INTENCION.tasa_banco(r);
    const c = Modelo.activo();
    const prod = (r.entidades.productos[0] || {}).clave || (c && c.perfil.producto) || null;
    const tasa = (r.entidades.porcentajes[0] || r.entidades.numeros.find(n => n.v > 0 && n.v < 40) || {}).v;
    if (!prod) return { html:'<p>¿De qué crédito es la tasa de ' + esc(bco.nombre) + '? Por ejemplo: «la tasa de hipotecario de ' + esc(bco.nombre) + ' es ' + Util.numero(tasa || 12.5, 1) + ' %».</p>',
      botones:Catalogo.PRODUCTOS.filter(p => Bancos.ofrece(bco, p.id)).slice(0, 4).map(p => b(p.corto, 'la tasa de ' + p.corto.toLowerCase() + ' de ' + bco.nombre + ' es ' + Util.numero(tasa, 2) + ' %')) };
    if (!(tasa > 0 && tasa < 40)) return { html:'<p>¿Cuál es la tasa efectiva anual? Por ejemplo «12,4 %».</p>' };
    if (!Bancos.ofrece(bco, prod)) return { html:'<p>' + esc(bco.nombre) + ' no tiene ' + esc(Catalogo.producto(prod).nombre.toLowerCase()) + ' marcado como ofrecido. Actívelo en 04 · Bancos › Condiciones.</p>' };
    const antes = Bancos.condiciones(bco, prod).tasaEA;
    if (Number(antes) === Number(tasa)) return { html:'<p>' + esc(bco.nombre) + ' ya tiene ' + Util.pct(tasa, 2) + ' E.A. en ' + esc(Catalogo.producto(prod).corto.toLowerCase()) + '.</p>' };
    return confirmar('<p>Cambio la tasa de <b>' + esc(bco.nombre) + '</b> en ' + esc(Catalogo.producto(prod).nombre.toLowerCase()) + ' de ' + Util.pct(antes, 2) + ' a <b>' + Util.pct(tasa, 2) + ' E.A.</b> Los conceptos ya emitidos no cambian.</p>', async () => {
      const previo = Util.copia(Modelo.banco(bco.id));
      const nb = Util.copia(previo); nb.productos = nb.productos || {};
      nb.productos[prod] = Object.assign({}, Bancos.condiciones(previo, prod), { tasaEA:tasa });
      await Modelo.guardarBanco(nb);
      apilarDeshacer('la tasa de ' + bco.nombre, async () => {
        const a = Util.copia(Modelo.banco(bco.id)); if (!a) return;
        a.productos[prod] = Object.assign({}, a.productos[prod], { tasaEA:antes });
        await Modelo.guardarBanco(a);
      });
      await registrar(texto, 'cambió la tasa de ' + bco.nombre + ' (' + Catalogo.producto(prod).corto + ') de ' + Util.pct(antes, 2) + ' a ' + Util.pct(tasa, 2));
      App.render();
      return { html:'<p>✓ ' + esc(bco.nombre) + ' queda con ' + Util.pct(tasa, 2) + ' E.A. en ' + esc(Catalogo.producto(prod).corto.toLowerCase()) + '.</p>' +
        (previo.referencia ? '<p class="small muted">Las demás condiciones de este banco siguen siendo de referencia: cuando las confirme todas, márquelas al día en 04 · Bancos.</p>' : ''), botones:[bf('Deshacer', () => enviar('deshacer'))] };
    });
  };
  /* «¿Cuál es el salario mínimo?», «¿cuánto es el tope VIS?» */
  INTENCION.parametros = () => {
    const P = S.parametros, aviso = Bancos.avisoSmmlv(P, Util.hoyISO());
    return { html:'<p>Parámetros registrados en el programa:</p>' + lista([
      'Salario mínimo (SMMLV ' + P.anioSmmlv + '): <b>' + money(P.smmlv) + '</b>',
      'Tope VIS general: ' + P.topeVISsmmlv + ' SMMLV = <b>' + money(P.topeVISsmmlv * P.smmlv) + '</b>',
      'Tope VIS especial (Bogotá, Medellín, Cali, Barranquilla, Cartagena, Bucaramanga, Cúcuta y sus aglomeraciones): ' + (P.topeVISEspecialSmmlv || 150) + ' SMMLV = <b>' + money((P.topeVISEspecialSmmlv || 150) * P.smmlv) + '</b>',
      'Tope VIP: ' + P.topeVIPsmmlv + ' SMMLV = <b>' + money(P.topeVIPsmmlv * P.smmlv) + '</b>',
      'Ley 546: primera cuota hasta el ' + Util.pct(P.cuotaIngresoLey546, 0) + ' del ingreso; financiación hasta ' + Util.pct(P.finVISLey546, 0) + ' (VIS) y ' + Util.pct(P.finNoVISLey546, 0) + ' (No VIS)']) +
      (aviso ? '<p class="bad-txt small">' + esc(aviso.texto) + '</p>' : ''),
      botones:Permisos.puede('editarParametros') ? [bf('Abrir parámetros', () => { Sesion.pestanas.cfg = 'parametros'; ir('config'); responderCon({ html:'<p>Abrí Configuración › Parámetros.</p>' }); })] : [] };
  };
  /* «Borra la última nota»: quita la última línea de las notas del cliente, con confirmación. */
  INTENCION.borrar_nota = async (r, texto) => {
    puedeOExplica('editarCliente');
    const x = clienteDe(r, (r2) => INTENCION.borrar_nota(r2, texto)); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return { html:'<p>¿De qué cliente borro la nota?</p>' };
    const L = String(c.notas || '').split('\n').filter(l => l.trim());
    if (!L.length) return { html:'<p>' + esc(nombreCorto(c)) + ' no tiene notas.</p>' };
    const ultima = L[L.length - 1];
    return confirmar('<p>Borro la última nota de <b>' + esc(c.nombre) + '</b>:</p><blockquote class="arko-q">' + esc(ultima) + '</blockquote><p class="small muted">Para borrar otra, edítela en la ficha del cliente (02 · Ficha › Notas).</p>', async () => {
      const a = Modelo.cliente(c.id), previo = Util.copia(a);
      const M = String(a.notas || '').split('\n'); const i = M.lastIndexOf(ultima); if (i >= 0) M.splice(i, 1);
      await Modelo.guardarCliente(Object.assign({}, a, { notas:M.join('\n').replace(/\n+$/, '') }));
      apilarDeshacer('el borrado de la nota', () => restaurarParcial(c.id, previo, ['notas'], []));
      await registrar(texto, 'borró una nota de ' + c.nombre + ': ' + ultima, c.id);
      App.render();
      return { html:'<p>✓ Borré la nota.</p>', botones:[bf('Deshacer', () => enviar('deshacer'))] };
    });
  };
  /* «Imprime el concepto», «exporta los clientes»: el PDF o el Excel que corresponda. */
  INTENCION.imprimir = async (r, texto) => {
    const p = r.plano;
    if (/cliente|cartera|lista|excel|csv|export/.test(p) && !/concepto/.test(p)){
      puedeOExplica('exportar');
      const E = Filtros.aplicar(Filtros.evaluar(Modelo.clientes()), Filtros.actuales());
      if (/excel|csv|export/.test(p)) Informes.excelClientes(E); else Informes.pdfCartera(E, Filtros.actuales());
      await registrar(texto, (/excel|csv|export/.test(p) ? 'exportó a Excel ' : 'generó el informe PDF de ') + E.length + ' cliente(s)');
      return { html:'<p>✓ Descargué ' + (/excel|csv|export/.test(p) ? 'el Excel' : 'el informe PDF') + ' con ' + E.length + ' cliente(s)' + (Filtros.cuantos(Filtros.actuales()) ? ' (con los filtros que tiene puestos)' : '') + '.</p>' };
    }
    if (/simula|amortiza|tabla/.test(p)){ ir('07'); return { html:'<p>Abrí el simulador: el botón «Tabla en PDF» descarga la amortización.</p>' }; }
    const x = clienteDe(r, (r2) => INTENCION.imprimir(r2, texto)); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return { html:'<p>¿De qué cliente imprimo el concepto?</p>' };
    const k = Modelo.conceptos(c.id)[0];
    if (!k) return { html:'<p>' + esc(nombreCorto(c)) + ' no tiene conceptos emitidos. ¿Lo emito?</p>', botones:[b('Emitir concepto', 'emite el concepto'), bf('Vista previa', () => { ir('05'); responderCon({ html:'<p>Abrí Análisis y concepto: «Vista previa PDF» descarga el borrador.</p>' }); })] };
    Informes.pdfConcepto(k);
    await registrar(texto, 'descargó el PDF del concepto ' + k.numero, c.id);
    return { html:'<p>✓ Descargué el PDF del concepto <b>' + esc(k.numero) + '</b> (' + esc(k.banco) + ', ' + Util.fmtSello(k.fecha) + ').</p>' };
  };
  INTENCION.emitir_concepto = async (r, texto) => {
    puedeOExplica('emitirConcepto');
    const x = clienteDe(r, (r2) => INTENCION.emitir_concepto(r2, texto)); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return { html:'<p>¿De qué cliente emito el concepto?</p>' };
    const bancoId = (r.entidades.bancos[0] || {}).clave || (Sesion.modulo === '05' && Sesion.analisis && Sesion.analisis.bancoId) || null;
    const prod = (r.entidades.productos[0] || {}).clave || (Sesion.modulo === '05' && Sesion.analisis && Sesion.analisis.producto) || c.perfil.producto || null;
    const res = bancoId ? Modelo.evaluar(c, bancoId, prod || (Modelo.opciones(c).find(o => o.bancoId === bancoId) || {}).producto) : Modelo.mejor(c);
    if (!res || res.dictamen === 'no_ofrece') return { html:'<p>' + esc((res && res.motivo) || 'No hay una opción para emitir.') + '</p>' };
    if (res.dictamen === 'incompleto') return { html:'<p>No puedo emitir el concepto: falta ' + esc((res.faltan || []).join(', ').toLowerCase()) + '.</p>' };
    const d = Motor.dictamen(res.dictamen);
    return confirmar('<p>Emito el concepto <b>«' + esc(d.n) + '»</b> de <b>' + esc(res.banco) + '</b> (' + esc(res.productoNombre) + ') para <b>' + esc(c.nombre) + '</b>. Queda guardado con número consecutivo, las cifras y el perfil de hoy, y se descarga su PDF. Un concepto emitido no se deshace.</p>' +
      (res.referencia ? '<p class="small warn-txt">Ojo: las condiciones de ' + esc(res.banco) + ' son de referencia.</p>' : ''), async () => {
        const secc = Concepto.redactar(c, res, S.parametros, S.empresa);
        const k = await Modelo.emitirConcepto(c, res, secc);
        if ((c.estado || 'prospecto') === 'prospecto') await Modelo.guardarCliente(Object.assign({}, Modelo.cliente(c.id), { estado:'en_estudio' }));
        try { Informes.pdfConcepto(k); } catch(e){ RegistroTecnico.anotar('ARKO PDF', e); }
        await registrar(texto, 'emitió el concepto ' + k.numero + ' (' + d.n + ', ' + res.banco + ') de ' + c.nombre, c.id);
        Sesion.analisis = { bancoId:res.bancoId, producto:res.producto }; ir('05');
        return { html:'<p>✓ Emití el concepto <b>' + esc(k.numero) + '</b> y descargué su PDF.</p>', botones:[b('Marcar como radicado', 'marca como radicado en ' + res.banco)] };
      });
  };

  /* ── Documentos ── */
  INTENCION.docs_faltantes = (r) => {
    const x = clienteDe(r, INTENCION.docs_faltantes); if (x.pregunta) return x.pregunta;
    const c = x.c; if (!c) return INTENCION.docs_requeridos(r);
    const ctx = Modelo.contexto(c), D = ctx.docs;
    const partes = [];
    if (!(c.perfil || {}).producto) partes.push('<p class="small warn-txt">Aún no tiene crédito elegido: cuento solo los documentos comunes.</p>');
    if (D.faltantes.length) partes.push('<p>Le faltan <b>' + D.faltantes.length + '</b> documento(s) obligatorio(s):</p>' + lista(D.faltantes.map(esc)));
    if (D.vencidos.length) partes.push('<p>Vencidos:</p>' + lista(D.vencidos.map(v => '<span class="bad-txt">' + esc(v) + '</span>')));
    if (D.sinLeer.length) partes.push('<p>Cargados sin leer: ' + esc(D.sinLeer.join(', ')) + '.</p>');
    if (ctx.alertas.length) partes.push('<p>Alertas de coherencia:</p>' + lista(ctx.alertas.slice(0, 4).map(a => (a.grave ? '✕ ' : '! ') + esc(a.titulo))));
    if (!partes.length || (partes.length === 1 && !(c.perfil || {}).producto)) partes.push('<p>✓ ' + esc(nombreCorto(c)) + ' tiene los ' + D.requeridos + ' documentos obligatorios, vigentes y leídos.</p>');
    return { html:'<p><b>' + esc(c.nombre) + '</b> · ' + D.cargados + ' de ' + D.requeridos + ' obligatorios.</p>' + partes.join(''),
      botones:[bf('Ir a Documentos', () => { ir('03'); responderCon({ html:'<p>Abrí 03 · Documentos. Pulse «Cargar» en la fila de cada documento; el programa lo lee solo.</p>' }); })] };
  };
  INTENCION.docs_requeridos = (r) => {
    const c = Modelo.activo();
    const tipo = (r.entidades.tipos[0] || {}).clave || (c && c.tipo) || 'asalariado';
    const prod = (r.entidades.productos[0] || {}).clave || (c && c.perfil.producto) || null;
    if (prod && !Catalogo.productosPara(tipo).some(p => p.id === prod)) return { html:'<p>' + esc(Catalogo.producto(prod).nombre) + ' no aplica a ' + esc(Catalogo.tipoCliente(tipo).nombre.toLowerCase()) + '. Aplican: ' + esc(Catalogo.productosPara(tipo).map(p => p.corto).join(', ')) + '.</p>' };
    const L = Catalogo.documentosRequeridos(tipo, prod).filter(x => prod || x.doc.productos.indexOf('*') >= 0);
    const ob = L.filter(x => x.obligatorio), op = L.filter(x => !x.obligatorio);
    return { html:'<p>Documentos de <b>' + esc(prod ? Catalogo.producto(prod).nombre.toLowerCase() : 'estudio') + '</b> para <b>' + esc(Catalogo.tipoCliente(tipo).nombre.toLowerCase()) + '</b>:</p>' +
      lista(ob.map(x => esc(x.doc.nombre) + (x.doc.vigencia ? ' <span class="muted small">(vigencia ' + x.doc.vigencia + ' días)</span>' : ''))) +
      (op.length ? '<p class="small">Según el caso: ' + esc(op.map(x => x.doc.nombre).join(', ')) + '.</p>' : '') + (!prod ? '<p class="small muted">Dígame el crédito para la lista completa («¿y para leasing habitacional?»).</p>' : ''),
      botones:[bf('Ver Tipos de crédito', () => { ir('06'); responderCon({ html:'<p>Abrí 06 · Tipos de crédito: ahí descarga la lista en PDF para el cliente.</p>' }); })] };
  };
  INTENCION.cargar_documentos = (r) => {
    puedeOExplica('cargarDocumentos');
    const x = clienteDe(r, INTENCION.cargar_documentos); if (x.pregunta) return x.pregunta;
    if (!x.c) return { html:'<p>¿A qué cliente le cargo documentos?</p>' };
    ir('03');
    return { html:'<p>Abrí 03 · Documentos de <b>' + esc(x.c.nombre) + '</b>. Pulse «Cargar» en la fila de cada documento, o «Cargar y clasificar» para varios a la vez: el programa los lee y le propone los datos para la ficha. Por seguridad, el navegador exige que usted mismo elija los archivos.</p>' };
  };

  /* ── Programa ── */
  INTENCION.deshacer = async (r, texto) => {
    const u = deshacer.pop();
    if (!u) return { html:'<p>No hay nada mío por deshacer en esta sesión.</p>' };
    await u.revertir();
    await registrar(texto, 'deshizo ' + u.descripcion);
    App.render();
    return { html:'<p>↶ Deshice ' + esc(u.descripcion) + '.</p>' + (deshacer.length ? '<p class="small muted">Puedo deshacer ' + deshacer.length + ' cambio(s) más.</p>' : '') };
  };
  INTENCION.historial = () => {
    const hoy = Util.hoyISO();
    const L = acciones.filter(a => a.fecha.slice(0, 10) === hoy || Util.fechaDe(a.fecha) && Util.isoDe(new Date(a.fecha)) === hoy);
    if (!L.length) return { html:'<p>Hoy no he ejecutado acciones con su usuario.</p>' + (acciones.length ? '<p class="small muted">La última fue el ' + Util.fmtSello(acciones[acciones.length - 1].fecha) + ': ' + esc(acciones[acciones.length - 1].hecho) + '.</p>' : '') };
    return { html:'<p>Hoy hice ' + L.length + ' acción(es) con usted:</p>' + lista(L.slice(-12).map(a => '<span class="muted small">' + Util.fmtSello(a.fecha).slice(11) + '</span> ' + esc(a.hecho))) +
      '<p class="small muted">Todo quedó también en Administración › Auditoría, marcado «ARKO».</p>',
      botones:Permisos.puede('administrar') ? [bf('Ver la auditoría', () => { Sesion.pestanas.adm = 'auditoria'; ir('admin'); responderCon({ html:'<p>Abrí la auditoría.</p>' }); })] : [] };
  };
  INTENCION.respaldo = async (r, texto) => {
    puedeOExplica('respaldar');
    const res = await Respaldo.generar();
    UI.descargar(res.nombre, res.blob);
    await registrar(texto, 'descargó un respaldo (' + res.nombre + ')');
    return { html:'<p>✓ Descargué el respaldo <b>' + esc(res.nombre) + '</b> con ' + (S.clientes || []).length + ' cliente(s) y ' + res.manifiesto.archivos.length + ' archivo(s). Guárdelo fuera de este equipo.</p>' };
  };
  INTENCION.demostracion = async (r, texto) => {
    puedeOExplica('demostracion');
    if (DemoApp.hayDemo()) return { html:'<p>La demostración ya está cargada: son los clientes marcados DEMOSTRACIÓN.</p>', botones:[b('Abre a Laura', 'abre a Laura')] };
    await DemoApp.cargar();
    await registrar(texto, 'cargó la demostración');
    return { html:'<p>✓ Cargué la demostración: 6 clientes ficticios con documentos de ejemplo ya leídos. Pruebe «abre a Laura» o «¿cuál es la mejor opción?».</p>', botones:[b('Abre a Laura', 'abre a Laura'), b('¿Qué tengo pendiente hoy?', '¿qué tengo pendiente hoy?')] };
  };

  /* ── Explicar y enseñar, con el centro de ayuda ── */
  function ayuda(){
    if (indiceAyuda) return indiceAyuda;
    const docs = [];
    Object.keys(AYUDA_CONTENIDO).forEach(cat => AYUDA_CONTENIDO[cat].forEach((x, i) => docs.push({ id:cat + i, tipo:cat === 'glosario' ? 'glosario' : 'faq', titulo:x.q, texto:x.a, cat })));
    GUIAS_MODULO.forEach(g => {
      docs.push({ id:'g' + g.id, tipo:'guia', titulo:nombreGuia(g.id) + ' ' + g.lema, texto:g.para, guia:g.id });
      (g.tareas || []).forEach((t, i) => docs.push({ id:'t' + g.id + i, tipo:'tarea', titulo:t.t, texto:t.pasos.join(' ') + ' ' + (t.res || ''), guia:g.id, tarea:i, pasos:t.pasos, res:t.res }));
    });
    Catalogo.PRODUCTOS.forEach(p => docs.push({ id:'p' + p.id, tipo:'producto', titulo:p.nombre + ' ' + p.corto, texto:p.desc + ' ' + p.claves.join(' '), producto:p.id }));
    Catalogo.TIPOS_CLIENTE.forEach(t => docs.push({ id:'c' + t.id, tipo:'tipo', titulo:t.nombre, texto:t.desc, tipoCli:t.id }));
    docs.push({ id:'arko', tipo:'faq', titulo:'¿Qué es ARKO? asistente virtual', texto:'<p>ARKO es el asistente de ARKEN BANK: entiende lo que usted escribe y lo hace en el programa, sin internet. Ábralo con el botón ARKO o con Ctrl + K.</p>' });
    indiceAyuda = Arko.indice(docs);
    return indiceAyuda;
  }
  function respuestaAyuda(hit){
    const d = hit.doc;
    if (d.tipo === 'producto'){ const p = Catalogo.producto(d.producto); return { html:'<p><b>' + esc(p.nombre) + '</b>: ' + esc(p.desc) + '</p>' + lista(p.claves.map(esc)) + '<p class="small muted">Lo ofrecen ' + Modelo.bancos().filter(x => x.activo !== false && Bancos.ofrece(x, p.id)).length + ' banco(s) activos.</p>', botones:[b('¿Qué documentos pide?', '¿qué documentos pide ' + p.corto.toLowerCase() + '?'), b('¿Qué banco tiene la mejor tasa?', '¿qué banco tiene la mejor tasa en ' + p.corto.toLowerCase() + '?')] }; }
    if (d.tipo === 'tipo') return { html:'<p><b>' + esc(d.titulo) + '</b>: ' + esc(d.texto) + '</p><p class="small">Créditos que aplican: ' + esc(Catalogo.productosPara(d.tipoCli).map(p => p.corto).join(', ')) + '.</p>' };
    if (d.tipo === 'tarea') return { html:'<p><b>' + esc(d.titulo) + '</b>' + (/^(crear un cliente)/i.test(d.titulo) ? ' (o pídamelo a mí: «crea un cliente…»)' : '') + ':</p><ol class="arko-l">' + d.pasos.map(p => '<li>' + fmtAy(p) + '</li>').join('') + '</ol>' + (d.res ? '<p class="small muted">' + esc(d.res) + '</p>' : ''),
      botones:[bf('Abrir la guía', () => { abrirGuia(d.guia, d.tarea); responderCon({ html:'<p>Abrí la guía en el centro de ayuda.</p>' }); })] };
    if (d.tipo === 'guia') return { html:'<p><b>' + esc(nombreGuia(d.guia)) + '</b>: ' + esc(d.texto) + '</p>', botones:[bf('Abrir la guía', () => { abrirGuia(d.guia); responderCon({ html:'<p>Abrí la guía.</p>' }); })] };
    return { html:(d.tipo === 'glosario' ? '<p><b>' + esc(d.titulo) + '</b>: ' + esc(d.texto) + '</p>' : '<p><b>' + esc(d.titulo) + '</b></p>' + d.texto), botones:[bf('Abrir el centro de ayuda', () => { App.ir('16'); responderCon({ html:'<p>Abrí el centro de ayuda.</p>' }); })] };
  }
  INTENCION.explicar = (r) => {
    const E = r.entidades;
    if (E.productos.length === 2 || (E.productos.length && /diferencia/.test(r.plano))){
      const hit = Arko.consultar(ayuda(), r.texto, 1)[0];
      if (hit && hit.doc.tipo === 'faq') return respuestaAyuda(hit);
    }
    if (E.productos.length) return respuestaAyuda({ doc:{ tipo:'producto', producto:E.productos[0].clave } });
    if (E.tipos.length && r.canon.length <= 3){ const t = Catalogo.tipoCliente(E.tipos[0].clave); return respuestaAyuda({ doc:{ tipo:'tipo', titulo:t.nombre, texto:t.desc, tipoCli:t.id } }); }
    const hits = Arko.consultar(ayuda(), r.texto, 3);
    if (!hits.length) return { html:'<p>No encontré eso en el centro de ayuda. Intente con otras palabras o abra el glosario.</p>', botones:[bf('Abrir el centro de ayuda', () => App.ir('16'))] };
    const out = respuestaAyuda(hits[0]);
    if (hits[1] && hits[1].puntaje > hits[0].puntaje * 0.7) out.html += '<p class="small muted">También puede interesarle: ' + hits.slice(1).map(h => '<button type="button" class="arko-lnk" data-arko-cmd="' + esc('¿' + Arko.plano(h.doc.titulo).replace(/^[¿?]+|[?]+$/g, '') + '?') + '">' + esc(h.doc.titulo) + '</button>').join(' · ') + '</p>';
    return out;
  };
  INTENCION.como_hacer = (r) => {
    const hits = Arko.consultar(ayuda(), r.texto, 5);
    const tarea = hits.find(h => h.doc.tipo === 'tarea' && h.puntaje >= hits[0].puntaje * 0.6);
    if (tarea) return respuestaAyuda(tarea);
    if (hits.length) return respuestaAyuda(hits[0]);
    return INTENCION.capacidades(r);
  };

  /* ── Cuando no entiende ── */
  const EJEMPLO = { crear_cliente:'crear un cliente nuevo', abrir_cliente:'abre a un cliente', registrar_dato:'su ingreso es de 6 millones', mejor_opcion:'¿cuál es la mejor opción?', docs_faltantes:'¿qué documentos le faltan?',
    simular:'simula 200 millones a 20 años', listar_clientes:'muéstrame los clientes', resumen:'¿qué tengo pendiente hoy?', cambiar_estado:'marca como radicado', agregar_nota:'anota que…', viable_banco:'¿es viable en Bancolombia?',
    tasa_banco:'¿qué banco tiene la mejor tasa?', emitir_concepto:'emite el concepto', ir_modulo:'ir a documentos', capacidad:'¿cuánto le prestan?', docs_requeridos:'¿qué documentos pide un hipotecario?' };
  INTENCION.desconocida = (r) => {
    const hits = Arko.consultar(ayuda(), r.texto, 2);
    if (hits.length && hits[0].puntaje >= 4) { const out = respuestaAyuda(hits[0]); out.html = '<p class="small muted">Encontré esto en la ayuda:</p>' + out.html; return out; }
    const alt = (r.alternativas || []).filter(a => EJEMPLO[a.intencion] && a.confianza >= 0.25).slice(0, 3);
    return { html:'<p>No le entendí bien' + (r.texto.length > 2 ? ' «' + esc(r.texto.slice(0, 80)) + '»' : '') + '. ' + (alt.length ? '¿Quiso decir alguna de estas?' : 'Pruebe con algo como «¿cuál es la mejor opción para Laura?» o pregunte «¿qué puedes hacer?».') + '</p>',
      botones:alt.map(a => b(EJEMPLO[a.intencion], EJEMPLO[a.intencion])).concat([b('¿Qué puedes hacer?', '¿qué puedes hacer?')]) };
  };

  /* ── Ganchos con App ── */
  function alEntrar(){
    montar();
    cargarLocal();
    deshacer.length = 0; pendiente = null; botonesVivos = {};
    Object.keys(memoria).forEach(k => memoria[k] = null);
    $('#arkoFab').style.display = '';
    pintarTodo();
  }
  function alSalir(){ cerrar(); pendiente = null; deshacer.length = 0; historial = []; acciones = []; if (montado){ $('#arkoFab').style.display = 'none'; $('#arkoMsgs').innerHTML = ''; } }
  function alPintar(){ if (abierto) pintarSugerencias(); memoria.modulo = Sesion.modulo; }

  return { montar, abrir, cerrar, alternar, enviar, procesar, alEntrar, alSalir, alPintar, estado:() => ({ pendiente:!!pendiente, deshacer:deshacer.length, acciones:acciones.length, abierto }) };
})();

/* ── Voz: lectura en voz alta con las voces instaladas en el equipo (sin internet) ── */
const Voz = (function(){
  let activa = false;
  try { activa = localStorage.getItem('arko-voz') === '1'; } catch(e){}
  function disponible(){ return typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.getVoices().some(v => /^es/i.test(v.lang)); }
  function voz(){
    const L = window.speechSynthesis.getVoices().filter(v => /^es/i.test(v.lang));
    // Primero las locales: no necesitan internet.
    return L.find(v => v.localService && /CO|419|MX|US/i.test(v.lang)) || L.find(v => v.localService) || null;
  }
  function leer(html){
    if (!activa || !disponible()) return;
    try {
      const v = voz(); if (!v) return;
      const t = String(html).replace(/<[^>]+>/g, ' ').replace(/\$ /g, '').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t); u.voice = v; u.lang = v.lang; u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch(e){ RegistroTecnico.anotar('voz', e); }
  }
  function callar(){ try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch(e){} }
  function alternar(){ activa = !activa; try { localStorage.setItem('arko-voz', activa ? '1' : '0'); } catch(e){} if (!activa) callar(); }
  return { disponible, leer, callar, alternar, activa:() => activa };
})();
