/* ARKEN PAY · interfaz.
 * Pide los registros al guardián (nucleo/arken-pay-guardian.js), arma el estado con el núcleo y presenta
 * las pantallas. Cada acción es un registro nuevo que el guardián valida y firma con la sesión abierta.
 */
(function () {
  'use strict';
  const N = window.ArkenPayNucleo;
  const X = window.ArkenPayXml;
  const I = window.ArkenPayExporta;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const $p = (c, dec) => N.formatoPesos(c || 0, dec);
  const LOGO = 'logo.png';

  /* ═══════════ Anfitrión: app de escritorio o navegador (demostración) ═══════════ */
  /* Las pantallas no leen ni escriben la bitácora: todo pasa por el guardián, que en la app de
   * escritorio corre fuera de aquí (electron/main.cjs). En un navegador, para la demostración, el mismo
   * guardián corre en la página y guarda en este navegador. */
  const puente = window.arkenPay || puenteNavegador();
  const host = { escritorio: !!puente.escritorio, navegador: !puente.escritorio, version: puente.version };

  function puenteNavegador() {
    const CLAVE = 'arken-pay-demo-eventos';
    const leerTodo = () => {
      try {
        return JSON.parse(localStorage.getItem(CLAVE) || '[]');
      } catch {
        return [];
      }
    };
    const docs = {};
    const almacen = {
      modo: 'navegador',
      leer: async (desde) => {
        const todo = leerTodo();
        return Object.assign(todo.slice(desde), { total: todo.length });
      },
      agregar: async (ev) => {
        const l = leerTodo();
        const u = l[l.length - 1];
        if (ev.seq !== l.length + 1 || ev.hashPrevio !== (u ? u.hash : '')) return { conflicto: true };
        l.push(ev);
        localStorage.setItem(CLAVE, JSON.stringify(l));
        return { ok: true };
      },
      documentos: { guardar: async (h, b) => ((docs[h] = b), { ok: true }), leer: async (h) => docs[h] || null },
    };
    const g = window.ArkenPayGuardian.crearGuardian({ N, almacen });
    const bajar = (nombre, partes, tipo) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(partes, { type: tipo }));
      a.download = nombre;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return nombre;
    };
    const canales = {
      'pay:conexion:info': async () => ({ configurada: true, modo: 'navegador', ubicacion: 'Este navegador (solo demostración)' }),
      'pay:estado': () => g.estadoPublico(),
      'pay:instalar': (x) => g.instalar(x),
      'pay:ingresar': (x) => g.ingresar(x),
      'pay:desbloquear': (x) => g.desbloquear(x),
      'pay:bloquear': () => g.bloquear(),
      'pay:salir': () => g.salir(),
      'pay:recuperar': (x) => g.recuperar(x),
      'pay:nuevoCodigo': () => g.nuevoCodigo(),
      'pay:leer': (d, e) => g.leer(d, e),
      'pay:emitir': (x) => g.emitir(x),
      'pay:verificar': () => g.verificar(),
      'pay:aceptarCambio': () => g.aceptarCambioExterno(),
      'pay:documentos:guardar': (h, b, n) => g.documentos.guardar(h, b, n),
      'pay:documentos:leer': (h) => g.documentos.leer(h),
      'pay:archivo:guardar': async (nombre, contenido, base64) => bajar(nombre, [base64 ? Uint8Array.from(atob(contenido), (c) => c.charCodeAt(0)) : contenido], 'application/octet-stream'),
      'pay:pdf': async () => (window.print(), null),
      'pay:local:archivar': async () => {
        localStorage.setItem(CLAVE + '-archivado-' + Date.now(), localStorage.getItem(CLAVE) || '[]');
        localStorage.removeItem(CLAVE);
        await g.reiniciar();
        return { ok: true };
      },
    };
    return {
      escritorio: false,
      version: 'navegador',
      alBloquear: () => {},
      pedir: async (canal, ...a) => {
        try {
          return { ok: true, valor: await canales[canal](...a) };
        } catch (e) {
          return { ok: false, error: e.message, codigo: e.codigo || '', incierto: !!e.incierto };
        }
      },
    };
  }

  /** Llama al guardián. Un rechazo llega como Error con su código («permiso», «repetido», «ingreso»…). */
  async function llamar(canal, ...args) {
    const r = await puente.pedir(canal, ...args);
    if (r && r.ok) return r.valor;
    throw Object.assign(new Error((r && r.error) || 'La app no respondió.'), { codigo: (r && r.codigo) || '', incierto: !!(r && r.incierto) });
  }

  /** Igual, pero si la sesión venció (en la nube dura 12 horas) pide la contraseña y sigue. */
  async function llamarConClave(canal, ...args) {
    for (;;) {
      try {
        return await llamar(canal, ...args);
      } catch (e) {
        if (!['ingreso', 'bloqueada'].includes(e.codigo) || !USUARIO) throw e;
        if (!(await pantallaBloqueo('Por seguridad, escriba su contraseña para continuar. Lo que tiene en pantalla no se pierde.'))) throw e;
      }
    }
  }

  /* ═══════════ Estado de la sesión ═══════════ */
  let E = N.crearEstado();

  let EPOCA = 0;

  let AVISOS = {}; // lo que informa el guardián: { alterados, cambioExterno, reparado, esquemaViejo }

  let EMPRESA = ''; // filtro general por empresa ('' = todas)
  const filtroEmp = () => (EMPRESA ? { empresaId: EMPRESA } : {});
  const deEmpresa = (x) => !EMPRESA || !x.empresaId || x.empresaId === EMPRESA;
  /** Trae los registros nuevos y los aplica. Devuelve si hubo cambios. */
  let colaLectura = Promise.resolve(); // de a una: dos lecturas a la vez aplicarían lo mismo dos veces
  function sincronizar() {
    const r = colaLectura.then(traerNuevos, traerNuevos);
    colaLectura = r.catch(() => {});
    return r;
  }

  async function traerNuevos() {
    const r = await llamar('pay:leer', E.seq, EPOCA);
    if (r.epoca !== EPOCA || r.desde !== E.seq) {
      E = N.crearEstado();
      EPOCA = r.epoca;
    }
    const antes = JSON.stringify([AVISOS, SIN_CONEXION]);
    AVISOS = { ...AVISOS, alterados: r.alterados, cambioExterno: r.cambioExterno, reparado: r.reparado };
    SIN_CONEXION = r.sinConexion;
    const apartados = new Map(r.apartados.map((x) => [x.seq, x.motivo]));
    for (const ev of r.eventos) {
      if (apartados.has(ev.seq)) N.apartar(E, ev, apartados.get(ev.seq));
      else N.aplicarTolerante(E, ev);
    }
    if (r.requiereActualizar) E.requiereActualizar = true;
    for (const x of r.resueltos) aviso(x.quedo ? 'Volvió la conexión: lo último que registró SÍ quedó guardado.' : 'Volvió la conexión: lo último que registró NO quedó guardado. Regístrelo de nuevo.', !x.quedo);
    return r.eventos.length > 0 || antes !== JSON.stringify([AVISOS, SIN_CONEXION]);
  }
  let USUARIO = null; // id
  let VISTA = 'tablero';
  let CONEXION = null;
  let SIN_CONEXION = false;
  let sondeo = null;
  const pref = {
    get: (k, d) => {
      try {
        return JSON.parse(localStorage.getItem('arken-pay-' + k)) ?? d;
      } catch {
        return d;
      }
    },
    set: (k, v) => {
      try {
        localStorage.setItem('arken-pay-' + k, JSON.stringify(v));
      } catch {}
    },
  };

  const hoy = () => N.hoyColombia();
  const yo = () => E.usuarios[USUARIO];
  const tieneRol = (...r) => !!yo() && yo().roles.some((x) => r.includes(x));

  /** Registra algo. El guardián valida con el núcleo y firma con la sesión abierta. */
  async function emitir(tipo, datos) {
    const quien = USUARIO;
    let r;
    try {
      r = await llamarConClave('pay:emitir', { tipo, datos });
    } catch (e) {
      if (e.codigo !== 'repetido' || (datos && datos.via === 'arko')) throw e;
      if (!(await confirmar('¿Pago repetido?', esc(e.message), 'Es otro pago: registrarlo'))) throw new Error('No se registró: revise el pago que ya existe.');
      r = await llamarConClave('pay:emitir', { tipo, datos: { ...datos, confirmaRepetido: true } });
    }
    if (USUARIO === quien) await sincronizar();
    return { ...r, tipo, datos };
  }

  /* ═══════════ Avisos ═══════════ */
  let tToast = null;
  function aviso(msg, malo) {
    let t = $('.toast');
    if (!t) {
      t = document.createElement('div');
      t.className = 'toast';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.className = 'toast' + (malo ? ' bad' : '');
    t.textContent = msg;
    clearTimeout(tToast);
    tToast = setTimeout(() => t.remove(), malo ? 9000 : 4500);
  }

  /** Muestra el error según lo que pasó: lo que quizá sí se guardó no se presenta como un fracaso. */
  const fallo = (e) => {
    if (e && e.message !== 'cancelado') aviso(e && e.message ? e.message : String(e), true);
  };

  /* ═══════════ Ventanas ═══════════ */
  /**
   * Ventana sobre la pantalla. Cerrar con ×, Cancelar o Escape pregunta antes si hay algo escrito.
   * alCerrar se llama cuando la persona la cierra sin aceptar.
   */
  function ventana({ titulo, cuerpo, pie, clase = '', alAbrir, alCerrar, fijo = false, sinPreguntar = false }) {
    const antes = document.activeElement;
    const velo = document.createElement('div');
    velo.className = 'velo';
    velo.innerHTML = `<div class="modal ${clase}" role="dialog" aria-modal="true" aria-label="${esc(titulo)}"><div class="modal-head"><h2>${esc(titulo)}</h2>${fijo ? '' : '<button class="cerrar" aria-label="Cerrar" data-cerrar>×</button>'}</div><div class="modal-body">${cuerpo}</div>${pie ? `<div class="modal-foot">${pie}</div>` : ''}</div>`;
    const m = velo.querySelector('.modal');
    let sucio = false;
    const quitar = () => {
      velo.remove();
      if (antes && antes.isConnected && antes.focus) antes.focus();
    };
    const salir = async () => {
      if (sucio && !sinPreguntar && !(await confirmar('¿Cerrar sin guardar?', 'Lo que escribió en esta ventana se perderá.', 'Cerrar sin guardar'))) return;
      quitar();
      if (alCerrar) alCerrar();
    };
    velo.addEventListener('input', () => (sucio = true));
    velo.addEventListener('click', (e) => e.target.closest('[data-cerrar]') && salir());
    velo.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!fijo) salir();
      }
      if (e.key === 'Enter' && clase === 'angosto' && e.target.matches('input:not([type=checkbox]):not([type=radio]):not([type=file])')) {
        const ok = m.querySelector('[data-ok],[data-si]');
        if (ok && !ok.disabled) {
          e.preventDefault();
          e.target.blur();
          ok.click();
        }
      }
      if (e.key === 'Tab') {
        // El foco no se sale de la ventana
        const l = $$('a[href],button:not(:disabled),input:not(:disabled):not([hidden]),select:not(:disabled),textarea', m).filter((x) => x.offsetParent);
        const [p, u] = [l[0], l[l.length - 1]];
        if (l.length && (e.shiftKey ? document.activeElement === p : document.activeElement === u)) {
          e.preventDefault();
          (e.shiftKey ? u : p).focus();
        }
      }
    });
    // El dinero se acomoda al salir del campo: 1500000 → 1.500.000
    velo.addEventListener('change', (e) => {
      if (!e.target.matches('input.num[name],input.num[data-ret]') || !e.target.value.trim()) return;
      try {
        e.target.value = enCampo(N.aCentavos(e.target.value));
      } catch {
        // se avisa al guardar, con el nombre del campo
      }
    });
    m.tabIndex = -1;
    m.cerrar = quitar;
    m.limpio = () => (sucio = false);
    document.body.appendChild(velo);
    if (alAbrir) alAbrir(m);
    const f = $$('input:not([type=hidden]):not([readonly]):not([type=file]),select,textarea', m).find((x) => x.offsetParent && !x.disabled);
    (f || m).focus();
    return m;
  }

  /** Centavos a texto para un campo de dinero, sin el signo. */
  const enCampo = (c) => N.formatoPesos(c || 0).replace('$ ', '');

  /** Lee un campo de dinero y, si está mal, dice cuál es. */
  function dinero(v, nombre) {
    try {
      return N.aCentavos(v);
    } catch (e) {
      throw new Error(`${nombre}: ${e.message}`);
    }
  }

  function confirmar(titulo, texto, boton = 'Confirmar') {
    return new Promise((res) => {
      const m = ventana({ titulo, clase: 'angosto', cuerpo: `<p>${texto}</p>`, pie: `<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-si>${esc(boton)}</button>`, alCerrar: () => res(false) });
      m.querySelector('[data-si]').onclick = () => {
        m.cerrar();
        res(true);
      };
      m.querySelector('.modal-foot [data-cerrar]').focus();
    });
  }
  // Electron no implementa window.prompt: se pregunta con una ventana propia.
  function pedirTexto(titulo, pregunta, { sugerencias = [], valor = '', ayuda = '' } = {}) {
    return new Promise((res) => {
      const m = ventana({ titulo, clase: 'angosto', sinPreguntar: true, cuerpo: `<label class="f">${esc(pregunta)}<input name="texto" value="${esc(valor)}" ${sugerencias.length ? 'list="sugTexto"' : ''}>${sugerencias.length ? `<datalist id="sugTexto">${sugerencias.map((s) => `<option value="${esc(s)}">`).join('')}</datalist>` : ''}${ayuda ? `<span class="ayuda">${esc(ayuda)}</span>` : ''}</label>`, pie: `<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-si>Aceptar</button>`, alCerrar: () => res('') });
      m.querySelector('[data-si]').onclick = () => {
        const v = m.querySelector('[name=texto]').value.trim();
        m.cerrar();
        res(v);
      };
    });
  }

  /** Ventana corta que pide un motivo (y otros campos) y registra. */
  function pedirMotivo({ titulo, explicacion, boton, campos = '', hacer, listo }) {
    const m = ventana({ titulo, clase: 'angosto', cuerpo: `<p>${explicacion}</p><div class="form">${campos}<label class="f full">Motivo<input name="motivo"></label></div>`, pie: `<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>${esc(boton)}</button>` });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (d.motivo.length < 5) throw new Error('Escriba el motivo.');
        await hacer(d);
        m.cerrar();
        aviso(listo);
        render();
      });
    return m;
  }

  /** Tabla por tandas de 200: con miles de registros la pantalla sigue ágil. */
  function tablaLarga(cont, { cabecera, lista, fila, pie = '', vacio, alPintar }) {
    const TANDA = 200;
    if (!lista.length) return void (cont.innerHTML = `<div class="vacio">${vacio}</div>`);
    cont.innerHTML = `<table class="t"><thead><tr>${cabecera}</tr></thead><tbody></tbody>${pie ? `<tfoot><tr>${pie}</tr></tfoot>` : ''}</table><div class="vermas"></div>`;
    let n = 0;
    const mas = () => {
      const t = document.createElement('tbody');
      t.innerHTML = lista.slice(n, n + TANDA).map(fila).join('');
      cont.querySelector('tbody').append(...t.childNodes);
      n = Math.min(lista.length, n + TANDA);
      const v = cont.querySelector('.vermas');
      v.innerHTML = n < lista.length ? `<button class="btn peq">Ver más (${lista.length - n} sin mostrar)</button>` : '';
      if (v.firstChild) v.firstChild.onclick = mas;
      enlazar(cont);
      if (alPintar) alPintar(cont);
    };
    mas();
  }

  /** Lee los campos [name] de un contenedor. */
  function leerForm(raiz) {
    const o = {};
    for (const el of $$('[name]', raiz)) {
      if (el.type === 'checkbox') o[el.name] = el.checked;
      else if (el.type === 'radio') {
        if (el.checked) o[el.name] = el.value;
      } else o[el.name] = el.value.trim();
    }
    return o;
  }

  /** Ejecuta la acción del botón con estado ocupado y reporte de error. */
  async function accion(boton, fn) {
    if (boton) boton.disabled = true;
    try {
      return await fn();
    } catch (e) {
      fallo(e);
      return undefined;
    } finally {
      if (boton) boton.disabled = false;
    }
  }

  const opciones = (lista, sel, vacio) => (vacio !== undefined ? `<option value="">${esc(vacio)}</option>` : '') + lista.map(([v, t]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const nombreCliente = (id) => (E.clientes[id] ? E.clientes[id].razonSocial : '—');

  const nombreEmpresa = (id) => (E.empresas[id] ? E.empresas[id].razonSocial : '—');
  const codProyecto = (id) => (E.proyectos[id] ? E.proyectos[id].codigo : '—');

  const facDe = (id) => N.facturaDe(E, id) || { consecutivo: '—' };

  const TIPO_RET = { renta: 'Retención en la fuente', iva: 'ReteIVA', ica: 'ReteICA' };

  const variasEmpresas = () => Object.keys(E.empresas).length > 1;
  const nombreUsuario = (id) => (E.usuarios[id] ? E.usuarios[id].nombre : id || 'Sistema');
  const tagEstado = (f) => {
    const s = N.estadoFactura(f, hoy());
    return `<span class="tag ${s}">${esc(N.NOMBRE_ESTADO[s])}</span>`;
  };

  const pctTxt = (x) => (x === null || x === undefined ? '—' : (x * 100).toFixed(1).replace('.', ',') + ' %');
  async function sha256Base64(buf) {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const aBase64 = (buf) => {
    let s = '';
    const b = new Uint8Array(buf);
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  };

  async function guardarDocumento(archivo) {
    if (archivo.size > 15 * 1024 * 1024) throw new Error(`«${archivo.name}» pesa más de 15 MB.`);
    const buf = await archivo.arrayBuffer();
    const hash = await sha256Base64(buf);
    await llamarConClave('pay:documentos:guardar', hash, aBase64(buf), archivo.name);
    return { hash, nombre: archivo.name, tipo: archivo.type || '', bytes: buf.byteLength };
  }

  /** Las imágenes se ven aquí mismo; los demás archivos se guardan donde la persona elija. */
  async function abrirDocumento(doc) {
    const b64 = await llamarConClave('pay:documentos:leer', doc.hash);
    if (!b64) return aviso('El documento no está disponible en este equipo ni en la nube.', true);
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: doc.tipo || 'application/octet-stream' }));
    if (/^image\/(png|jpe?g|webp|gif)$/.test(doc.tipo || '')) return ventana({ titulo: doc.nombre || 'Soporte', cuerpo: `<img class="soporte" src="${url}" alt="${esc(doc.nombre)}">` });
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.nombre || doc.hash;
    a.click();
  }

  /** Botones de los soportes de un registro y, con permiso, el de agregar otro. */
  function soportes(de, x) {
    const puede = tieneRol('facturacion', 'tesoreria', 'aprobador') && !x.descartada;
    return `<div class="soportes" data-soportes="${de}|${esc(x.id)}">${(x.adjuntos || []).map((a, i) => `<button class="btn peq" data-adj="${i}">${esc(a.nombre)}</button>`).join('') || '<span class="muted small">Sin soportes.</span>'}${puede ? '<label class="btn peq">Agregar soporte<input type="file" multiple hidden data-nuevo-soporte></label>' : ''}</div>`;
  }

  function enlazarSoportes(m, x, alAgregar) {
    const c = m.querySelector(`[data-soportes$="|${CSS.escape(x.id)}"]`);
    if (!c) return;
    $$('[data-adj]', c).forEach((b) => (b.onclick = () => accion(b, () => abrirDocumento(x.adjuntos[Number(b.dataset.adj)]))));
    const n = c.querySelector('[data-nuevo-soporte]');
    if (n)
      n.onchange = () =>
        accion(null, async () => {
          const [de, id] = c.dataset.soportes.split('|');
          for (const archivo of n.files) {
            const { hash, nombre, tipo } = await guardarDocumento(archivo);
            await emitir('soporte.agregado', { de, id, adjunto: { hash, nombre, tipo } });
          }
          aviso('Soporte agregado.');
          alAgregar();
        });
  }

  /* ═══════════ Arranque ═══════════ */
  async function arrancar() {
    document.documentElement.dataset.tema = pref.get('tema', 'claro');
    E = N.crearEstado();
    EPOCA = 0;
    AVISOS = {};
    try {
      CONEXION = await llamar('pay:conexion:info');
    } catch (e) {
      CONEXION = { configurada: false, error: e.message };
    }
    if (!CONEXION.configurada && host.escritorio) return pantallaConexion();
    try {
      PUBLICO = await llamar('pay:estado');
    } catch (e) {
      return pantallaError(e);
    }
    // Sin usuarios (por ejemplo, si el primer intento de crear el administrador falló) se vuelve a pedir.
    if (!PUBLICO.hayUsuarios) return pantallaInstalacion();
    pantallaIngreso();
  }

  let PUBLICO = {}; // lo poco que se sabe antes de ingresar: si hay usuarios, código de recuperación…
  function pantallaError(e) {
    marcoIngreso(`<div class="ingreso-cuerpo"><div class="aviso bad">${esc(e.message || e)}</div><button class="btn" id="reintentar">Reintentar</button>${host.escritorio ? '<button class="btn" id="restaurar">Restaurar una copia de seguridad</button><button class="btn" id="cambiarCx">Cambiar la conexión</button>' : ''}</div>`);
    $('#reintentar').onclick = arrancar;
    if ($('#restaurar')) $('#restaurar').onclick = (ev) => accion(ev.target, restaurarCopia);
    if ($('#cambiarCx')) $('#cambiarCx').onclick = pantallaConexion;
  }

  function marcoIngreso(contenido, ancha) {
    document.body.innerHTML = `<main class="ingreso"><div class="ingreso-caja ${ancha ? 'ancha' : ''}"><div class="ingreso-marca"><img src="${LOGO}" alt=""><div><div class="brand-name" style="color:var(--ink)">ARKEN</div><div class="eyebrow">Pay · Control de facturación y cartera</div></div></div>${contenido}<div class="ingreso-pie">ARKEN PAY ${esc(host.version || '')} · ${esc(CONEXION && CONEXION.ubicacion ? CONEXION.ubicacion : '')}</div></div></main>`;
  }

  function pantallaConexion() {
    marcoIngreso(
      `<div class="ingreso-cuerpo">
        <h2>Dónde se guardan los datos</h2>
        <p class="muted">Para que varias personas trabajen sobre la misma información, ARKEN PAY usa una base de datos en la nube (Supabase). La guía de instalación explica cómo crearla en 10 minutos.</p>
        <label class="f check"><input type="radio" name="modo" value="nube" checked> Base de datos en la nube (recomendado, varios usuarios)</label>
        <label class="f check"><input type="radio" name="modo" value="local"> Solo este equipo (para probar)</label>
        <div id="cxNube" class="form">
          <label class="f full">Dirección del proyecto<input name="url" value="${esc((CONEXION && CONEXION.modo === 'nube' && CONEXION.ubicacion) || '')}" placeholder="https://xxxx.supabase.co" autocomplete="off"></label>
          <label class="f full">Clave pública (anon public)<input name="claveAnonima" autocomplete="off"></label>
          <label class="f">Correo de la conexión<input name="correo" type="email" value="${esc((CONEXION && CONEXION.correo) || '')}" autocomplete="off"></label>
          <label class="f">Contraseña de la conexión<input name="clave" type="password" autocomplete="new-password"></label>
          <p class="ayuda full">La contraseña se guarda cifrada por Windows en este equipo. Cada persona entra luego con su propio usuario de ARKEN PAY.</p>
        </div>
        <div id="cxMsg"></div>
        <div class="acciones"><button class="btn pri" id="cxGuardar">Conectar</button>${CONEXION && CONEXION.configurada ? '<button class="btn" id="cxVolver">Volver sin cambiar</button>' : ''}</div>
      </div>`,
      true,
    );
    const caja = $('.ingreso-caja');
    $$('input[name=modo]').forEach((r) => (r.onchange = () => $('#cxNube').classList.toggle('hide', leerForm(caja).modo !== 'nube')));
    if ($('#cxVolver')) $('#cxVolver').onclick = arrancar;
    $('#cxGuardar').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(caja);
        $('#cxMsg').innerHTML = '<div class="aviso info">Probando la conexión…</div>';
        try {
          await llamar('pay:conexion:guardar', d);
        } catch (e) {
          $('#cxMsg').innerHTML = `<div class="aviso bad">${esc(e.message)}</div>`;
          return;
        }
        arrancar();
      });
  }

  function pantallaInstalacion() {
    marcoIngreso(
      `<div class="ingreso-cuerpo">
        <h2>Primer uso</h2>
        <p class="muted">La base está vacía. Cree el usuario administrador. Él configura la empresa, las resoluciones y los demás usuarios; por control interno, el administrador no registra facturas ni pagos.</p>
        <div class="form">
          <label class="f full">Nombre de la instalación<input name="instalacion" value="ARKEN PAY"></label>
          <label class="f">Su nombre<input name="nombre" autocomplete="name"></label>
          <label class="f">Usuario<input name="usuario" autocomplete="username" placeholder="ej. adolfo"></label>
          <label class="f">Contraseña<input name="clave" type="password" autocomplete="new-password"></label>
          <label class="f">Repita la contraseña<input name="clave2" type="password" autocomplete="new-password"></label>
          <p class="ayuda full">Mínimo 10 caracteres, con letras y números.</p>
        </div>
        <div class="acciones"><button class="btn pri" id="instalar">Crear administrador</button>${host.escritorio ? '<button class="btn" id="restaurar">Restaurar una copia de seguridad</button><button class="btn" id="cambiarCx">Cambiar la conexión</button>' : ''}</div>
      </div>`,
      true,
    );
    if ($('#restaurar')) $('#restaurar').onclick = (ev) => accion(ev.target, restaurarCopia);
    if ($('#cambiarCx')) $('#cambiarCx').onclick = pantallaConexion;
    $('#instalar').onclick = (ev) =>
      accion(ev.target, async () => {
        const { clave2, ...d } = leerForm($('.ingreso-caja'));
        if (d.clave !== clave2) throw new Error('Las contraseñas no coinciden.');
        const { codigo } = await llamar('pay:instalar', d);
        await mostrarCodigo(codigo, true);
        aviso('Administrador creado. Ingrese con su usuario.');
        arrancar();
      });
  }

  function pantallaIngreso() {
    clearInterval(sondeo);
    llamar('pay:salir').catch(() => {});
    USUARIO = null;
    E = N.crearEstado();
    EPOCA = 0;
    marcoIngreso(`<form class="ingreso-cuerpo" id="fIngreso">
        <h2>Ingresar</h2>
        ${PUBLICO.reparado ? `<div class="aviso warn">El último cierre fue inesperado. ${esc(PUBLICO.reparado)} Los demás registros están completos.</div>` : ''}
        ${PUBLICO.sinConexion ? '<div class="aviso warn">Sin conexión con la nube: podrá consultar lo guardado en este equipo, no registrar.</div>' : ''}
        <label class="f">Usuario<input name="usuario" autocomplete="username" value="${esc(pref.get('ultimoUsuario', ''))}"></label>
        <label class="f">Contraseña<input name="clave" type="password" autocomplete="current-password"></label>
        <div id="ingMsg" role="alert"></div>
        <button class="btn pri" type="submit">Ingresar</button>
        <div class="ingreso-enlaces"><a href="#" id="olvido">¿Olvidó su contraseña?</a>${host.escritorio ? '<a href="#" id="cambiarCx">Cambiar la conexión</a>' : ''}</div>
        ${host.navegador ? '<div class="aviso warn">Modo demostración en el navegador: los datos quedan solo en este navegador.</div>' : ''}
      </form>`);
    const f = $('#fIngreso');
    if (f.usuario.value) f.clave.focus();
    else f.usuario.focus();
    $('#olvido').onclick = (ev) => (ev.preventDefault(), olvidoClave());
    if ($('#cambiarCx')) $('#cambiarCx').onclick = (ev) => (ev.preventDefault(), pantallaConexion());
    f.onsubmit = (ev) => {
      ev.preventDefault();
      accion(f.querySelector('button'), async () => {
        let u;
        try {
          u = await llamar('pay:ingresar', leerForm(f));
        } catch (e) {
          $('#ingMsg').innerHTML = `<div class="aviso bad">${esc(e.message)}</div>`;
          f.clave.select();
          return;
        }
        AVISOS = { esquemaViejo: u.esquemaViejo };
        await sincronizar();
        USUARIO = u.id;
        pref.set('ultimoUsuario', u.usuario);
        if (u.debeCambiarClave) return cambiarClave(true);
        entrar();
      });
    };
  }

  /** Se necesita la contraseña de la misma persona: pantalla quieta, sesión de la nube vencida… */
  let bloqueo = null;

  function pantallaBloqueo(texto) {
    if (bloqueo) return bloqueo;
    bloqueo = new Promise((res) => {
      const capa = document.createElement('div');
      capa.className = 'bloqueo ingreso';
      capa.innerHTML = `<form class="ingreso-caja" role="dialog" aria-modal="true" aria-label="Pantalla bloqueada"><div class="ingreso-cuerpo"><h2>${esc(yo() ? yo().nombre : '')}</h2><p class="muted">${esc(texto)}</p><label class="f">Contraseña<input name="clave" type="password" autocomplete="current-password"></label><div data-msg role="alert"></div><div class="acciones"><button class="btn pri" type="submit">Continuar</button><button class="btn" type="button" data-salir>Salir</button></div></div></form>`;
      const terminar = (v) => {
        capa.remove();
        bloqueo = null;
        ultimaActividad = Date.now();
        res(v);
      };
      capa.addEventListener('keydown', (e) => e.key === 'Tab' && !capa.contains(document.activeElement) && e.preventDefault());
      capa.querySelector('form').onsubmit = (ev) => {
        ev.preventDefault();
        accion(capa.querySelector('[type=submit]'), async () => {
          try {
            await llamar('pay:desbloquear', { clave: capa.querySelector('[name=clave]').value });
            terminar(true);
          } catch (e) {
            if (e.codigo === 'ingreso') {
              terminar(false);
              document.querySelectorAll('.velo').forEach((v) => v.remove());
              return arrancar();
            }
            capa.querySelector('[data-msg]').innerHTML = `<div class="aviso bad">${esc(e.message)}</div>`;
            capa.querySelector('[name=clave]').select();
          }
        });
      };
      capa.querySelector('[data-salir]').onclick = async () => {
        if ($('.velo') && !confirm2(capa)) return;
        terminar(false);
        document.querySelectorAll('.velo').forEach((v) => v.remove());
        arrancar();
      };
      document.body.append(capa);
      capa.querySelector('input').focus();
    });
    return bloqueo;
  }

  /** Salir con una ventana a medio llenar exige pulsar dos veces. */
  function confirm2(capa) {
    if (capa.dataset.seguro) return true;
    capa.dataset.seguro = '1';
    capa.querySelector('[data-msg]').innerHTML = '<div class="aviso warn">Hay una ventana abierta sin guardar. Pulse Salir otra vez para descartarla.</div>';
    return false;
  }

  const QUIETO = 15 * 60 * 1000; // 15 minutos sin usar el programa: se bloquea la pantalla
  let ultimaActividad = Date.now();
  function bloquear() {
    if (!USUARIO || bloqueo) return;
    llamar('pay:bloquear').catch(() => {});
    pantallaBloqueo('La pantalla se bloqueó. Escriba su contraseña para seguir donde iba.');
  }

  /** Muestra el código de recuperación una sola vez. Con «obligatorio», no deja seguir sin confirmar. */
  function mostrarCodigo(codigo, obligatorio) {
    return new Promise((res) => {
      const m = ventana({
        titulo: 'Código de recuperación',
        clase: 'angosto',
        fijo: !!obligatorio,
        sinPreguntar: true,
        alCerrar: () => res(true),
        cuerpo: `<p>Si olvida la contraseña del administrador, este código es la única forma de recuperarla. <b>Guárdelo fuera del computador</b> (impreso o en su gestor de contraseñas). No se volverá a mostrar.</p>
          <div class="codigo-recuperacion" id="codigoRec">${esc(codigo)}</div>
          <div class="acciones" style="margin:12px 0"><button class="btn peq" id="copiarCodigo">Copiar</button><button class="btn peq" id="guardarCodigo">Guardar en un archivo</button><button class="btn peq" id="imprimirCodigo">Imprimir</button></div>
          <label class="f check"><input type="checkbox" id="codigoGuardado"> Ya guardé el código en un lugar seguro</label>`,
        pie: '<button class="btn pri" data-ok disabled>Continuar</button>',
      });
      const ok = m.querySelector('[data-ok]');
      $('#codigoGuardado', m).onchange = (e) => (ok.disabled = !e.target.checked);
      $('#copiarCodigo', m).onclick = async () => {
        try {
          await navigator.clipboard.writeText(codigo);
          aviso('Código copiado.');
        } catch {
          aviso('No se pudo copiar; anótelo a mano.', true);
        }
      };
      $('#guardarCodigo', m).onclick = () => exportar('ARKEN_PAY_codigo_recuperacion.txt', `ARKEN PAY · código de recuperación del administrador\r\nGenerado: ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}\r\n\r\n${codigo}\r\n\r\nGuárdelo fuera del computador. Al usarlo, ARKEN PAY entrega uno nuevo y este deja de servir.\r\n`);
      $('#imprimirCodigo', m).onclick = () => window.print();
      ok.onclick = () => {
        m.cerrar();
        res(true);
      };
    });
  }

  /** «¿Olvidó su contraseña?»: código de recuperación, o empezar de cero si los datos están solo en este equipo. */
  async function olvidoClave() {
    PUBLICO = await llamar('pay:estado').catch(() => PUBLICO);
    const local = CONEXION.modo === 'local' || host.navegador;
    const m = ventana({
      titulo: '¿Olvidó su contraseña?',
      clase: 'angosto',
      sinPreguntar: true,
      cuerpo: `<p><b>Si usted no es el administrador:</b> pídale que le asigne una contraseña temporal en Configuración › Usuarios.</p>
        ${
          PUBLICO.hayRecuperacion
            ? `<p><b>Si es el administrador:</b> use el código de recuperación que recibió al crear la instalación.</p>
          <div class="form" id="fRecuperar">
            <label class="f full">Usuario del administrador<input name="usuario" autocomplete="username" value="${esc(pref.get('ultimoUsuario', ''))}"></label>
            <label class="f full">Código de recuperación<input name="codigo" autocomplete="off" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX" class="cufe"></label>
            <label class="f">Contraseña nueva<input name="c1" type="password" autocomplete="new-password"></label>
            <label class="f">Repítala<input name="c2" type="password" autocomplete="new-password"></label>
          </div><div id="recMsg"></div><button class="btn pri" id="recuperar" style="margin-top:10px">Restablecer contraseña</button>`
            : `<div class="aviso warn">Esta instalación se creó sin código de recuperación.</div>`
        }
        ${
          local
            ? `<hr class="linea">
          <p><b>Empezar de cero en este equipo.</b> Si nadie puede ingresar, ARKEN PAY puede iniciar una instalación nueva. Los datos actuales no se borran: quedan archivados en la carpeta de la app${PUBLICO.facturas ? `, incluidas <b>${PUBLICO.facturas} factura(s)</b> registradas` : ''}.</p>
          <label class="f">Para confirmar, escriba EMPEZAR DE CERO<input id="confirmaCero" autocomplete="off"></label>
          <button class="btn peligro" id="empezarCero" style="margin-top:10px">Archivar y empezar de cero</button>`
            : !PUBLICO.hayRecuperacion
              ? '<p>Los datos están en la nube y los comparten otros equipos. Si otro usuario es administrador, él puede asignarle una contraseña temporal. Si no, quien administra la base de datos en Supabase debe ayudarle.</p>'
              : ''
        }`,
      pie: '<button class="btn" data-cerrar>Cerrar</button>',
    });
    if ($('#recuperar', m))
      $('#recuperar', m).onclick = (ev) =>
        accion(ev.target, async () => {
          const d = leerForm($('#fRecuperar', m));
          if (d.c1 !== d.c2) throw new Error('Las contraseñas no coinciden.');
          N.validarClaveNueva(d.c1);
          let r;
          try {
            r = await llamar('pay:recuperar', { usuario: d.usuario, codigo: d.codigo, clave: d.c1 });
          } catch (e) {
            $('#recMsg', m).innerHTML = `<div class="aviso bad">${esc(e.message)}</div>`;
            return;
          }
          m.cerrar();
          aviso('Contraseña restablecida. El código usado ya no sirve: guarde el nuevo.');
          await mostrarCodigo(r.codigo, true);
          pref.set('ultimoUsuario', d.usuario.toLowerCase());
          pantallaIngreso();
        });
    if ($('#empezarCero', m))
      $('#empezarCero', m).onclick = (ev) =>
        accion(ev.target, async () => {
          if ($('#confirmaCero', m).value.trim().toUpperCase() !== 'EMPEZAR DE CERO') throw new Error('Escriba EMPEZAR DE CERO para confirmar.');
          await llamar('pay:local:archivar');
          m.cerrar();
          aviso('Datos anteriores archivados. Cree el administrador de la instalación nueva.');
          arrancar();
        });
  }

  function cambiarClave(obligatorio) {
    const m = ventana({
      titulo: obligatorio ? 'Defina su contraseña' : 'Cambiar contraseña',
      clase: 'angosto',
      sinPreguntar: true,
      cuerpo: `${obligatorio ? '<div class="aviso info">El administrador le asignó una contraseña temporal. Defina la suya.</div>' : ''}<div class="form">${obligatorio ? '' : '<label class="f full">Contraseña actual<input name="actual" type="password" autocomplete="current-password"></label>'}<label class="f full">Contraseña nueva<input name="c1" type="password" autocomplete="new-password"><span class="ayuda">Mínimo 10 caracteres, con letras y números.</span></label><label class="f full">Repítala<input name="c2" type="password" autocomplete="new-password"></label></div>`,
      pie: `<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>`,
      alCerrar: () => obligatorio && pantallaIngreso(),
    });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (d.c1 !== d.c2) throw new Error('Las contraseñas no coinciden.');
        await emitir('usuario.clave_cambiada', { id: USUARIO, clave: d.c1, claveActual: d.actual });
        m.cerrar();
        aviso('Contraseña actualizada.');
        if (obligatorio) entrar();
      });
  }

  /** Elegir, revisar y aplicar una copia de seguridad. */
  async function restaurarCopia() {
    const c = await llamar('pay:copia:elegir');
    if (!c) return;
    const ok = await confirmar(
      'Restaurar la copia',
      `<b>${esc(c.archivo)}</b> pasó la verificación.<br>Tiene ${c.registros} registros hasta el ${esc(new Date(c.hasta).toLocaleString('es-CO', { timeZone: 'America/Bogota' }))}, ${plural(c.facturas, 'factura', 'facturas')} y ${c.documentos ?? 0} soporte(s)${c.empresas.length ? ` de ${esc(c.empresas.join(', '))}` : ''}.<br><br>${CONEXION.modo === 'nube' ? 'En la nube solo se restaura en una base vacía.' : 'Reemplaza lo que hay hoy en este equipo. Lo actual no se borra: queda archivado al lado.'} Después se ingresa con los usuarios y contraseñas de la copia.`,
      'Restaurar',
    );
    if (!ok) return;
    const r = await llamar('pay:copia:restaurar');
    await arrancar();
    // Después de volver a pintar: si no, el aviso se borra con la pantalla anterior
    aviso(r.sinDocumentos ? `Registros restaurados, pero no todos los soportes: ${r.sinDocumentos}` : `Copia restaurada: ${r.eventos} registros y ${r.documentos} soportes.`, !!r.sinDocumentos);
  }

  /* ═══════════ Estructura principal ═══════════ */
  const VISTAS = [
    ['tablero', 'Tablero'],
    ['facturas', 'Facturas'],
    ['recaudos', 'Recaudos'],
    ['cartera', 'Cartera'],
    ['proyectos', 'Proyectos'],
    ['clientes', 'Clientes'],
    ['retenciones', 'Retenciones'],
    ['conciliacion', 'Conciliación'],
    ['reportes', 'Reportes'],
    ['bitacora', 'Bitácora'],
    ['configuracion', 'Configuración'],
  ];

  function entrar() {
    EMPRESA = pref.get('empresa', '');
    if (!E.empresas[EMPRESA]) EMPRESA = '';
    document.body.innerHTML = `
      <header class="topbar">
        <div class="brand"><img class="brand-mark" src="${LOGO}" alt="ARKEN"><div><div class="brand-name">ARKEN</div><div class="brand-sub">Pay</div></div></div>
        <div class="top-div"></div>
        <div class="top-ctx"><span class="lab">Empresa</span><span class="val" id="topEmpresa"></span></div>
        <div class="top-acc"><span class="pill" id="topCx"></span><span class="pill" id="topUsuario"></span>
          <button class="btn peq" id="btnTema" title="Tema claro u oscuro" aria-label="Tema claro u oscuro">◐</button>
          <button class="btn peq" id="btnClave">Contraseña</button>
          <button class="btn peq" id="btnSalir">Salir</button></div>
      </header>
      <div class="ledger" id="ledger"></div>
      <div class="shell"><nav class="rail" aria-label="Secciones"><div class="rail-head"><div class="eyebrow">Control de cartera</div></div><div class="rail-list" id="rail"></div><div class="rail-foot" id="railFoot"></div></nav><main class="stage" id="stage"></main></div>`;
    $('#btnSalir').onclick = arrancar;
    $('#btnClave').onclick = () => cambiarClave(false);
    $('#btnTema').onclick = () => {
      const t = document.documentElement.dataset.tema === 'oscuro' ? 'claro' : 'oscuro';
      document.documentElement.dataset.tema = t;
      pref.set('tema', t);
    };
    VISTA = pref.get('vista', 'tablero');
    ultimaActividad = Date.now();
    render();
    clearInterval(sondeo);
    sondeo = setInterval(sondear, 20000);
    ArkoPanel.montar(puenteArko());
  }

  /** Cada 20 segundos: trae lo de los demás y bloquea la pantalla si nadie está usando el programa. */
  async function sondear() {
    if (!USUARIO || bloqueo) return;
    if (Date.now() - ultimaActividad > QUIETO) return bloquear();
    try {
      const hubo = await sincronizar();
      // Con una ventana abierta o un campo a medio escribir no se redibuja debajo
      if (hubo && !$('.velo') && !(document.activeElement && document.activeElement.closest('#stage input, #stage select'))) render();
      else if (hubo) pintarMarco();
    } catch (e) {
      if (['ingreso', 'bloqueada'].includes(e.codigo)) return bloquear();
      SIN_CONEXION = e.message;
      pintarMarco();
    }
  }

  /** Lo que ARKO puede usar de la aplicación: el mismo estado, el mismo emitir() y las mismas ventanas. */
  function puenteArko() {
    const quien = USUARIO;
    const ventanas = { factura: detalleFactura, cliente: formCliente, proyecto: formProyecto, estadoCuenta, recaudo: detalleRecaudo, nuevaFactura: (x) => formFactura(x), uvt: (anio) => formUvt(anio), usuario: (id) => formUsuario(id) };
    return {
      estado: () => E,
      usuario: () => E.usuarios[quien],
      empresa: () => EMPRESA,
      hoy,
      emitir: (tipo, datos) => {
        if (USUARIO !== quien) throw new Error('La sesión cambió.');
        return emitir(tipo, datos);
      },
      leerXml: (t) => X.leer(t),
      leerExtracto,
      guardarDocumento: async (archivo) => (await guardarDocumento(archivo)).hash,
      memoria: { get: (k, d) => pref.get('arko-' + k, d), set: (k, v) => pref.set('arko-' + k, v) },
      app: {
        ir,
        abrir: (k, id) => ventanas[k](id),
        exportar,
        reporte: (k = 'libro', desde, hasta, formato = 'xlsx') => exportarInforme(INFORMES[k].hacer({ desde: desde || '2000-01-01', hasta: hasta || hoy() }), formato),
        verificar: async () => llamarConClave('pay:verificar'),
        refrescar: render,
      },
    };
  }

  function pintarMarco() {
    const u = yo();
    const empresas = Object.values(E.empresas);
    if (empresas.length > 1) {
      if (EMPRESA && !E.empresas[EMPRESA]) EMPRESA = '';
      $('#topEmpresa').innerHTML = `<select id="selEmpresa" aria-label="Empresa que se está viendo">${opciones(empresas.map((x) => [x.id, x.razonSocial]), EMPRESA, 'Todas las empresas')}</select>`;
      $('#selEmpresa').onchange = (ev) => {
        EMPRESA = ev.target.value;
        pref.set('empresa', EMPRESA);
        render();
      };
    } else $('#topEmpresa').textContent = empresas.length ? empresas[0].razonSocial : 'Sin empresa configurada';
    $('#topUsuario').textContent = `${u.nombre} · ${u.roles.map((r) => N.ROLES[r].split(' ')[0]).join(', ')}`;
    const cx = $('#topCx');
    cx.textContent = SIN_CONEXION ? 'Sin conexión' : CONEXION.modo === 'nube' ? 'Nube' : CONEXION.modo === 'local' ? 'Solo este equipo' : 'Demostración';
    cx.className = 'pill ' + (SIN_CONEXION ? 'warn' : 'ok');
    cx.title = SIN_CONEXION ? String(SIN_CONEXION) : CONEXION.ubicacion || '';
    // Cinta: año en curso
    const anio = hoy().slice(0, 4);
    const r = N.resumenGeneral(E, { desde: anio + '-01-01', hasta: anio + '-12-31', hoy: hoy(), ...filtroEmp() });
    const pctVencido = r.porCobrar ? r.vencido / r.porCobrar : 0;
    $('#ledger').innerHTML = `
      <div class="ledger-cell" title="Facturas menos notas crédito más notas débito, con IVA"><span class="lab">Facturado neto ${anio}</span><span class="val">${$p(r.facturadoNeto)}</span></div>
      <div class="ledger-cell" title="Todo lo que entró al banco: pagos de facturas, anticipos y saldos a favor"><span class="lab">Recibido ${anio}</span><span class="val">${$p(r.recibido)}</span></div>
      <div class="ledger-cell"><span class="lab">Retenciones ${anio}</span><span class="val">${$p(r.retenido)}</span></div>
      <div class="ledger-cell ${r.vencido ? 'alerta' : ''}"><span class="lab">Vencido</span><span class="val">${$p(r.vencido)}</span></div>
      <div class="ledger-cell grow"><span class="lab">Cartera vencida sobre el total · ${(pctVencido * 100).toFixed(0)} %</span><div class="ledger-bar"><i style="width:${Math.min(100, pctVencido * 100).toFixed(1)}%"></i></div></div>
      <div class="ledger-cell total"><span class="lab">Por cobrar</span><span class="val">${$p(r.porCobrar)}</span></div>`;
    const vencidas = Object.values(E.facturas).filter((f) => deEmpresa(f) && N.vencidoDe(f, hoy()) > 0 && !f.anulada).length;
    const pendCert = certificadosPendientes().length;
    const globo = { cartera: vencidas, retenciones: pendCert, bitacora: E.cuarentena.length };
    $('#rail').innerHTML = VISTAS.map(
      ([k, t], i) =>
        `<button class="nav-item ${k === VISTA ? 'active' : ''}" ${k === VISTA ? 'aria-current="page"' : ''} data-vista="${k}"><span class="nav-n">${String(i + 1).padStart(2, '0')}</span><span class="nav-t">${t}</span>${globo[k] ? `<span class="nav-badge">${globo[k]}</span>` : ''}</button>`,
    ).join('');
    $$('#rail [data-vista]').forEach((b) => (b.onclick = () => ir(b.dataset.vista)));
    $('#railFoot').innerHTML = `<span>${E.seq} registros en la bitácora</span><span class="cufe">${esc(E.ultimoHash.slice(0, 16))}…</span>`;
  }

  const certificadosPendientes = () => N.retencionesPendientesCertificado(E).filter((x) => deEmpresa(E.recaudos[x.recaudoId]));

  function ir(v) {
    VISTA = v;
    pref.set('vista', v);
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    if (!USUARIO) return;
    if (!yo() || !yo().activo) return arrancar(); // un administrador lo desactivó
    pintarMarco();
    const st = $('#stage');
    try {
      st.innerHTML = '';
      (PANTALLAS[VISTA] || PANTALLAS.tablero)(st);
      st.insertAdjacentHTML('afterbegin', avisosGenerales());
      enlazarAvisos(st);
    } catch (e) {
      st.innerHTML = `<div class="aviso bad">${esc(e.message)}</div>`;
      console.error(e);
    }
  }

  /** Lo que todos deben ver en cualquier pantalla: algo impide registrar o los datos fueron tocados. */
  function avisosGenerales() {
    const a = [];
    if (E.requiereActualizar) a.push(['bad', 'Otro equipo ya usa una versión más nueva de ARKEN PAY. Este equipo queda <b>solo para consulta</b> hasta que lo actualice.']);
    if (AVISOS.cambioExterno) a.push(['bad', `${esc(AVISOS.cambioExterno)} Compare con la última copia de seguridad antes de seguir.${tieneRol('administrador') ? ' <button class="btn peq" data-aceptar-cambio>Ya lo revisé: seguir con estos datos</button>' : ' Avise al administrador.'}`]);
    if ((AVISOS.alterados || []).length) a.push(['bad', `${AVISOS.alterados.length === 1 ? 'Un registro fue cambiado' : `${AVISOS.alterados.length} registros fueron cambiados`} por fuera del programa (${AVISOS.alterados.slice(0, 5).map((x) => '#' + x).join(', ')}) y no se ${AVISOS.alterados.length === 1 ? 'tuvo' : 'tuvieron'} en cuenta. <a href="#" data-ir="bitacora">Ver en la Bitácora</a>.`]);
    if (SIN_CONEXION) a.push(['warn', 'Sin conexión con la nube: se muestran los datos guardados en este equipo. No se pueden registrar cambios hasta reconectar.']);
    if (AVISOS.esquemaViejo && tieneRol('administrador')) a.push(['warn', 'La base de datos en la nube tiene la versión anterior: funciona, pero la base todavía no verifica contraseñas ni roles. Ejecute en Supabase el archivo <b>esquema.sql</b> de esta versión (guía de instalación, paso 2).']);
    return a.map(([c, t]) => `<div class="aviso ${c}" role="alert">${t}</div>`).join('');
  }

  function enlazarAvisos(st) {
    $$('[data-ir]', st).forEach((a) => (a.onclick = (e) => (e.preventDefault(), ir(a.dataset.ir))));
    $$('[data-uvt]', st).forEach((b) => (b.onclick = () => formUvt(Number(b.dataset.uvt))));
    $$('[data-aceptar-cambio]', st).forEach(
      (b) =>
        (b.onclick = () =>
          accion(b, async () => {
            if (!(await confirmar('Seguir con estos datos', 'Confirma que revisó la diferencia. El aviso no volverá a salir por este cambio.', 'Seguir'))) return;
            await llamarConClave('pay:aceptarCambio');
            await sincronizar();
            render();
          })),
    );
  }

  const cabeza = (titulo, sub, botones = '') => `<div class="page-head"><div><div class="eyebrow">ARKEN PAY</div><h1>${esc(titulo)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="acciones">${botones}</div></div>`;
  const listo = () => {
    const faltan = [];
    if (!Object.keys(E.empresas).length) faltan.push('la empresa emisora');
    if (!Object.keys(E.resoluciones).length) faltan.push('la resolución de facturación');
    return faltan;
  };

  /* ═══════════ Pantallas ═══════════ */
  const PANTALLAS = {};
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

  const estadoRecaudo = (r) => (r.reversado ? '<span class="tag bad">Reversado</span>' : r.conciliado ? '<span class="tag ok">Conciliado</span>' : r.valor > 0 ? '<span class="tag warn">Por conciliar</span>' : '<span class="tag info">Solo retenciones</span>');

  const totalRet = (r) => r.retenciones.filter((x) => !x.porNota).reduce((s, x) => s + x.valor, 0);

  const itemNuevo = () => ({ descripcion: '', cantidadMil: 1000, valorUnitario: 0, descuento: 0, ivaPpm: 190000, ivaTipo: 'gravado' });

  const clientesActivos = () => ordenados(E.clientes, 'razonSocial').filter((c) => c.activo).map((c) => [c.id, c.razonSocial]);

  const conceptosLista = (fecha) => N.conceptosVigentes(E, fecha || hoy()).map((c) => [c.codigo, `${c.nombre} · ${N.formatoTarifa(c.ppm)}`]);

  PANTALLAS.tablero = (st) => {
    const h = hoy();
    const anio = h.slice(0, 4);
    const fe = filtroEmp();
    const r = N.resumenGeneral(E, { desde: anio + '-01-01', hasta: h, hoy: h, ...fe });
    const mes = N.resumenGeneral(E, { desde: h.slice(0, 8) + '01', hasta: h, hoy: h, ...fe });
    const prox = N.vencimientosProximos(E, h, 15, fe);
    const cart = N.carteraPorEdades(E, h, fe);
    const num = N.controlNumeracion(E, h, fe).flatMap((x) => x.alertas);
    const plazo = N.alertasPlazoLegal(E, h).filter((x) => deEmpresa(E.facturas[x.facturaId]));
    const faltan = listo();
    const puedeParam = tieneRol('administrador', 'aprobador');
    st.innerHTML =
      cabeza('Tablero', `Corte al ${h}${EMPRESA ? ` · ${esc(nombreEmpresa(EMPRESA))}` : ''}`) +
      (faltan.length ? `<div class="aviso warn">Para registrar facturas falta configurar ${faltan.join(' y ')}. ${tieneRol('administrador') ? '<a href="#" data-ir="configuracion">Ir a Configuración</a>' : 'Pídaselo al administrador.'}</div>` : '') +
      (tieneRol('administrador') && !E.recuperacion ? `<div class="aviso warn">No hay código de recuperación: si olvida su contraseña de administrador no podrá recuperarla. <a href="#" data-ir="configuracion">Generarlo en Configuración</a>.</div>` : '') +
      N.alertasDatos(E, h)
        .filter((a) => a.clase !== 'roles' || tieneRol('administrador', 'aprobador'))
        .map((a) => `<div class="aviso ${a.nivel === 'malo' ? 'bad' : 'warn'}">${esc(a.texto)}${a.clase === 'uvt' && puedeParam ? ` <button class="btn peq" data-uvt="${a.anio}">Registrar la UVT ${a.anio}</button>` : ''}${a.clase === 'cuarentena' ? ' <a href="#" data-ir="bitacora">Ir a la Bitácora</a>' : ''}</div>`)
        .join('') +
      num.map((a) => `<div class="aviso warn">${esc(a)}</div>`).join('') +
      (plazo.length ? `<div class="aviso info">${plazo.length === 1 ? '1 factura a una gran empresa supera' : `${plazo.length} facturas a grandes empresas superan`} 60 días sin pago total (Ley 2024 de 2020, plazos justos a mipymes).</div>` : '') +
      `<div class="grid g4">
        ${kpi('Facturado este mes', $p(mes.facturadoNeto), `${plural(mes.facturas, 'factura', 'facturas')}${mes.notasCredito ? `, menos ${$p(mes.notasCredito)} en notas` : ''}`)}
        ${kpi('Recibido este mes', $p(mes.recibido), `más ${$p(mes.retenido)} en retenciones`)}
        ${kpi('Cartera total', $p(r.porCobrar), `${$p(r.vencido)} vencida`)}
        ${kpi('Días promedio de cobro', r.dso === null ? '—' : r.dso + ' días', 'Cartera sobre ventas de los últimos 90 días')}
      </div>
      <div class="grid g2">
        <div class="card"><div class="card-head"><h2>Cartera por edades</h2><button class="btn peq" data-ir="cartera">Ver detalle</button></div><div class="card-body">${barrasEdades(cart)}</div></div>
        <div class="card"><div class="card-head"><h2>Vencen en los próximos 15 días</h2></div><div class="card-body flush">${
          prox.length
            ? `<table class="t"><thead><tr><th>Factura</th><th>Cliente</th><th>Vence</th><th class="right">Saldo</th></tr></thead><tbody>${prox
                .slice(0, 12)
                .map((f) => `<tr class="click" data-factura="${f.id}"><td>${esc(f.consecutivo)}</td><td>${esc(nombreCliente(f.clienteId))}</td><td class="nowrap">${f.fechaVencimiento}</td><td class="right num">${$p(N.totalesFactura(f).saldoExigible)}</td></tr>`)
                .join('')}</tbody>${prox.length > 12 ? `<tfoot><tr><td colspan="4">y ${prox.length - 12} más</td></tr></tfoot>` : ''}</table>`
            : '<div class="vacio">Nada vence en los próximos 15 días.</div>'
        }</div></div>
      </div>
      <div class="card"><div class="card-head"><h2>Clientes con mayor saldo vencido</h2></div><div class="card-body flush">${tablaTopVencidos(cart)}</div></div>`;
    enlazar(st);
  };

  const kpi = (lab, val, det) => `<div class="card kpi"><div class="lab">${lab}</div><div class="val">${val}</div><div class="det">${det}</div></div>`;
  function barrasEdades(cart) {
    const max = Math.max(1, ...N.TRAMOS.map((t) => cart.totales[t.clave]));
    return `<table class="t"><tbody>${N.TRAMOS.map(
      (t) => `<tr><td style="width:120px">${t.nombre}</td><td><div class="barra"><i style="width:${((cart.totales[t.clave] / max) * 100).toFixed(1)}%;${t.clave === 'por_vencer' ? '' : 'background:var(--bad)'}"></i></div></td><td class="right num" style="width:150px">${$p(cart.totales[t.clave])}</td></tr>`,
    ).join('')}</tbody><tfoot><tr><td>Total</td><td></td><td class="right num">${$p(cart.totales.total)}</td></tr></tfoot></table>`;
  }

  function tablaTopVencidos(cart) {
    const filas = cart.filas.filter((f) => f.vencido > 0).sort((a, b) => b.vencido - a.vencido).slice(0, 10);
    if (!filas.length) return '<div class="vacio">No hay cartera vencida.</div>';
    return `<table class="t"><thead><tr><th>Cliente</th><th class="right">Vencido</th><th class="right">Más de 90 días</th><th class="right">Saldo total</th></tr></thead><tbody>${filas
      .map((f) => `<tr class="click" data-cliente="${f.clienteId}"><td>${esc(nombreCliente(f.clienteId))}</td><td class="right num">${$p(f.vencido)}</td><td class="right num">${$p(f.d91_180 + f.d181_360 + f.mas_360)}</td><td class="right num">${$p(f.total)}</td></tr>`)
      .join('')}</tbody></table>`;
  }

  function enlazar(raiz) {
    const abrir = (atr, fn) =>
      $$(`[data-${atr}]`, raiz).forEach((a) => {
        a.onclick = (e) => {
          e.preventDefault();
          fn(a.dataset[atr]);
        };
        // Las filas también se abren con el teclado
        if (a.tagName === 'TR') {
          a.tabIndex = 0;
          a.onkeydown = (e) => e.key === 'Enter' && e.target === a && fn(a.dataset[atr]);
        }
      });
    abrir('ir', ir);
    abrir('factura', detalleFactura);
    abrir('cliente', (id) => estadoCuenta(id));
    abrir('proyecto', formProyecto);
    abrir('recaudo', detalleRecaudo);
  }

  /* ─────────── Facturas ─────────── */
  PANTALLAS.facturas = (st) => {
    const fil = { texto: '', estado: '', cliente: '', proyecto: '', desde: '', hasta: '', ...pref.get('filtroFacturas', {}) };
    const puedeReg = tieneRol('facturacion');
    st.innerHTML =
      cabeza('Facturas', 'Facturas electrónicas emitidas por el proveedor tecnológico y registradas aquí. No se borran ni se editan: se ajustan con notas, y un registro mal digitado se anula y se vuelve a registrar.', puedeReg ? '<button class="btn pri" id="nuevaFactura">Registrar factura</button><button class="btn" id="nuevaNota">Registrar nota</button>' : '') +
      `<div class="filtros">
        <label class="f">Buscar<input id="fTexto" value="${esc(fil.texto)}" placeholder="Número, cliente, CUFE…"></label>
        <label class="f">Estado<select id="fEstado">${opciones(Object.entries(N.NOMBRE_ESTADO), fil.estado, 'Todos')}</select></label>
        <label class="f">Cliente<select id="fCliente">${opciones(ordenados(E.clientes, 'razonSocial').map((c) => [c.id, c.razonSocial]), fil.cliente, 'Todos')}</select></label>
        <label class="f">Proyecto<select id="fProyecto">${opciones(ordenados(E.proyectos, 'codigo').map((p) => [p.id, p.codigo + ' · ' + p.nombre]), fil.proyecto, 'Todos')}</select></label>
        <label class="f corta">Emitida desde<input type="date" id="fDesde" value="${esc(fil.desde)}"></label>
        <label class="f corta">hasta<input type="date" id="fHasta" value="${esc(fil.hasta)}"></label>
        <button class="btn" id="fLimpiar">Quitar filtros</button>
        ${botonesInforme('fExp')}
      </div><div class="card"><div class="card-body flush" id="tablaFacturas"></div></div>`;
    const leer = () => ({ texto: $('#fTexto').value.trim(), estado: $('#fEstado').value, cliente: $('#fCliente').value, proyecto: $('#fProyecto').value, desde: $('#fDesde').value, hasta: $('#fHasta').value });
    const pintar = () => {
      const f = leer();
      pref.set('filtroFacturas', f);
      const lista = filtrarFacturas(f);
      const vale = lista.filter((x) => !x.descartada);
      const suma = (fn) => vale.reduce((s, x) => s + fn(x), 0);
      const h = hoy();
      tablaLarga($('#tablaFacturas'), {
        lista,
        vacio: Object.keys(E.facturas).length ? 'No hay facturas con esos filtros.' : 'Aún no hay facturas registradas.',
        cabecera: '<th>Factura</th><th>Emisión</th><th>Vence</th><th>Cliente</th><th>Proyecto</th><th class="right">Total</th><th class="right">Saldo</th><th>Estado</th>',
        fila: (x) => {
          const t = N.totalesFactura(x);
          const dias = !x.anulada && !x.descartada && N.vencidoDe(x, h) > 0 ? N.diasEntre(x.fechaVencimiento, h) : 0;
          return `<tr class="click ${x.descartada ? 'tachada' : ''}" data-factura="${x.id}"><td class="nowrap"><b>${esc(x.consecutivo)}</b></td><td class="nowrap">${x.fechaEmision}</td><td class="nowrap">${x.fechaVencimiento}${dias > 0 ? `<div class="small malo">hace ${dias} días</div>` : ''}</td><td>${esc(nombreCliente(x.clienteId))}</td><td class="nowrap">${esc(codProyecto(x.proyectoId))}</td><td class="right num">${$p(x.total)}</td><td class="right num">${x.descartada ? '—' : $p(t.saldo)}</td><td>${tagEstado(x)}</td></tr>`;
        },
        pie: `<td colspan="5">${plural(vale.length, 'factura', 'facturas')}</td><td class="right num">${$p(suma((x) => x.total))}</td><td class="right num">${$p(suma((x) => Math.max(0, N.totalesFactura(x).saldo)))}</td><td></td>`,
      });
    };
    let espera = null;
    $('#fTexto').oninput = () => {
      clearTimeout(espera);
      espera = setTimeout(pintar, 150);
    };
    ['#fEstado', '#fCliente', '#fProyecto', '#fDesde', '#fHasta'].forEach((s) => ($(s).onchange = pintar));
    $('#fLimpiar').onclick = () => {
      pref.set('filtroFacturas', {});
      render();
    };
    pintar();
    if ($('#nuevaFactura')) $('#nuevaFactura').onclick = () => formFactura();
    if ($('#nuevaNota')) $('#nuevaNota').onclick = () => formNota();
    enlazarInforme('fExp', () => INFORMES.libro.hacer({}, filtrarFacturas(leer()).filter((x) => !x.descartada).reverse()));
  };

  const ordenados = (o, k) => Object.values(o).sort((a, b) => a[k].localeCompare(b[k], 'es', { numeric: true }));
  function filtrarFacturas(f) {
    const h = hoy();
    const palabras = N.normalizar(f.texto || '').split(' ').filter(Boolean);
    const todas = f.estado === 'descartada' ? Object.values(E.facturasDescartadas) : Object.values(E.facturas);
    return todas
      .filter((x) => deEmpresa(x) && (!f.cliente || x.clienteId === f.cliente) && (!f.proyecto || x.proyectoId === f.proyecto))
      .filter((x) => (!f.desde || x.fechaEmision >= f.desde) && (!f.hasta || x.fechaEmision <= f.hasta))
      .filter((x) => !f.estado || N.estadoFactura(x, h) === f.estado)
      .filter((x) => {
        const t = N.normalizar([x.consecutivo, x.cufe, nombreCliente(x.clienteId), codProyecto(x.proyectoId), x.ordenCompra].join(' '));
        return palabras.every((p) => t.includes(p));
      })
      .sort((a, b) => (a.fechaEmision < b.fechaEmision ? 1 : a.fechaEmision > b.fechaEmision ? -1 : b.numero - a.numero));
  }

  /**
   * Formulario de registro de factura: manual o desde el XML de la DIAN.
   * «previa» la trae ya diligenciada: para volver a registrar bien una cuyo registro se anuló.
   */
  function formFactura(previa) {
    const faltan = listo();
    if (faltan.length) return aviso('Antes de registrar facturas, el administrador debe configurar ' + faltan.join(' y ') + '.', true);
    if (previa && previa.descartada === undefined) previa = null;
    const empresas = Object.values(E.empresas).filter((x) => x.activa);
    const conItems = previa && (previa.moneda === 'COP' || previa.sinConvertir);
    let items = conItems ? previa.lineas.map(({ neto, bruto, iva, ...it }) => ({ ...it, baseIva: it.ivaTipo !== 'gravado' || it.baseIva === neto ? undefined : it.baseIva })) : [itemNuevo()];
    let xml = null; // lo leído del XML
    let doc = null; // lo que se registra a partir del XML, en pesos
    let adjuntos = previa ? (previa.adjuntos || []).filter((a) => a.hash !== previa.xmlHash).map(({ hash, nombre, tipo }) => ({ hash, nombre, tipo })) : [];
    let xmlHash = '';
    let vencePuesto = !!previa; // si la persona ya definió el vencimiento, no se cambia solo
    const v = (k, d = '') => esc(previa ? (previa[k] ?? d) : d);
    const m = ventana({
      titulo: previa ? `Registrar de nuevo la factura ${previa.consecutivo}` : 'Registrar factura',
      clase: 'ancho',
      cuerpo: `
        <div class="aviso info">${previa ? `Corrija lo que estaba mal (${esc(previa.descartada.motivo)}) y regístrela otra vez. ` : ''}Cargue el XML que entrega su proveedor tecnológico (AttachedDocument o Invoice): ARKEN PAY lee el número, el CUFE, el cliente, los ítems y los totales. También puede digitarla.</div>
        <div class="acciones" style="margin-bottom:14px"><label class="btn oro">Cargar XML de la DIAN<input type="file" accept=".xml,application/xml,text/xml" id="xmlArchivo" hidden></label><label class="btn">Adjuntar PDF u otros soportes<input type="file" id="adjArchivo" multiple hidden></label><span id="adjLista" class="muted small">${esc(adjuntos.map((a) => a.nombre).join(', '))}</span></div>
        <div id="xmlMsg"></div>
        <div class="form">
          <label class="f">Empresa emisora<select name="empresaId">${opciones(empresas.map((x) => [x.id, x.razonSocial]), previa ? previa.empresaId : EMPRESA || (empresas[0] && empresas[0].id))}</select></label>
          <label class="f">Resolución<select name="resolucionId"></select></label>
          <label class="f">Prefijo<input name="prefijo" maxlength="4" value="${v('prefijo')}"></label>
          <label class="f">Número<input name="numero" inputmode="numeric" value="${v('numero')}"><span class="ayuda" id="numAyuda"></span></label>
          <label class="f full">CUFE<input name="cufe" class="cufe" maxlength="96" placeholder="96 caracteres" value="${v('cufe')}"></label>
          <label class="f">Cliente<select name="clienteId">${opciones(clientesActivos(), previa ? previa.clienteId : '', 'Seleccione…')}</select></label>
          <label class="f">Proyecto<select name="proyectoId"></select></label>
          <label class="f">Fecha de emisión<input name="fechaEmision" type="date" max="${hoy()}" value="${v('fechaEmision', hoy())}"></label>
          <label class="f">Fecha de vencimiento<input name="fechaVencimiento" type="date" value="${v('fechaVencimiento')}"></label>
          <label class="f">Forma de pago<select name="formaPago">${opciones([['credito', 'Crédito'], ['contado', 'Contado']], previa ? previa.formaPago : 'credito')}</select></label>
          <label class="f">Orden de compra / contrato<input name="ordenCompra" value="${v('ordenCompra')}"></label>
          <label class="f">Moneda<select name="moneda">${opciones([['COP', 'Pesos colombianos'], ['USD', 'Dólares (USD)'], ['EUR', 'Euros (EUR)']], conItems ? previa.moneda : 'COP')}</select></label>
          <label class="f hide" id="fTrm">TRM de la factura<input name="trm" inputmode="decimal" placeholder="ej. 3.950,25"><span class="ayuda">Se registra en pesos con esta tasa. Digite los ítems en la moneda de la factura.</span></label>
        </div>
        <h3 style="margin:18px 0 8px">Ítems</h3>
        <div class="card"><div class="card-body flush" id="itemsTabla"></div></div>
        <details class="ajustes" id="ajustes"><summary>Otros impuestos, cargos o descuento sobre el total</summary><div class="form" style="margin-top:8px">
          <label class="f">Otros impuestos (consumo, etc.)<input class="num" name="aj_otrosImpuestos" value="0"></label>
          <label class="f">Cargos (fletes, etc.)<input class="num" name="aj_cargos" value="0"></label>
          <label class="f">Descuento global<input class="num" name="aj_descuentos" value="0"></label></div></details>
        <div class="grid g2">
          <div>
            <h3 style="margin:6px 0 8px">Retenciones que practicará el cliente <span class="ayuda">(estimadas; las definitivas se registran con el pago)</span></h3>
            <div class="form"><label class="f">Concepto de retención en la fuente<select name="concepto">${opciones(conceptosLista(), '', 'No aplica')}</select></label><label class="f">&nbsp;<button class="btn" id="sugerirRet" type="button">Calcular retenciones</button></label></div>
            <div id="retMsg"></div>
            <div id="retTabla" style="margin-top:10px"></div>
            <div class="form" style="margin-top:10px">
              <label class="f">Amortización de anticipo<input name="amortizacion" class="num" value="${enCampo(previa ? previa.amortizacionAnticipo : 0)}"><span class="ayuda" id="antDisp"></span></label>
              <label class="f">Retención de garantía<input name="garantia" class="num" value="${enCampo(previa ? previa.retencionGarantia : 0)}"></label>
              <label class="f">Desde cuándo se cobra la garantía<input name="fechaLiberacionGarantia" type="date" value="${v('fechaLiberacionGarantia')}"><span class="ayuda">Si aún no se sabe, déjela vacía: no contará como vencida.</span></label>
            </div>
          </div>
          <div><div class="card"><div class="card-body" id="resumenFactura"></div></div></div>
        </div>
        <label class="f">Observaciones<textarea name="observaciones" rows="2">${v('observaciones')}</textarea></label>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Registrar factura</button>',
    });
    let retenciones = conItems && previa.moneda === 'COP' ? previa.retencionesEsperadas.map((r) => ({ ...r })) : [];
    const f = (n) => m.querySelector(`[name=${n}]`);
    const actualizarResoluciones = () => {
      const rs = Object.values(E.resoluciones).filter((r) => r.empresaId === f('empresaId').value);
      f('resolucionId').innerHTML = opciones(rs.map((r) => [r.id, `${r.numero} · ${r.prefijo || 'sin prefijo'} ${r.desde}–${r.hasta}`]), rs[0] && rs[0].id, rs.length ? undefined : 'La empresa no tiene resolución');
      elegirResolucion();
    };
    const elegirResolucion = () => {
      const pre = f('prefijo').value.toUpperCase();
      const num = Number(f('numero').value);
      const r = Object.values(E.resoluciones).find((x) => x.empresaId === f('empresaId').value && x.prefijo === pre && num >= x.desde && num <= x.hasta);
      if (r) f('resolucionId').value = r.id;
      else if (!pre && f('resolucionId').value) f('prefijo').value = E.resoluciones[f('resolucionId').value].prefijo;
      ayudaNumero();
    };
    const ayudaNumero = () => {
      const c = N.controlNumeracion(E, hoy()).find((x) => x.resolucionId === f('resolucionId').value);
      $('#numAyuda', m).textContent = c && !xml ? (c.ultimo ? `Última registrada: ${c.prefijo}${c.ultimo}` : `Empieza en ${c.desde}`) : '';
    };
    f('resolucionId').onchange = () => {
      f('prefijo').value = (E.resoluciones[f('resolucionId').value] || { prefijo: '' }).prefijo;
      ayudaNumero();
    };
    const ponerVencimiento = () => {
      const cli = E.clientes[f('clienteId').value];
      if (vencePuesto || !N.esFecha(f('fechaEmision').value)) return;
      f('fechaVencimiento').value = f('formaPago').value === 'contado' ? f('fechaEmision').value : cli ? N.sumarDias(f('fechaEmision').value, cli.plazoDias) : '';
    };
    const actualizarProyectos = (elegido) => {
      const c = f('clienteId').value;
      const ps = ordenados(E.proyectos, 'codigo').filter((p) => p.clienteId === c && (p.estado === 'activo' || p.id === elegido));
      f('proyectoId').innerHTML = opciones(
        ps.map((p) => [p.id, p.codigo + ' · ' + p.nombre]),
        elegido || (ps.length === 1 ? ps[0].id : ''),
        !c ? 'Primero elija el cliente' : ps.length ? 'Seleccione…' : 'El cliente no tiene proyectos activos',
      );
      ponerVencimiento();
      actualizarConcepto();
    };
    const actualizarConcepto = () => {
      const p = E.proyectos[f('proyectoId').value];
      const emp = E.empresas[f('empresaId').value];
      f('concepto').value = (p && p.conceptoRetencion) || (emp && emp.conceptoRetencion) || '';
      const [c, e] = [f('clienteId').value, f('empresaId').value];
      const disp = p ? N.saldoFavorDisponible(E, c, p.id, e) + N.saldoFavorDisponible(E, c, '', e) : 0;
      $('#antDisp', m).textContent = disp ? `Disponible: ${$p(disp)}` : p ? 'El cliente no tiene anticipos disponibles.' : '';
      resumen();
    };
    const pintarItems = () => {
      const ro = xml ? 'readonly' : '';
      $('#itemsTabla', m).innerHTML = `<table class="t"><thead><tr><th>Descripción</th><th style="width:90px">Cantidad</th><th style="width:150px">Valor unitario</th><th style="width:120px">Descuento</th><th style="width:150px">IVA</th><th style="width:130px">Base IVA (AIU)</th><th class="right" style="width:140px">Valor</th><th></th></tr></thead><tbody>${items
        .map(
          (it, i) => `<tr data-i="${i}"><td><input data-k="descripcion" aria-label="Descripción" value="${esc(it.descripcion)}" ${ro}></td><td><input class="num" data-k="cantidad" aria-label="Cantidad" value="${(it.cantidadMil / 1000).toString().replace('.', ',')}" ${ro}></td><td><input class="num" data-k="valorUnitario" aria-label="Valor unitario" value="${enCampo(it.valorUnitario)}" ${ro}></td><td><input class="num" data-k="descuento" aria-label="Descuento" value="${enCampo(it.descuento)}" ${ro}></td><td><select data-k="iva" aria-label="IVA" ${xml ? 'disabled' : ''}>${opciones(
            [
              ['g190000', 'Gravado 19 %'],
              ['g50000', 'Gravado 5 %'],
              ...(it.ivaTipo === 'gravado' && ![190000, 50000].includes(it.ivaPpm) ? [['g' + it.ivaPpm, 'Gravado ' + N.formatoTarifa(it.ivaPpm)]] : []),
              ['exento', 'Exento (0 %)'],
              ['excluido', 'Excluido'],
            ],
            it.ivaTipo === 'gravado' ? 'g' + it.ivaPpm : it.ivaTipo,
          )}</select></td><td><input class="num" data-k="baseIva" aria-label="Base del IVA" value="${it.baseIva !== undefined ? enCampo(it.baseIva) : ''}" placeholder="Toda" ${ro}></td><td class="right num" data-valor></td><td>${xml ? '' : `<button class="btn peq" data-quitar="${i}" type="button" aria-label="Quitar ítem">×</button>`}</td></tr>`,
        )
        .join('')}</tbody></table>${xml ? '' : '<div style="padding:8px 12px"><button class="btn peq" id="agregarItem" type="button">Agregar ítem</button></div>'}`;
      $$('#itemsTabla input, #itemsTabla select', m).forEach(
        (el) =>
          (el.onchange = () => {
            try {
              leerItems();
              if (['valorUnitario', 'descuento', 'baseIva'].includes(el.dataset.k) && el.value.trim()) el.value = enCampo(N.aCentavos(el.value));
              el.classList.remove('mal');
            } catch (e) {
              el.classList.add('mal');
              fallo(e);
            }
            resumen();
          }),
      );
      $$('[data-quitar]', m).forEach(
        (b) =>
          (b.onclick = async () => {
            const it = items[Number(b.dataset.quitar)];
            if ((it.descripcion || it.valorUnitario) && !(await confirmar('Quitar ítem', `¿Quitar «${esc(it.descripcion || 'sin descripción')}»?`, 'Quitar'))) return;
            items = items.filter((x) => x !== it);
            if (!items.length) items.push(itemNuevo());
            pintarItems();
          }),
      );
      if ($('#agregarItem', m))
        $('#agregarItem', m).onclick = () => {
          items.push(itemNuevo());
          pintarItems();
          const u = $$('#itemsTabla [data-k=descripcion]', m);
          u[u.length - 1].focus();
        };
      resumen();
    };
    /** Pasa lo digitado a «items». Si algo no es un número lo dice con el nombre del campo. */
    const leerItems = () => {
      if (xml) return;
      $$('#itemsTabla tbody tr', m).forEach((tr) => {
        const it = items[Number(tr.dataset.i)];
        const g = (k) => tr.querySelector(`[data-k=${k}]`).value.trim();
        const n = `Ítem ${Number(tr.dataset.i) + 1}`;
        it.descripcion = g('descripcion');
        const cant = Number(g('cantidad').replace(/\./g, '').replace(',', '.'));
        if (!(cant > 0)) throw new Error(`${n}: la cantidad debe ser un número mayor que cero.`);
        it.cantidadMil = Math.round(cant * 1000);
        it.valorUnitario = dinero(g('valorUnitario'), `${n}, valor unitario`);
        it.descuento = dinero(g('descuento'), `${n}, descuento`);
        const iv = g('iva');
        it.ivaTipo = iv.startsWith('g') ? 'gravado' : iv;
        it.ivaPpm = iv.startsWith('g') ? Number(iv.slice(1)) : 0;
        it.baseIva = g('baseIva') ? dinero(g('baseIva'), `${n}, base del IVA`) : undefined;
      });
    };
    const leerTrm = () => Number(f('trm').value.trim().replace(/\./g, '').replace(',', '.'));
    /** La factura en pesos, venga del XML o digitada (y convertida, si es en otra moneda). */
    const armar = () => {
      if (doc) return doc;
      const aj = Object.fromEntries(['otrosImpuestos', 'cargos', 'descuentos'].map((k) => [k, dinero(f('aj_' + k).value, { otrosImpuestos: 'Otros impuestos', cargos: 'Cargos', descuentos: 'Descuento global' }[k])]));
      const ajustes = Object.values(aj).some(Boolean) ? aj : undefined;
      const moneda = f('moneda').value;
      if (moneda === 'COP') return { items, ajustes, moneda };
      if (!(leerTrm() > 0)) return { items, ajustes, moneda, faltaTrm: true };
      return N.convertirDocumento({ items, ajustes, moneda, trm: leerTrm() });
    };
    const resumen = () => {
      const caja = $('#resumenFactura', m);
      let d, c, con;
      try {
        d = armar();
        c = N.calcularFactura(d.items);
        con = N.totalesConAjustes(c, d.ajustes);
      } catch (e) {
        caja.innerHTML = `<div class="aviso warn">${esc(e.message)}</div>`;
        return null;
      }
      $$('#itemsTabla tbody tr', m).forEach((tr, i) => {
        const l = xml || d.moneda === 'COP' ? c.lineas[i] : N.calcularFactura(items).lineas[i];
        if (l) tr.querySelector('[data-valor]').textContent = $p(l.neto);
      });
      if (d.faltaTrm) {
        caja.innerHTML = `<div class="aviso warn">Total en ${esc(d.moneda)}: ${N.formatoPesos(con.total, true).replace('$ ', '')}. Escriba la TRM para convertir la factura a pesos.</div>`;
        return null;
      }
      const total = d.totalesXml ? d.totalesXml.total : con.total;
      const iva = d.totalesXml ? d.totalesXml.iva : c.iva;
      const ret = retenciones.reduce((s, r) => s + r.valor, 0);
      let amort = 0;
      let gar = 0;
      try {
        amort = N.aCentavos(f('amortizacion').value);
        gar = N.aCentavos(f('garantia').value);
      } catch {
        // se avisa al registrar
      }
      const fila = (t, v, fuerte) => `<dt>${fuerte ? `<b>${t}</b>` : t}</dt><dd class="num right">${fuerte ? `<b>${$p(v)}</b>` : $p(v)}</dd>`;
      const a = con.ajustes;
      caja.innerHTML = `<dl class="defs">${fila('Subtotal', c.subtotal)}${fila('Descuentos', -c.descuentos)}${fila('Base antes de IVA', c.baseAntesIva)}${fila('IVA', iva)}${a.otrosImpuestos ? fila('Otros impuestos', a.otrosImpuestos) : ''}${a.cargos ? fila('Cargos', a.cargos) : ''}${a.descuentos ? fila('Descuento global', -a.descuentos) : ''}${a.redondeo ? fila('Redondeo', a.redondeo) : ''}${fila('Total factura', total, true)}${fila('Retenciones estimadas', -ret)}${fila('Anticipo amortizado', -amort)}${fila('Garantía retenida', -gar)}${fila('Neto a recibir', total - ret - amort - gar, true)}</dl>${d.valorMoneda ? `<p class="ayuda">${esc(d.moneda)} ${N.formatoPesos(d.valorMoneda.total, true).replace('$ ', '')} a TRM ${String(d.trm).replace('.', ',')}.</p>` : ''}${Math.abs(total - con.total) > 100 ? `<div class="aviso bad" style="margin-top:10px">El total del XML (${$p(total)}) no cuadra con la suma de los ítems (${$p(con.total)}).</div>` : ''}`;
      return { ...c, base: con.baseRetencion, iva, total };
    };
    const pintarRet = () => {
      $('#retTabla', m).innerHTML = retenciones.length
        ? `<table class="t"><thead><tr><th>Tipo</th><th class="right">Base</th><th class="right">Tarifa</th><th class="right">Valor</th></tr></thead><tbody>${retenciones
            .map((r, i) => `<tr><td>${TIPO_RET[r.tipo]}</td><td class="right num">${$p(r.base)}</td><td class="right num">${N.formatoTarifa(r.ppm)}</td><td><input class="num" data-ret="${i}" aria-label="${TIPO_RET[r.tipo]}" value="${enCampo(r.valor)}"></td></tr>`)
            .join('')}</tbody></table>`
        : '<div class="muted small">Sin retenciones estimadas.</div>';
      $$('[data-ret]', m).forEach(
        (el) =>
          (el.onchange = () => {
            try {
              retenciones[Number(el.dataset.ret)].valor = N.aCentavos(el.value);
              resumen();
            } catch (e) {
              fallo(e);
            }
          }),
      );
      resumen();
    };
    const calcularRet = () => {
      const c = resumen();
      if (!c) return;
      if (!f('clienteId').value) return void ($('#retMsg', m).innerHTML = '<div class="aviso warn">Primero elija el cliente.</div>');
      const p = E.proyectos[f('proyectoId').value];
      const r = N.sugerirRetenciones(E, { clienteId: f('clienteId').value, empresaId: f('empresaId').value, proyectoId: p && p.id, fecha: f('fechaEmision').value, baseAntesIva: c.base, iva: c.iva, conceptoRetencion: f('concepto').value });
      retenciones = r.retenciones;
      $('#retMsg', m).innerHTML = r.avisos.map((t) => `<div class="aviso warn">${esc(t)}</div>`).join('');
      if (p && p.garantiaPpm && N.aCentavos(f('garantia').value) === 0) f('garantia').value = enCampo(N.aplicarTarifa(c.base, p.garantiaPpm));
      pintarRet();
    };
    f('empresaId').onchange = () => (actualizarResoluciones(), actualizarConcepto());
    f('prefijo').onchange = f('numero').onchange = elegirResolucion;
    f('clienteId').onchange = () => actualizarProyectos();
    f('proyectoId').onchange = actualizarConcepto;
    f('fechaEmision').onchange = f('formaPago').onchange = ponerVencimiento;
    f('fechaVencimiento').onchange = () => (vencePuesto = !!f('fechaVencimiento').value);
    f('amortizacion').onchange = f('garantia').onchange = f('trm').onchange = resumen;
    $$('[name^=aj_]', m).forEach((x) => (x.onchange = resumen));
    f('moneda').onchange = () => ($('#fTrm', m).classList.toggle('hide', f('moneda').value === 'COP'), resumen());
    $('#sugerirRet', m).onclick = calcularRet;
    actualizarResoluciones();
    if (previa) f('resolucionId').value = previa.resolucionId;
    actualizarProyectos(previa ? previa.proyectoId : '');
    f('moneda').onchange();
    if (previa && previa.ajustes) for (const k of ['otrosImpuestos', 'cargos', 'descuentos']) if (previa.ajustes[k] && conItems) (f('aj_' + k).value = enCampo(previa.ajustes[k])), ($('#ajustes', m).open = true);
    pintarItems();
    pintarRet();

    $('#adjArchivo', m).onchange = (ev) =>
      accion(null, async () => {
        for (const a of ev.target.files) adjuntos.push(await guardarDocumento(a));
        ev.target.value = '';
        $('#adjLista', m).textContent = adjuntos.map((a) => a.nombre).join(', ');
      });

    $('#xmlArchivo', m).onchange = (ev) =>
      accion(null, async () => {
        const archivo = ev.target.files[0];
        if (!archivo) return;
        const malo = (t) => void ($('#xmlMsg', m).innerHTML = `<div class="aviso bad">${esc(t)}</div>`);
        const texto = await archivo.text();
        ev.target.value = '';
        let d;
        try {
          d = X.leer(texto);
        } catch (e) {
          return malo(e.message);
        }
        if (d.clase !== 'factura') return malo(`El XML es una nota ${d.clase}. Regístrela con «Registrar nota».`);
        if (d.ambiente === 'pruebas') return malo('Este XML es del ambiente de PRUEBAS de la DIAN: no es una factura válida y no se registra.');
        const msgs = [...d.avisos];
        if (d.validacionDian && d.validacionDian.codigo && d.validacionDian.codigo !== '02') msgs.push(`Respuesta de la DIAN: ${d.validacionDian.codigo} ${d.validacionDian.descripcion}`);
        // Empresa emisora por NIT
        const emp = Object.values(E.empresas).find((x) => x.nit === N.limpiarNit(d.emisor && d.emisor.documento));
        if (!emp) return malo(`El emisor del XML (NIT ${d.emisor && d.emisor.documento}, ${d.emisor && d.emisor.razonSocial}) no es una empresa configurada en ARKEN PAY.`);
        const ya = Object.values(E.facturas).find((x) => x.cufe === String(d.cufe).toLowerCase() || (x.empresaId === emp.id && x.prefijo === d.prefijo && x.numero === Number(d.numero)));
        if (ya) return malo(`La factura ${ya.consecutivo} ya está registrada (${nombreCliente(ya.clienteId)}, ${N.formatoPesos(ya.total)}).`);
        // En otra moneda se registra en pesos: si el XML no trae la TRM, se pide
        let nuevo = N.documentoDesdeXml(d);
        if (nuevo.faltaTrm) {
          const t = await pedirTexto(`Factura en ${d.moneda}`, `TRM del ${d.fechaEmision}`, { ayuda: `El XML está en ${d.moneda} por ${N.formatoPesos(d.totales.total, true).replace('$ ', '')} y no trae la tasa. ARKEN PAY lleva las cuentas en pesos.` });
          const trm = Number(t.replace(/\./g, '').replace(',', '.'));
          if (!(trm > 0)) return malo('No se cargó el XML: hace falta la TRM para registrarlo en pesos.');
          nuevo = N.documentoDesdeXml(d, trm);
        }
        // Resolución: si no está registrada y el XML trae los datos, se ofrece registrarla
        let res = Object.values(E.resoluciones).find((r) => r.empresaId === emp.id && r.prefijo === d.prefijo && Number(d.numero) >= r.desde && Number(d.numero) <= r.hasta);
        if (!res && d.resolucion && d.resolucion.numero) {
          const si = await confirmar('Resolución nueva', `La factura usa la resolución ${esc(d.resolucion.numero)} (prefijo ${esc(d.resolucion.prefijo || '—')}, del ${d.resolucion.desde} al ${d.resolucion.hasta}, vigente hasta ${esc(d.resolucion.vigenciaHasta)}), que no está registrada. ¿Registrarla con estos datos?`, 'Registrar resolución');
          if (si) {
            const id = N.nuevoId('res');
            await emitir('resolucion.registrada', { id, empresaId: emp.id, numero: d.resolucion.numero, fecha: d.resolucion.vigenciaDesde, prefijo: d.resolucion.prefijo || '', desde: d.resolucion.desde, hasta: d.resolucion.hasta, vigenciaDesde: d.resolucion.vigenciaDesde, vigenciaHasta: d.resolucion.vigenciaHasta });
            res = E.resoluciones[id];
          }
        }
        // Cliente por documento
        let cli = d.cliente && Object.values(E.clientes).find((c) => c.documento === (c.tipoDocumento === 'NIT' ? N.limpiarNit(d.cliente.documento) : d.cliente.documento));
        if (!cli && d.cliente) {
          const si = await confirmar('Cliente nuevo', `El cliente ${esc(d.cliente.razonSocial)} (${esc(d.cliente.tipoDocumento)} ${esc(d.cliente.documento)}) no está registrado. ¿Crearlo con los datos del XML? Después revise si es agente retenedor.`, 'Crear cliente');
          if (si) cli = await crearClienteDesdeXml(d.cliente);
        }
        xmlHash = (await guardarDocumento(archivo)).hash;
        xml = d;
        doc = nuevo;
        items = nuevo.items;
        f('empresaId').value = emp.id;
        f('empresaId').disabled = true;
        for (const [k, val] of Object.entries({ prefijo: d.prefijo, numero: d.numero, cufe: d.cufe, fechaEmision: d.fechaEmision })) (f(k).value = val), (f(k).readOnly = true);
        actualizarResoluciones();
        if (res) f('resolucionId').value = res.id;
        f('formaPago').value = d.formaPago;
        f('ordenCompra').value = d.ordenCompra || f('ordenCompra').value;
        if (d.notas.length) f('observaciones').value = d.notas.join(' ').slice(0, 1000);
        f('moneda').value = 'COP';
        f('moneda').closest('label').classList.add('hide');
        $('#fTrm', m).classList.add('hide');
        $('#ajustes', m).classList.add('hide');
        f('clienteId').innerHTML = opciones(clientesActivos(), cli ? cli.id : '', 'Seleccione…');
        vencePuesto = !!d.fechaVencimiento;
        f('fechaVencimiento').value = d.fechaVencimiento || '';
        actualizarProyectos(previa && cli && previa.clienteId === cli.id ? previa.proyectoId : '');
        pintarItems();
        const delXml = d.retenciones.filter((r) => TIPO_RET[r.tipo]);
        if (delXml.length) {
          retenciones = delXml.map((r) => ({ tipo: r.tipo, base: doc.trm ? N.convertirMoneda(r.base || 0, doc.trm) : r.base || 0, ppm: r.ppm, valor: doc.trm ? N.convertirMoneda(r.valor || 0, doc.trm) : r.valor || 0 }));
          pintarRet();
        } else if (cli) calcularRet();
        $('#xmlMsg', m).innerHTML = `<div class="aviso ok">XML leído: factura ${esc(d.id)} por ${$p(doc.total)}${doc.trm ? ` (${esc(doc.moneda)} ${N.formatoPesos(doc.valorMoneda.total, true).replace('$ ', '')})` : ''}.${msgs.length ? '<br>' + msgs.map(esc).join('<br>') : ''}</div>`;
      });

    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        leerItems();
        const d = leerForm(m);
        if (!d.clienteId) throw new Error('Elija el cliente.');
        if (!d.proyectoId) throw new Error('Toda factura debe asignarse a un proyecto.');
        const x = armar();
        if (x.faltaTrm) throw new Error(`Escriba la TRM para registrar en pesos la factura en ${x.moneda}.`);
        const amortizacion = dinero(d.amortizacion, 'Amortización de anticipo');
        const garantia = dinero(d.garantia, 'Retención de garantía');
        const evf = await emitir('factura.registrada', {
          id: N.nuevoId('fac'),
          empresaId: d.empresaId,
          clienteId: d.clienteId,
          proyectoId: d.proyectoId,
          resolucionId: d.resolucionId,
          prefijo: d.prefijo,
          numero: Number(d.numero),
          cufe: d.cufe,
          fechaEmision: d.fechaEmision,
          horaEmision: xml ? xml.horaEmision : '',
          fechaVencimiento: d.fechaVencimiento,
          formaPago: d.formaPago,
          medioPago: xml ? xml.medioPago : '',
          moneda: x.moneda,
          trm: x.trm || null,
          valorMoneda: x.valorMoneda,
          ambiente: xml ? xml.ambiente : undefined,
          ordenCompra: d.ordenCompra,
          observaciones: d.observaciones,
          items: x.items,
          ajustes: x.ajustes,
          totalesXml: x.totalesXml,
          retencionesEsperadas: retenciones,
          amortizacionAnticipo: amortizacion,
          retencionGarantia: garantia,
          fechaLiberacionGarantia: d.fechaLiberacionGarantia,
          xmlHash,
          adjuntos: [...(xmlHash ? [{ hash: xmlHash, nombre: 'factura.xml', tipo: 'application/xml' }] : []), ...adjuntos.map(({ hash, nombre, tipo }) => ({ hash, nombre, tipo }))],
          origen: xml ? 'xml' : 'manual',
        });
        m.cerrar();
        aviso(`Factura ${E.facturas[evf.datos.id].consecutivo} registrada.`);
        render();
      });
  }

  async function crearClienteDesdeXml(c) {
    const tipo = c.tipoDocumento === 'otro' ? 'NIT' : c.tipoDocumento;
    const doc = tipo === 'NIT' ? N.limpiarNit(c.documento) : c.documento;
    const id = N.nuevoId('cli');
    await emitir('cliente.registrado', { id, tipoDocumento: tipo, documento: doc, dv: tipo === 'NIT' ? N.digitoVerificacion(doc) : undefined, razonSocial: c.razonSocial, municipio: c.municipio, plazoDias: 30, contactos: c.correo ? [{ nombre: '', correo: c.correo }] : [] });
    aviso(`Cliente ${c.razonSocial} creado. Revise en Clientes si practica retenciones.`);
    return E.clientes[id];
  }

  function detalleFactura(id) {
    const f = N.facturaDe(E, id);
    if (!f) return aviso('Esa factura ya no está.', true);
    const t = N.totalesFactura(f);
    const p = E.proyectos[f.proyectoId];
    const r = E.resoluciones[f.resolucionId];
    const viva = !f.anulada && !f.descartada;
    const pagoDe = (a) => `<a href="#" data-recaudo="${esc(a.recaudoId)}">Pago</a>${a.reversado ? ' (reversado)' : ''} · ${esc(E.recaudos[a.recaudoId] ? `${E.recaudos[a.recaudoId].cuenta} ${E.recaudos[a.recaudoId].referencia}` : '')}`;
    const notaDe = (n, clase) => `Nota ${clase} ${esc(n.prefijo + n.numero)} · concepto ${esc(n.concepto)}${n.descripcion ? ` · ${esc(n.descripcion)}` : ''}${tieneRol('aprobador') && !f.descartada ? ` <button class="btn peq" data-anular-nota="${esc(n.id)}">Anular registro</button>` : ''}`;
    const movs = [
      ...f.notasCredito.map((n) => [n.fecha, notaDe(n, 'crédito'), -n.valor]),
      ...f.notasDebito.map((n) => [n.fecha, notaDe(n, 'débito'), n.valor]),
      ...f.aplicaciones.map((a) => [a.fecha, pagoDe(a), a.reversado ? 0 : -a.valor]),
      ...f.retenciones.map((x) => [x.fecha, `${TIPO_RET[x.tipo]}${x.reversado ? ' (reversada)' : x.certificado ? ' · certificada' : ' · sin certificado'}`, x.reversado ? 0 : -x.valor]),
      ...f.saldoFavorAplicado.map((s) => [s.fecha, esc(s.motivo), -s.valor]),
    ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const linea = (k, val) => (val ? `<dt>${k}</dt><dd class="num right">${$p(val)}</dd>` : '');
    const a = f.ajustes || {};
    const boton = (si, k, txt, c = '') => (si ? `<button class="btn ${c}" data-a="${k}">${txt}</button>` : '');
    const m = ventana({
      titulo: `Factura ${f.consecutivo}`,
      clase: 'ancho',
      cuerpo: `
        ${f.descartada ? `<div class="aviso bad">Registro anulado por ${esc(nombreUsuario(f.descartada.por))} el ${esc(f.descartada.fecha.slice(0, 10))}: ${esc(f.descartada.motivo)}. No cuenta en ningún total.</div>` : ''}
        ${f.sinConvertir && viva ? `<div class="aviso bad">Está en ${esc(f.moneda)} y se registró como si fueran pesos. Un aprobador debe anular el registro para volverla a registrar con la TRM.</div>` : ''}
        <div class="grid g3">
          <div><dl class="defs"><dt>Estado</dt><dd>${tagEstado(f)}</dd><dt>Cliente</dt><dd><a href="#" data-cliente="${esc(f.clienteId)}">${esc(nombreCliente(f.clienteId))}</a></dd><dt>Proyecto</dt><dd>${esc(p.codigo)} · ${esc(p.nombre)}</dd><dt>Emitida</dt><dd>${f.fechaEmision} ${esc(f.horaEmision)}</dd><dt>Vence</dt><dd>${f.fechaVencimiento}</dd><dt>Forma de pago</dt><dd>${f.formaPago === 'contado' ? 'Contado' : 'Crédito'}</dd>${f.ordenCompra ? `<dt>Orden / contrato</dt><dd>${esc(f.ordenCompra)}</dd>` : ''}${f.valorMoneda ? `<dt>Moneda</dt><dd>${esc(f.moneda)} ${N.formatoPesos(f.valorMoneda.total, true).replace('$ ', '')} a TRM ${String(f.trm).replace('.', ',')}</dd>` : ''}</dl></div>
          <div><dl class="defs"><dt>Empresa</dt><dd>${esc(nombreEmpresa(f.empresaId))}</dd><dt>Resolución</dt><dd>${esc(r ? r.numero : '—')}</dd><dt>Origen</dt><dd>${f.origen === 'xml' ? 'XML DIAN' : 'Digitada'}</dd><dt>Registrada por</dt><dd>${esc(nombreUsuario(f.registradaPor))}<br><span class="small muted">${esc(new Date(f.registradaEl).toLocaleString('es-CO', { timeZone: 'America/Bogota' }))}</span></dd></dl><div class="cufe" style="margin-top:8px">CUFE ${esc(f.cufe)}</div></div>
          <div class="card"><div class="card-body"><dl class="defs"><dt>Total factura</dt><dd class="num right">${$p(f.total)}</dd>${linea('Notas débito', t.notasDebito)}${linea('Notas crédito', -t.notasCredito)}<dt>Recaudado</dt><dd class="num right">${$p(-t.recaudado)}</dd>${linea('Retenciones', -t.retenido)}${linea('Anticipos / saldo a favor', -t.saldoFavorAplicado)}<dt><b>Saldo</b></dt><dd class="num right"><b>${$p(t.saldo)}</b></dd>${t.garantiaPendiente ? `<dt>de ello, garantía</dt><dd class="num right">${$p(t.garantiaPendiente)}<div class="small muted">${f.fechaLiberacionGarantia ? `se cobra desde el ${f.fechaLiberacionGarantia}` : 'sin fecha de cobro'}</div></dd>` : ''}<dt>Neto esperado</dt><dd class="num right">${$p(f.netoEsperado)}</dd></dl></div></div>
        </div>
        <h3 style="margin:16px 0 8px">Ítems</h3>
        <div class="card"><div class="card-body flush"><table class="t"><thead><tr><th>Descripción</th><th class="right">Cantidad</th><th class="right">Valor unitario</th><th class="right">Descuento</th><th class="right">IVA</th><th class="right">Valor</th></tr></thead><tbody>${f.lineas
          .map((l) => `<tr><td>${esc(l.descripcion)}</td><td class="right num">${(l.cantidadMil / 1000).toLocaleString('es-CO')}</td><td class="right num">${$p(l.valorUnitario)}</td><td class="right num">${$p(l.descuento || 0)}</td><td class="right num">${l.ivaTipo === 'gravado' ? N.formatoTarifa(l.ivaPpm) : l.ivaTipo}</td><td class="right num">${$p(l.neto)}</td></tr>`)
          .join('')}</tbody><tfoot><tr><td colspan="5">Base ${$p(f.baseAntesIva)} · IVA ${$p(f.iva)}${a.otrosImpuestos ? ` · otros impuestos ${$p(a.otrosImpuestos)}` : ''}${a.cargos ? ` · cargos ${$p(a.cargos)}` : ''}${a.descuentos ? ` · descuento ${$p(a.descuentos)}` : ''}</td><td class="right num">${$p(f.total)}</td></tr></tfoot></table></div></div>
        <div class="grid g2">
          <div><h3 style="margin:6px 0 8px">Movimientos</h3><div class="card"><div class="card-body flush">${
            movs.length ? `<table class="t"><tbody>${movs.map((x) => `<tr><td class="nowrap">${x[0]}</td><td>${x[1]}</td><td class="right num">${$p(x[2])}</td></tr>`).join('')}</tbody></table>` : '<div class="vacio">Sin movimientos.</div>'
          }</div></div>
          <h3 style="margin:12px 0 8px">Soportes</h3>${soportes('factura', f)}</div>
          <div><h3 style="margin:6px 0 8px">Retenciones esperadas · eventos DIAN (RADIAN)</h3><div class="card"><div class="card-body">${
            f.retencionesEsperadas.map((x) => `<div>${TIPO_RET[x.tipo]}: <span class="num">${$p(x.valor)}</span></div>`).join('') || '<div class="muted">Sin retenciones esperadas.</div>'
          }<hr class="linea">${f.radian.eventos.map((x) => `<div>${x.fecha} · ${esc(x.nombre)}</div>`).join('') || '<div class="muted">Sin eventos registrados.</div>'}</div></div>
          ${f.observaciones ? `<h3 style="margin:12px 0 8px">Observaciones</h3><p class="small">${esc(f.observaciones)}</p>` : ''}
          ${f.reclasificaciones.length ? `<h3 style="margin:12px 0 8px">Reclasificaciones</h3>${f.reclasificaciones.map((x) => `<div class="small">${esc(x.fecha.slice(0, 10))}: ${esc(codProyecto(x.de))} → ${esc(codProyecto(x.a))} · ${esc(x.motivo)} (${esc(nombreUsuario(x.por))})</div>`).join('')}` : ''}
          </div>
        </div>`,
      pie: `${boton(tieneRol('aprobador') && viva, 'anular', 'Anular registro', 'peligro')}${boton(tieneRol('aprobador') && viva, 'reclasificar', 'Reclasificar proyecto')}${boton(tieneRol('facturacion', 'tesoreria') && viva, 'radian', 'Evento DIAN')}${boton(tieneRol('facturacion', 'tesoreria') && viva && f.retencionGarantia > 0, 'garantia', 'Cobro de la garantía')}${boton(tieneRol('facturacion', 'aprobador') && viva, 'nota', tieneRol('facturacion') ? 'Registrar nota' : 'Registrar nota de anulación')}${boton(tieneRol('tesoreria') && viva && t.saldo > 0, 'favor', 'Aplicar anticipo / saldo a favor')}${boton(tieneRol('tesoreria') && viva && t.saldo > 0, 'pago', 'Registrar pago', 'pri')}${boton(tieneRol('facturacion') && f.descartada && !E.idx.cufe[f.cufe], 'corregir', 'Registrar corregida', 'pri')}`,
    });
    enlazar(m);
    enlazarSoportes(m, f, () => (m.cerrar(), detalleFactura(id)));
    const al = (k, fn) => m.querySelector(`[data-a=${k}]`) && (m.querySelector(`[data-a=${k}]`).onclick = () => (m.cerrar(), fn()));
    al('nota', () => formNota(f.id));
    al('pago', () => formRecaudo(f.clienteId, f.id));
    al('radian', () => formRadian(f.id));
    al('favor', () => formSaldoFavor(f.id));
    al('reclasificar', () => formReclasificar(f.id));
    al('garantia', () => formGarantia(f.id));
    al('corregir', () => formFactura(f));
    al('anular', () =>
      pedirMotivo({
        titulo: `Anular el registro de ${f.consecutivo}`,
        explicacion: `Úselo solo si la factura se <b>digitó mal</b> aquí (número, valor, cliente). Sale de las cuentas, queda visible como «Registro anulado» y se puede volver a registrar bien. Si la factura ante la DIAN está mal, lo correcto es una nota crédito.`,
        boton: 'Anular registro',
        listo: `Registro de ${f.consecutivo} anulado.`,
        hacer: (d) => emitir('factura.registro_anulado', { facturaId: f.id, motivo: d.motivo }),
      }),
    );
    $$('[data-anular-nota]', m).forEach(
      (b) =>
        (b.onclick = () => {
          m.cerrar();
          pedirMotivo({ titulo: 'Anular el registro de la nota', explicacion: 'Úselo solo si la nota se digitó mal aquí. La factura vuelve a como estaba antes de la nota.', boton: 'Anular registro', listo: 'Registro de la nota anulado.', hacer: (d) => emitir('nota.registro_anulado', { notaId: b.dataset.anularNota, motivo: d.motivo }) });
        }),
    );
  }

  function formGarantia(facturaId) {
    const f = E.facturas[facturaId];
    const m = ventana({
      titulo: `Cobro de la garantía · ${f.consecutivo}`,
      clase: 'angosto',
      cuerpo: `<p>Garantía retenida: <b class="num">${$p(N.totalesFactura(f).garantiaPendiente)}</b>. Desde esta fecha se cuenta como cartera por cobrar y, si no la pagan, como vencida.</p><div class="form"><label class="f">Se puede cobrar desde<input name="fecha" type="date" value="${f.fechaLiberacionGarantia || hoy()}"></label></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>',
    });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        await emitir('factura.garantia_liberada', { facturaId, ...leerForm(m) });
        m.cerrar();
        aviso('Fecha de cobro de la garantía guardada.');
        render();
      });
  }

  /**
   * Notas crédito y débito. Facturación registra las de ajuste; la que anula la factura (concepto 2)
   * la registra un aprobador distinto de quien la registró.
   */
  function formNota(facturaId) {
    let xmlHash = '';
    const soloAnula = !tieneRol('facturacion');
    const CONC = {
      credito: [['1', '1 · Devolución parcial'], ['2', '2 · Anulación de factura'], ['3', '3 · Rebaja o descuento'], ['4', '4 · Ajuste de precio'], ['5', '5 · Descuento comercial por pronto pago'], ['6', '6 · Descuento comercial por volumen']].filter(([k]) => (k === '2' ? tieneRol('aprobador') : !soloAnula)),
      debito: soloAnula ? [] : [['1', '1 · Intereses'], ['2', '2 · Gastos por cobrar'], ['3', '3 · Cambio del valor'], ['4', '4 · Otros']],
    };
    const facts = Object.values(E.facturas).filter((f) => !f.anulada && (deEmpresa(f) || f.id === facturaId)).sort((a, b) => (a.fechaEmision < b.fechaEmision ? 1 : -1));
    const m = ventana({
      titulo: soloAnula ? 'Registrar nota de anulación' : 'Registrar nota crédito o débito',
      cuerpo: `<div class="aviso info">Las notas se emiten en el proveedor tecnológico, referidas al CUFE de la factura. Aquí se registran para ajustar el saldo. ${soloAnula ? 'Como aprobador registra la nota por el total que anula la factura (concepto 2).' : 'La nota que anula la factura completa (concepto 2) la registra un aprobador.'}</div>
        <div class="acciones" style="margin-bottom:12px"><label class="btn oro">Cargar XML de la nota<input type="file" accept=".xml,application/xml,text/xml" id="xmlNota" hidden></label></div><div id="notaMsg"></div>
        <div class="form">
          <label class="f">Clase<select name="clase">${opciones([['credito', 'Nota crédito'], ...(soloAnula ? [] : [['debito', 'Nota débito']])], 'credito')}</select></label>
          <label class="f">Factura<select name="facturaId">${opciones(facts.map((f) => [f.id, `${f.consecutivo} · ${nombreCliente(f.clienteId)}`]), facturaId || '', 'Seleccione…')}</select></label>
          <label class="f">Prefijo<input name="prefijo" maxlength="6"></label>
          <label class="f">Número<input name="numero"></label>
          <label class="f full">CUDE<input name="cude" class="cufe" maxlength="96" placeholder="96 caracteres"></label>
          <label class="f">Fecha<input name="fecha" type="date" max="${hoy()}" value="${hoy()}"></label>
          <label class="f">Concepto de corrección DIAN<select name="concepto"></select></label>
          <label class="f">Valor total de la nota (con IVA)<input name="valor" class="num"></label>
          <label class="f">de ello, IVA<input name="iva" class="num" value="0"></label>
          <label class="f full">Descripción<input name="descripcion"></label>
        </div><div id="notaEfecto"></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Registrar nota</button>',
    });
    const f = (n) => m.querySelector(`[name=${n}]`);
    const queda = (x) => x.total + N.totalesFactura(x).notasDebito - N.totalesFactura(x).notasCredito;
    /** Dice qué va a pasar con la plata antes de registrar. */
    const efecto = () => {
      const x = E.facturas[f('facturaId').value];
      const anula = f('clase').value === 'credito' && f('concepto').value === '2';
      if (x && anula && !xmlHash) {
        f('valor').value = enCampo(queda(x));
        f('iva').value = enCampo(x.iva - x.notasCredito.reduce((s, n) => s + n.iva, 0) + x.notasDebito.reduce((s, n) => s + n.iva, 0));
      }
      f('valor').readOnly = anula && !xmlHash;
      let txt = '';
      if (x) {
        const t = N.totalesFactura(x);
        let val = 0;
        try {
          val = N.aCentavos(f('valor').value);
        } catch {
          // se avisa al registrar
        }
        txt = `Saldo de ${esc(x.consecutivo)}: ${$p(t.saldo)}.`;
        const sobra = f('clase').value === 'credito' ? val - t.saldo - (anula ? t.retenido : 0) : 0;
        if (sobra > 0) txt += ` La nota devuelve ${$p(sobra)} que ya estaban cubiertos: lo amortizado vuelve al anticipo y lo pagado queda como saldo a favor del cliente.`;
        if (anula && t.retenido) txt += ` También se reversan las retenciones por ${$p(t.retenido)}.`;
      }
      $('#notaEfecto', m).innerHTML = txt ? `<div class="aviso ${/devuelve|reversan/.test(txt) ? 'warn' : 'info'}" style="margin-top:12px">${txt}</div>` : '';
    };
    const pintarConc = () => {
      f('concepto').innerHTML = opciones(CONC[f('clase').value], '');
      efecto();
    };
    f('clase').onchange = pintarConc;
    f('concepto').onchange = f('facturaId').onchange = f('valor').onchange = efecto;
    pintarConc();
    $('#xmlNota', m).onchange = (ev) =>
      accion(null, async () => {
        const archivo = ev.target.files[0];
        if (!archivo) return;
        const d = X.leer(await archivo.text());
        ev.target.value = '';
        if (d.clase === 'factura') throw new Error('Ese XML es una factura, no una nota.');
        if (d.ambiente === 'pruebas') throw new Error('Ese XML es del ambiente de PRUEBAS de la DIAN: no se registra.');
        const nit = N.limpiarNit(d.emisor && d.emisor.documento);
        const suya = (x) => E.empresas[x.empresaId].nit === nit;
        const ref = d.referencia || {};
        const fac = Object.values(E.facturas).find((x) => ref.cufe && x.cufe === ref.cufe.toLowerCase()) || Object.values(E.facturas).find((x) => suya(x) && x.consecutivo === ref.id);
        if (!fac) throw new Error(`La nota se refiere a la factura ${ref.id || '(sin referencia)'}, que no está registrada.`);
        if (!CONC[d.clase].some(([k]) => k === d.concepto)) throw new Error(d.clase === 'credito' && d.concepto === '2' ? 'Esa nota anula la factura completa: la registra un aprobador distinto de quien registró la factura.' : 'Esa nota la registra facturación.');
        const trm = d.moneda && d.moneda !== 'COP' ? Number(d.trm || fac.trm || 0) : 0;
        if (d.moneda && d.moneda !== 'COP' && !trm) throw new Error(`La nota está en ${d.moneda} y no trae la TRM: digítela en pesos.`);
        const pesos = (c) => (trm ? N.convertirMoneda(c, trm) : c);
        xmlHash = (await guardarDocumento(archivo)).hash;
        f('clase').value = d.clase;
        pintarConc();
        for (const [k, val] of Object.entries({ facturaId: fac.id, prefijo: d.prefijo, numero: d.numero, cude: d.cufe, fecha: d.fechaEmision, concepto: d.concepto, valor: enCampo(pesos(d.totales.total)), iva: enCampo(pesos(d.totales.iva)), descripcion: d.descripcionConcepto || '' })) f(k).value = val;
        efecto();
        $('#notaMsg', m).innerHTML = `<div class="aviso ok">XML leído: nota ${esc(d.id)} por ${$p(pesos(d.totales.total))} a la factura ${esc(fac.consecutivo)}.${d.avisos.map((x) => '<br>' + esc(x)).join('')}</div>`;
      });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (!d.facturaId) throw new Error('Elija la factura.');
        const [valor, iva] = [dinero(d.valor, 'Valor de la nota'), dinero(d.iva, 'IVA')];
        if (d.clase === 'credito' && d.concepto === '2' && !(await confirmar('Anular factura', `La nota anula la factura ${esc(facDe(d.facturaId).consecutivo)} por ${$p(valor)}. ¿Continuar?`, 'Anular factura'))) return;
        await emitir('nota.registrada', { id: N.nuevoId('nota'), clase: d.clase, facturaId: d.facturaId, prefijo: d.prefijo, numero: d.numero, cude: d.cude, fecha: d.fecha, concepto: d.concepto, valor, iva, descripcion: d.descripcion, xmlHash, adjuntos: xmlHash ? [{ hash: xmlHash, nombre: 'nota.xml', tipo: 'application/xml' }] : [] });
        m.cerrar();
        aviso('Nota registrada.');
        render();
      });
  }

  function formRadian(facturaId) {
    const f = E.facturas[facturaId];
    const hechos = f.radian.eventos.map((x) => x.codigo);
    const TODOS = [['030', '030 · Acuse de recibo'], ['032', '032 · Recibo del bien o servicio'], ['033', '033 · Aceptación expresa'], ['034', '034 · Aceptación tácita'], ['031', '031 · Reclamo']];
    // Solo lo que sigue según el orden del RADIAN
    const previo = { '030': '', '032': '030', '033': '032', '034': '032', '031': '030' };
    const siguen = TODOS.filter(([k]) => !hechos.includes(k) && (!previo[k] || hechos.includes(previo[k])) && !(f.radian.aceptada && k !== '032') && !(f.radian.reclamo && k !== '032'));
    if (!siguen.length) return aviso('Esta factura ya tiene todos sus eventos DIAN.');
    const m = ventana({
      titulo: 'Registrar evento DIAN (RADIAN)',
      clase: 'angosto',
      cuerpo: `<div class="form"><label class="f full">Evento<select name="codigo">${opciones(siguen, siguen[0][0])}</select></label><label class="f">Fecha<input name="fecha" type="date" max="${hoy()}" value="${hoy()}"></label><label class="f full">CUDE del evento (opcional)<input name="cude" class="cufe" maxlength="96"></label><label class="f full">Detalle<input name="detalle"></label></div><p class="ayuda">Se registran en orden: acuse, recibo del bien y aceptación o reclamo. La aceptación (expresa, o tácita a los 3 días hábiles del recibo sin reclamo) convierte la factura en título valor, lo que permite endosarla o cobrarla ejecutivamente.</p>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Registrar</button>',
    });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        await emitir('factura.evento_radian', { facturaId, ...leerForm(m) });
        m.cerrar();
        aviso('Evento registrado.');
        render();
      });
  }

  function formSaldoFavor(facturaId) {
    const f = E.facturas[facturaId];
    const saldo = N.totalesFactura(f).saldo;
    const disp = { anticipo: N.saldoFavorDisponible(E, f.clienteId, f.proyectoId, f.empresaId), saldo_favor: N.saldoFavorDisponible(E, f.clienteId, '', f.empresaId) };
    if (!disp.anticipo && !disp.saldo_favor) return aviso(`${nombreCliente(f.clienteId)} no tiene anticipos de este proyecto ni saldo a favor${variasEmpresas() ? ` con ${nombreEmpresa(f.empresaId)}` : ''}.`, true);
    const de = disp.anticipo ? 'anticipo' : 'saldo_favor';
    const m = ventana({
      titulo: `Aplicar anticipo o saldo a favor · ${f.consecutivo}`,
      clase: 'angosto',
      cuerpo: `<p>Anticipo del proyecto disponible: <b class="num">${$p(disp.anticipo)}</b><br>Saldo a favor general del cliente: <b class="num">${$p(disp.saldo_favor)}</b><br>Saldo de la factura: <b class="num">${$p(saldo)}</b></p><div class="form"><label class="f">Desde<select name="desde">${opciones([['anticipo', 'Anticipo del proyecto'], ['saldo_favor', 'Saldo a favor']].filter(([k]) => disp[k]), de)}</select></label><label class="f">Valor<input name="valor" class="num" value="${enCampo(Math.min(saldo, disp[de]))}"></label><label class="f">Fecha<input name="fecha" type="date" max="${hoy()}" value="${hoy()}"></label></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Aplicar</button>',
    });
    m.querySelector('[name=desde]').onchange = (ev) => (m.querySelector('[name=valor]').value = enCampo(Math.min(saldo, disp[ev.target.value])));
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        await emitir('saldo_favor.aplicado', { facturaId, desde: d.desde, valor: dinero(d.valor, 'Valor'), fecha: d.fecha });
        m.cerrar();
        aviso('Aplicado.');
        render();
      });
  }

  function formReclasificar(facturaId) {
    const f = E.facturas[facturaId];
    const ps = ordenados(E.proyectos, 'codigo').filter((p) => p.clienteId === f.clienteId && p.id !== f.proyectoId);
    if (!ps.length) return aviso('Ese cliente no tiene otro proyecto.', true);
    pedirMotivo({
      titulo: `Reclasificar proyecto · ${f.consecutivo}`,
      explicacion: `Proyecto actual: <b>${esc(codProyecto(f.proyectoId))}</b>. El cambio queda en la bitácora con su motivo; quien registró la factura no puede aprobarlo.`,
      campos: `<label class="f full">Proyecto nuevo<select name="proyectoId">${opciones(ps.map((p) => [p.id, p.codigo + ' · ' + p.nombre]), '', 'Seleccione…')}</select></label>`,
      boton: 'Reclasificar',
      listo: 'Factura reclasificada.',
      hacer: (d) => emitir('factura.reclasificada', { facturaId, ...d }),
    });
  }

  /* ─────────── Recaudos ─────────── */
  PANTALLAS.recaudos = (st) => {
    st.innerHTML =
      cabeza('Recaudos', 'Pagos recibidos, abonos, anticipos y las retenciones que el cliente practicó.', tieneRol('tesoreria') ? '<button class="btn pri" id="nuevoRecaudo">Registrar recaudo</button>' : '') +
      `<div class="filtros"><label class="f">Buscar<input id="rTexto" placeholder="Cliente, factura, referencia, valor…"></label><label class="f">Estado<select id="rEstado">${opciones([['por', 'Por conciliar'], ['con', 'Conciliados'], ['rev', 'Reversados']], '', 'Todos')}</select></label><label class="f corta">Desde<input type="date" id="rDesde"></label><label class="f corta">hasta<input type="date" id="rHasta"></label></div>
      <div class="card"><div class="card-body flush" id="tRecaudos"></div></div>`;
    const pintar = () => {
      const pal = N.normalizar($('#rTexto').value).split(' ').filter(Boolean);
      const [es, de, ha] = [$('#rEstado').value, $('#rDesde').value, $('#rHasta').value];
      const lista = Object.values(E.recaudos)
        .filter((r) => deEmpresa(r) && (!de || r.fecha >= de) && (!ha || r.fecha <= ha))
        .filter((r) => !es || (es === 'rev' ? r.reversado : es === 'con' ? !r.reversado && r.conciliado : !r.reversado && !r.conciliado && r.valor > 0))
        .filter((r) => {
          const t = N.normalizar([nombreCliente(r.clienteId), r.cuenta, r.referencia, $p(r.valor), r.valor / 100, ...r.aplicaciones.map((a) => facDe(a.facturaId).consecutivo)].join(' '));
          return pal.every((x) => t.includes(x));
        })
        .sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
      const vivos = lista.filter((r) => !r.reversado);
      tablaLarga($('#tRecaudos'), {
        lista,
        vacio: Object.keys(E.recaudos).length ? 'No hay recaudos con esos filtros.' : 'Aún no hay recaudos.',
        cabecera: '<th>Fecha</th><th>Cliente</th><th>Cuenta · referencia</th><th>Facturas</th><th class="right">Recibido</th><th class="right">Retenciones</th><th>Estado</th>',
        fila: (r) =>
          `<tr class="click ${r.reversado ? 'tachada' : ''}" data-recaudo="${esc(r.id)}"><td class="nowrap">${r.fecha}</td><td>${esc(nombreCliente(r.clienteId))}</td><td>${esc(r.cuenta)} ${esc(r.referencia)}</td><td>${r.aplicaciones.map((a) => esc(facDe(a.facturaId).consecutivo)).join(', ')}${r.excedente ? ` <span class="tag info">${r.destinoExcedente === 'anticipo' ? 'Anticipo' : 'Saldo a favor'} ${$p(r.excedente)}</span>` : ''}</td><td class="right num">${$p(r.valor)}</td><td class="right num">${$p(totalRet(r))}</td><td>${estadoRecaudo(r)}</td></tr>`,
        pie: `<td colspan="4">${plural(vivos.length, 'pago vigente', 'pagos vigentes')}</td><td class="right num">${$p(vivos.reduce((s, r) => s + r.valor, 0))}</td><td class="right num">${$p(vivos.reduce((s, r) => s + totalRet(r), 0))}</td><td></td>`,
      });
    };
    let espera = null;
    $('#rTexto').oninput = () => {
      clearTimeout(espera);
      espera = setTimeout(pintar, 150);
    };
    ['#rEstado', '#rDesde', '#rHasta'].forEach((s) => ($(s).onchange = pintar));
    pintar();
    if ($('#nuevoRecaudo')) $('#nuevoRecaudo').onclick = () => formRecaudo();
  };

  function detalleRecaudo(id) {
    const r = E.recaudos[id];
    if (!r) return aviso('Ese recaudo ya no está.', true);
    const m = ventana({
      titulo: `Recaudo de ${N.formatoPesos(r.valor)}`,
      cuerpo: `${r.reversado ? `<div class="aviso bad">Reversado el ${r.reversado.fecha} por ${esc(nombreUsuario(r.reversado.por))}: ${esc(r.reversado.motivo)}</div>` : ''}
        <div class="grid g2"><dl class="defs"><dt>Cliente</dt><dd><a href="#" data-cliente="${esc(r.clienteId)}">${esc(nombreCliente(r.clienteId))}</a></dd><dt>Fecha</dt><dd>${r.fecha}</dd>${variasEmpresas() ? `<dt>Empresa</dt><dd>${esc(nombreEmpresa(r.empresaId))}</dd>` : ''}<dt>Cuenta</dt><dd>${esc(r.cuenta)}</dd><dt>Medio</dt><dd>${esc(r.medio)}</dd><dt>Referencia</dt><dd>${esc(r.referencia || '—')}</dd>${r.observaciones ? `<dt>Observaciones</dt><dd>${esc(r.observaciones)}</dd>` : ''}</dl>
        <dl class="defs"><dt>Estado</dt><dd>${estadoRecaudo(r)}</dd><dt>Registrado por</dt><dd>${esc(nombreUsuario(r.registradoPor))}</dd>${r.excedente ? `<dt>${r.destinoExcedente === 'anticipo' ? 'Anticipo' : 'Saldo a favor'}</dt><dd class="num">${$p(r.excedente)}${r.proyectoId ? ` · ${esc(codProyecto(r.proyectoId))}` : ''}</dd>` : ''}${r.conciliado && r.conciliado.comision ? `<dt>Comisión del banco</dt><dd class="num">${$p(r.conciliado.comision)}</dd>` : ''}</dl></div>
        <div class="card"><div class="card-body flush"><table class="t"><thead><tr><th>Factura</th><th>Concepto</th><th class="right">Valor</th></tr></thead><tbody>${[
          ...r.aplicaciones.map((a) => [a.facturaId, 'Pago', a.valor]),
          ...r.retenciones.map((x) => [x.facturaId, `${TIPO_RET[x.tipo]}${x.porNota ? ' (reversada por nota)' : x.certificado ? ' · certificada' : ''}`, x.valor]),
        ]
          .map(([f, t, v]) => `<tr><td>${E.facturas[f] ? `<a href="#" data-factura="${esc(f)}">${esc(facDe(f).consecutivo)}</a>` : esc(facDe(f).consecutivo)}</td><td>${t}</td><td class="right num">${$p(v)}</td></tr>`)
          .join('') || '<tr><td colspan="3" class="vacio">No se aplicó a ninguna factura.</td></tr>'}</tbody></table></div></div>
        <h3 style="margin:6px 0 8px">Soportes</h3>${soportes('recaudo', r)}`,
      pie: `${tieneRol('tesoreria', 'aprobador') && r.conciliado && !r.reversado ? '<button class="btn" data-a="soltar">Deshacer conciliación</button>' : ''}${tieneRol('aprobador') && !r.reversado ? '<button class="btn peligro" data-a="reversar">Reversar</button>' : ''}<button class="btn" data-cerrar>Cerrar</button>`,
      sinPreguntar: true,
    });
    enlazar(m);
    enlazarSoportes(m, r, () => (m.cerrar(), detalleRecaudo(id)));
    const al = (k, fn) => m.querySelector(`[data-a=${k}]`) && (m.querySelector(`[data-a=${k}]`).onclick = () => (m.cerrar(), fn()));
    al('reversar', () => formReversar(id));
    al('soltar', () => pedirMotivo({ titulo: 'Deshacer la conciliación', explicacion: 'El pago y el movimiento del banco vuelven a quedar por conciliar.', boton: 'Deshacer', listo: 'Conciliación deshecha.', hacer: (d) => emitir('banco.conciliacion_deshecha', { recaudoId: id, motivo: d.motivo }) }));
  }

  const cuentasUsadas = () => [...new Set([...Object.values(E.recaudos).map((r) => r.cuenta), ...Object.values(E.movimientosBanco).map((x) => x.cuenta)])];

  function formRecaudo(clienteId, facturaId) {
    const inicial = E.facturas[facturaId];
    const varias = variasEmpresas();
    const empresas = Object.values(E.empresas).filter((x) => x.activa);
    let adjuntos = [];
    const m = ventana({
      titulo: 'Registrar recaudo',
      clase: 'ancho',
      cuerpo: `<div class="form">
          <label class="f">Cliente<select name="clienteId">${opciones(ordenados(E.clientes, 'razonSocial').map((c) => [c.id, c.razonSocial]), clienteId || '', 'Seleccione…')}</select></label>
          <label class="f ${varias ? '' : 'hide'}">Empresa que recibió el pago<select name="empresaId">${opciones(empresas.map((x) => [x.id, x.razonSocial]), inicial ? inicial.empresaId : EMPRESA || (empresas.length === 1 ? empresas[0].id : ''), varias ? 'Seleccione…' : undefined)}</select></label>
          <label class="f">Fecha del pago (extracto)<input name="fecha" type="date" max="${hoy()}" value="${hoy()}"></label>
          <label class="f">Valor recibido en el banco<input name="valor" class="num" value="0"></label>
          <label class="f">Cuenta bancaria<input name="cuenta" list="cuentasBanco" placeholder="Banco y número"><datalist id="cuentasBanco">${cuentasUsadas().map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
          <label class="f">Medio<select name="medio">${opciones(['Transferencia', 'Consignación', 'Cheque', 'PSE', 'Efectivo', 'Otro'].map((x) => [x, x]), 'Transferencia')}</select></label>
          <label class="f">Referencia bancaria<input name="referencia"></label>
          <label class="f">Proyecto (para anticipos)<select name="proyectoId"></select></label>
          <label class="f full">Observaciones<input name="observaciones"></label>
        </div>
        <div class="acciones" style="margin:12px 0 0"><label class="btn peq">Adjuntar comprobante<input type="file" id="adjRecaudo" multiple hidden></label><span id="adjRecLista" class="muted small"></span></div>
        <div class="acciones" style="margin:14px 0 8px"><h3 style="margin-right:auto">Aplicación a facturas</h3><button class="btn peq" id="sugerirApl" type="button">Sugerir: más antiguas primero</button></div>
        <div class="card"><div class="card-body flush" id="aplTabla"></div></div>
        <div class="grid g2"><div id="aplResumen"></div><div class="form" id="destinoExc"><label class="f">El valor no aplicado es<select name="destinoExcedente">${opciones([['anticipo', 'Anticipo del proyecto'], ['saldo_favor', 'Saldo a favor del cliente']], '', 'Seleccione…')}</select></label></div></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Registrar recaudo</button>',
    });
    const f = (n) => m.querySelector(`[name=${n}]`);
    const CAMPOS = ['aplicar', 'renta', 'iva', 'ica'];
    let filas = [];
    const armar = () => {
      const c = f('clienteId').value;
      const emp = f('empresaId').value;
      filas = Object.values(E.facturas)
        .filter((x) => x.clienteId === c && !x.anulada && (!emp || x.empresaId === emp) && N.totalesFactura(x).saldo > 0)
        .sort((a, b) => (a.fechaVencimiento < b.fechaVencimiento ? -1 : a.fechaVencimiento > b.fechaVencimiento ? 1 : a.numero - b.numero))
        .map((x) => {
          const t = N.totalesFactura(x);
          const primera = t.recaudado === 0 && t.retenido === 0;
          return { f: x, saldo: t.saldo, exigible: t.saldoExigible, aplicar: 0, renta: 0, iva: 0, ica: 0, esp: (k) => (primera ? (x.retencionesEsperadas.find((r) => r.tipo === k) || {}).valor || 0 : 0) };
        });
      f('proyectoId').innerHTML = opciones(ordenados(E.proyectos, 'codigo').filter((p) => p.clienteId === c).map((p) => [p.id, p.codigo + ' · ' + p.nombre]), '', c ? 'Ninguno' : 'Primero elija el cliente');
    };
    /** Reparte un valor en las facturas, con sus retenciones esperadas, de la más vieja a la más nueva. */
    const repartir = (valor, solo) => {
      let resto = valor;
      for (const x of filas) {
        CAMPOS.forEach((k) => (x[k] = 0));
        if (resto <= 0 || (solo && x !== solo)) continue;
        const ret = Math.min(x.saldo, x.esp('renta') + x.esp('iva') + x.esp('ica'));
        // Primero lo exigible; la garantía solo si el pago alcanza
        x.aplicar = Math.min(resto, x.saldo - ret);
        if (x.aplicar) ['renta', 'iva', 'ica'].forEach((k) => (x[k] = x.esp(k)));
        resto -= x.aplicar;
      }
    };
    const pintar = () => {
      $('#aplTabla', m).innerHTML = filas.length
        ? `<table class="t"><thead><tr><th>Factura</th><th>Vence</th><th class="right">Saldo</th><th style="width:150px">Pago aplicado</th><th style="width:130px">Ret. fuente</th><th style="width:120px">ReteIVA</th><th style="width:120px">ReteICA</th><th class="right">Saldo final</th></tr></thead><tbody>${filas
            .map(
              (x, i) =>
                `<tr data-i="${i}"><td>${esc(x.f.consecutivo)} <span class="muted small">${esc(codProyecto(x.f.proyectoId))}</span></td><td class="nowrap">${x.f.fechaVencimiento}</td><td class="right num">${$p(x.saldo)}</td>${CAMPOS.map((k) => `<td><input class="num" data-k="${k}" aria-label="${esc(x.f.consecutivo)}: ${{ aplicar: 'pago', renta: 'retención en la fuente', iva: 'ReteIVA', ica: 'ReteICA' }[k]}" value="${enCampo(x[k])}"></td>`).join('')}<td class="right num" data-final></td></tr>`,
            )
            .join('')}</tbody></table>`
        : `<div class="vacio">${f('clienteId').value ? 'El cliente no tiene facturas con saldo. Si es un anticipo, registre el valor y elija el proyecto.' : 'Elija el cliente para ver sus facturas con saldo.'}</div>`;
      $$('#aplTabla input', m).forEach(
        (el) =>
          (el.onchange = () => {
            const tr = el.closest('tr');
            const x = filas[Number(tr.dataset.i)];
            const poner = (k, v) => {
              x[k] = v;
              tr.querySelector(`[data-k=${k}]`).value = enCampo(v);
            };
            try {
              poner(el.dataset.k, N.aCentavos(el.value));
              el.classList.remove('mal');
              // Al aplicar un pago a una factura sin abonos se proponen sus retenciones esperadas
              if (el.dataset.k === 'aplicar' && x.aplicar > 0 && x.renta + x.iva + x.ica === 0) ['renta', 'iva', 'ica'].forEach((k) => poner(k, x.esp(k)));
            } catch (e) {
              el.classList.add('mal');
              x[el.dataset.k] = NaN;
              fallo(e);
            }
            totales();
          }),
      );
      totales();
    };
    const suma = (k) => filas.reduce((s, x) => s + (x[k] || 0), 0);
    const totales = () => {
      $$('#aplTabla tbody tr', m).forEach((tr) => {
        const x = filas[Number(tr.dataset.i)];
        const q = x.saldo - (x.aplicar || 0) - (x.renta || 0) - (x.iva || 0) - (x.ica || 0);
        const td = tr.querySelector('[data-final]');
        td.textContent = $p(q);
        td.classList.toggle('malo', q < 0);
      });
      let valor = 0;
      try {
        valor = N.aCentavos(f('valor').value);
      } catch {
        // se avisa al registrar
      }
      const exc = valor - suma('aplicar');
      $('#aplResumen', m).innerHTML = `<dl class="defs" style="margin-top:12px"><dt>Recibido</dt><dd class="num">${$p(valor)}</dd><dt>Aplicado a facturas</dt><dd class="num">${$p(suma('aplicar'))}</dd><dt>Retenciones practicadas</dt><dd class="num">${$p(suma('renta') + suma('iva') + suma('ica'))}</dd><dt>${exc >= 0 ? 'Sin aplicar' : 'Falta dinero'}</dt><dd class="num ${exc < 0 ? 'malo' : ''}">${$p(exc)}</dd></dl>`;
      $('#destinoExc', m).classList.toggle('hide', exc <= 0);
    };
    f('clienteId').onchange = f('empresaId').onchange = () => (armar(), pintar());
    f('valor').onchange = totales;
    $('#sugerirApl', m).onclick = () =>
      accion(null, async () => {
        const v = dinero(f('valor').value, 'Valor recibido');
        if (!v) throw new Error('Escriba primero el valor recibido.');
        repartir(v);
        pintar();
      });
    $('#adjRecaudo', m).onchange = (ev) =>
      accion(null, async () => {
        for (const a of ev.target.files) adjuntos.push(await guardarDocumento(a));
        ev.target.value = '';
        $('#adjRecLista', m).textContent = adjuntos.map((a) => a.nombre).join(', ');
      });
    armar();
    const sel = filas.find((x) => x.f.id === facturaId);
    if (sel) {
      const ret = sel.esp('renta') + sel.esp('iva') + sel.esp('ica');
      const v = Math.max(0, (sel.exigible || sel.saldo) - ret);
      repartir(v, sel);
      f('valor').value = enCampo(v);
    }
    pintar();
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (!d.clienteId) throw new Error('Elija el cliente.');
        const mal = filas.find((x) => CAMPOS.some((k) => Number.isNaN(x[k])));
        if (mal) throw new Error(`Revise los valores de la factura ${mal.f.consecutivo}.`);
        const aplicaciones = filas.filter((x) => x.aplicar > 0).map((x) => ({ facturaId: x.f.id, valor: x.aplicar }));
        const retenciones = filas.flatMap((x) =>
          ['renta', 'iva', 'ica']
            .filter((k) => x[k] > 0)
            .map((k) => {
              const esp = x.f.retencionesEsperadas.find((r) => r.tipo === k);
              return { facturaId: x.f.id, tipo: k, base: esp ? esp.base : 0, ppm: esp ? esp.ppm : 0, valor: x[k] };
            }),
        );
        await emitir('recaudo.registrado', { id: N.nuevoId('rec'), clienteId: d.clienteId, empresaId: d.empresaId, fecha: d.fecha, valor: dinero(d.valor, 'Valor recibido'), cuenta: d.cuenta, medio: d.medio, referencia: d.referencia, proyectoId: d.proyectoId, observaciones: d.observaciones, aplicaciones, retenciones, destinoExcedente: d.destinoExcedente, adjuntos: adjuntos.map(({ hash, nombre, tipo }) => ({ hash, nombre, tipo })) });
        m.cerrar();
        aviso('Recaudo registrado.');
        render();
      });
  }

  function formReversar(id) {
    const r = E.recaudos[id];
    pedirMotivo({
      titulo: 'Reversar recaudo',
      explicacion: `Recaudo de <b class="num">${$p(r.valor)}</b> del ${r.fecha} (${esc(nombreCliente(r.clienteId))}). La reversión devuelve el saldo a las facturas y suelta la conciliación; el registro original queda visible.`,
      campos: `<label class="f">Fecha de la reversión<input name="fecha" type="date" max="${hoy()}" value="${hoy()}"></label>`,
      boton: 'Reversar',
      listo: 'Recaudo reversado.',
      hacer: (d) => emitir('recaudo.reversado', { recaudoId: id, ...d }),
    });
  }

  /* ─────────── Cartera ─────────── */
  PANTALLAS.cartera = (st) => {
    st.innerHTML =
      cabeza('Cartera por edades', 'Saldo por cliente según los días de vencimiento al corte. La garantía retenida se cuenta desde su fecha de cobro. Base para el deterioro de cartera (NIIF) y la provisión fiscal (art. 145 E.T.).') +
      `<div class="filtros"><label class="f corta">Fecha de corte<input type="date" id="corte" value="${hoy()}"></label><label class="f">Proyecto<select id="cProyecto">${opciones(ordenados(E.proyectos, 'codigo').map((p) => [p.id, p.codigo + ' · ' + p.nombre]), '', 'Todos')}</select></label>${botonesInforme('cExp')}</div><div id="corteMsg"></div><div class="card"><div class="card-body flush" id="tCartera"></div></div>`;
    const filtro = () => ({ proyectoId: $('#cProyecto').value, ...filtroEmp() });
    const corte = () => $('#corte').value || hoy();
    const pintar = () => {
      const c = N.carteraPorEdades(E, corte(), filtro());
      $('#corteMsg').innerHTML = corte() === hoy() ? '' : `<div class="aviso info">Está viendo la cartera al ${corte()}, no la de hoy.</div>`;
      $('#tCartera').innerHTML = c.filas.length
        ? `<table class="t"><thead><tr><th>Cliente</th>${N.TRAMOS.map((t) => `<th class="right">${t.nombre}</th>`).join('')}<th class="right">Total</th></tr></thead><tbody>${c.filas
            .map((f) => `<tr class="click" data-cliente="${esc(f.clienteId)}"><td>${esc(nombreCliente(f.clienteId))}</td>${N.TRAMOS.map((t) => `<td class="right num">${f[t.clave] ? $p(f[t.clave]) : ''}</td>`).join('')}<td class="right num"><b>${$p(f.total)}</b></td></tr>`)
            .join('')}</tbody><tfoot><tr><td>Total</td>${N.TRAMOS.map((t) => `<td class="right num">${$p(c.totales[t.clave])}</td>`).join('')}<td class="right num">${$p(c.totales.total)}</td></tr></tfoot></table>`
        : '<div class="vacio">No hay cartera al corte.</div>';
      enlazar($('#tCartera'));
    };
    $('#corte').onchange = $('#cProyecto').onchange = pintar;
    enlazarInforme('cExp', () => INFORMES.cartera.hacer({ hasta: corte(), ...filtro() }));
    pintar();
  };

  function estadoCuenta(clienteId) {
    const c = E.clientes[clienteId];
    const m = ventana({
      titulo: `Estado de cuenta · ${c.razonSocial}`,
      clase: 'ancho',
      sinPreguntar: true,
      cuerpo: `<div class="filtros"><p class="muted" style="margin:0;flex:1" id="ecSub"></p><label class="f corta">Hasta<input type="date" id="ecHasta" value="${hoy()}" max="${hoy()}"></label></div><div class="card"><div class="card-body flush" id="ecTabla"></div></div>`,
      pie: `${botonesInforme('ecExp')}${tieneRol('facturacion', 'tesoreria', 'administrador') ? '<button class="btn" data-editar>Datos del cliente</button>' : ''}${tieneRol('tesoreria') ? '<button class="btn pri" data-pago>Registrar pago</button>' : ''}`,
    });
    const hasta = () => $('#ecHasta', m).value || hoy();
    const pintar = () => {
      const ec = N.estadoCuentaCliente(E, clienteId, hasta(), EMPRESA || undefined);
      $('#ecSub', m).innerHTML = `${esc(c.tipoDocumento)} ${esc(c.documento)}${c.dv !== null ? '-' + c.dv : ''} · plazo ${c.plazoDias} días${EMPRESA ? ` · ${esc(nombreEmpresa(EMPRESA))}` : ''}${ec.saldoFavor ? ` · <b>saldo a favor / anticipos ${$p(ec.saldoFavor)}</b>` : ''}`;
      tablaLarga($('#ecTabla', m), {
        lista: ec.filas,
        vacio: 'Sin movimientos.',
        cabecera: '<th>Fecha</th><th>Movimiento</th><th>Documento</th><th class="right">Cargo</th><th class="right">Abono</th><th class="right">Saldo</th>',
        fila: (x) => `<tr><td class="nowrap">${x.fecha}</td><td>${esc(x.tipo)}</td><td>${x.facturaId ? `<a href="#" data-factura="${esc(x.facturaId)}">${esc(x.doc)}</a>` : esc(x.doc)}</td><td class="right num">${x.cargo ? $p(x.cargo) : ''}</td><td class="right num">${x.abono ? $p(x.abono) : ''}</td><td class="right num">${$p(x.saldo)}</td></tr>`,
        pie: `<td colspan="5">Saldo al ${hasta()}</td><td class="right num">${$p(ec.saldo)}</td>`,
      });
    };
    $('#ecHasta', m).onchange = pintar;
    pintar();
    enlazarInforme('ecExp', () => informeEstadoCuenta(clienteId, hasta()), m);
    if (m.querySelector('[data-pago]')) m.querySelector('[data-pago]').onclick = () => (m.cerrar(), formRecaudo(clienteId));
    if (m.querySelector('[data-editar]')) m.querySelector('[data-editar]').onclick = () => (m.cerrar(), formCliente(clienteId));
  }

  /* ─────────── Proyectos ─────────── */
  PANTALLAS.proyectos = (st) => {
    const res = N.resumenProyectos(E, filtroEmp()).filter((p) => !EMPRESA || !E.proyectos[p.proyectoId].empresaId || E.proyectos[p.proyectoId].empresaId === EMPRESA);
    st.innerHTML =
      cabeza('Proyectos', 'Qué se ha facturado y cobrado de cada proyecto frente a su valor contratado.', tieneRol('facturacion', 'administrador') ? '<button class="btn pri" id="nuevoProyecto">Nuevo proyecto</button>' : '') +
      `<div class="filtros">${botonesInforme('pExp')}</div><div class="card"><div class="card-body flush">${
        res.length
          ? `<table class="t"><thead><tr><th>Proyecto</th><th>Cliente</th><th class="right">Contratado</th><th class="right">Facturado neto</th><th>% facturado</th><th class="right">Recaudado</th><th class="right">Retenciones</th><th class="right">Por cobrar</th><th class="right">Garantía</th><th class="right">Anticipo sin amortizar</th><th class="right">Por facturar</th></tr></thead><tbody>${res
              .map(
                (p) =>
                  `<tr class="click" data-proyecto="${esc(p.proyectoId)}"><td><b>${esc(p.codigo)}</b> ${esc(p.nombre)} ${E.proyectos[p.proyectoId].estado !== 'activo' ? `<span class="tag">${esc(E.proyectos[p.proyectoId].estado)}</span>` : ''}</td><td>${esc(nombreCliente(p.clienteId))}</td><td class="right num">${p.valorContratado ? $p(p.valorContratado) : '—'}${p.valorContratado ? `<div class="small muted">${p.valorIncluyeIva ? 'con IVA' : 'sin IVA'}</div>` : ''}</td><td class="right num">${$p(p.facturadoNeto)}</td><td><div class="barra ${p.pctFacturado > 1 ? 'pasada' : ''}" title="${pctTxt(p.pctFacturado)}"><i style="width:${Math.max(0, Math.min(100, (p.pctFacturado || 0) * 100))}%"></i></div><span class="small ${p.pctFacturado > 1 ? 'malo' : 'muted'}">${pctTxt(p.pctFacturado)}</span></td><td class="right num">${$p(p.recaudado)}</td><td class="right num">${$p(p.retenido)}</td><td class="right num">${$p(p.porCobrar)}</td><td class="right num">${$p(p.garantiaRetenida)}</td><td class="right num">${$p(p.anticipoDisponible)}</td><td class="right num">${p.porFacturar === null ? '—' : $p(p.porFacturar)}</td></tr>`,
              )
              .join('')}</tbody></table>`
          : '<div class="vacio">Aún no hay proyectos. Cada factura debe pertenecer a uno.</div>'
      }</div></div>`;
    if ($('#nuevoProyecto')) $('#nuevoProyecto').onclick = () => formProyecto();
    enlazarInforme('pExp', () => INFORMES.proyectos.hacer({}));
    enlazar(st);
  };

  function formProyecto(id) {
    const p = id ? E.proyectos[id] : null;
    const editable = tieneRol('facturacion', 'administrador');
    const m = ventana({
      titulo: p ? `Proyecto ${p.codigo}` : 'Nuevo proyecto',
      sinPreguntar: !editable,
      cuerpo: `<div class="form">
        <label class="f">Código<input name="codigo" value="${esc(p ? p.codigo : '')}" ${p ? 'readonly' : ''}></label>
        <label class="f full">Nombre<input name="nombre" value="${esc(p ? p.nombre : '')}"></label>
        <label class="f">Cliente<select name="clienteId" ${p ? 'disabled' : ''}>${opciones(p ? [[p.clienteId, nombreCliente(p.clienteId)]] : clientesActivos(), p ? p.clienteId : '', 'Seleccione…')}</select></label>
        <label class="f">Empresa que factura<select name="empresaId">${opciones(Object.values(E.empresas).map((x) => [x.id, x.razonSocial]), p ? p.empresaId : EMPRESA, 'Cualquiera')}</select></label>
        <label class="f">Municipio de la obra<input name="municipio" value="${esc(p ? p.municipio : '')}" placeholder="El de la empresa"><span class="ayuda">Define la tarifa de ReteICA.</span></label>
        <label class="f">Contrato / orden<input name="contrato" value="${esc(p ? p.contrato : '')}"></label>
        <label class="f">Valor contratado<input name="valorContratado" class="num" value="${p ? enCampo(p.valorContratado) : ''}"></label>
        <label class="f">Ese valor<select name="valorIncluyeIva">${opciones([['no', 'No incluye IVA'], ['si', 'Incluye IVA']], p && p.valorIncluyeIva ? 'si' : 'no')}</select><span class="ayuda">El avance se mide igual.</span></label>
        <label class="f">Anticipo pactado<input name="anticipoPactado" class="num" value="${p ? enCampo(p.anticipoPactado) : ''}"></label>
        <label class="f">Retención de garantía (%)<input name="garantia" inputmode="decimal" value="${p && p.garantiaPpm ? (p.garantiaPpm / 10000).toString().replace('.', ',') : ''}"></label>
        <label class="f">Concepto de retención en la fuente<select name="conceptoRetencion">${opciones(conceptosLista(), p ? p.conceptoRetencion : '', 'El de la empresa')}</select></label>
        <label class="f">Centro de costo<input name="centroCosto" value="${esc(p ? p.centroCosto : '')}"></label>
        <label class="f">Inicio<input name="fechaInicio" type="date" value="${p ? p.fechaInicio : ''}"></label>
        <label class="f">Fin<input name="fechaFin" type="date" value="${p ? p.fechaFin : ''}"></label>
        ${p ? `<label class="f">Estado<select name="estado">${opciones([['activo', 'Activo'], ['suspendido', 'Suspendido'], ['terminado', 'Terminado'], ['liquidado', 'Liquidado']], p.estado)}</select></label>` : ''}
      </div>`,
      pie: editable ? `<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>${p ? 'Guardar cambios' : 'Crear proyecto'}</button>` : '<button class="btn" data-cerrar>Cerrar</button>',
    });
    if (!editable) return void $$('input,select', m).forEach((x) => (x.disabled = true));
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (!d.clienteId) throw new Error('Elija el cliente.');
        const comun = { nombre: d.nombre, contrato: d.contrato, empresaId: d.empresaId, municipio: d.municipio, valorContratado: dinero(d.valorContratado, 'Valor contratado'), valorIncluyeIva: d.valorIncluyeIva === 'si', anticipoPactado: dinero(d.anticipoPactado, 'Anticipo pactado'), garantiaPpm: d.garantia ? N.aPpm(d.garantia) : 0, conceptoRetencion: d.conceptoRetencion, centroCosto: d.centroCosto, fechaInicio: d.fechaInicio, fechaFin: d.fechaFin };
        if (p) await emitir('proyecto.actualizado', { id: p.id, ...comun, estado: d.estado });
        else await emitir('proyecto.registrado', { id: N.nuevoId('pro'), codigo: d.codigo, clienteId: d.clienteId, ...comun });
        m.cerrar();
        aviso('Proyecto guardado.');
        render();
      });
  }

  /* ─────────── Clientes ─────────── */
  PANTALLAS.clientes = (st) => {
    const saldos = {};
    for (const f of Object.values(E.facturas)) if (deEmpresa(f)) saldos[f.clienteId] = (saldos[f.clienteId] || 0) + N.totalesFactura(f).saldo;
    const edita = tieneRol('facturacion', 'tesoreria', 'administrador');
    st.innerHTML =
      cabeza('Clientes', 'Datos tributarios de cada cliente: definen qué retenciones se esperan y el plazo de pago.', edita ? '<button class="btn pri" id="nuevoCliente">Nuevo cliente</button>' : '') +
      `<div class="filtros"><label class="f">Buscar<input id="cTexto" placeholder="Nombre o documento"></label></div><div class="card"><div class="card-body flush" id="tClientes"></div></div>`;
    const pintar = () => {
      const pal = N.normalizar($('#cTexto').value).split(' ').filter(Boolean);
      tablaLarga($('#tClientes'), {
        lista: ordenados(E.clientes, 'razonSocial').filter((c) => pal.every((x) => N.normalizar(c.razonSocial + ' ' + c.documento).includes(x))),
        vacio: Object.keys(E.clientes).length ? 'Ningún cliente coincide.' : 'Aún no hay clientes.',
        cabecera: '<th>Cliente</th><th>Documento</th><th>Retiene</th><th>Plazo</th><th class="right">Saldo</th><th></th>',
        fila: (c) => `<tr><td><b>${esc(c.razonSocial)}</b> ${c.activo ? '' : '<span class="tag">Inactivo</span>'}${c.granEmpresa ? ' <span class="tag info">Gran empresa</span>' : ''}</td><td class="nowrap">${esc(c.tipoDocumento)} ${esc(c.documento)}${c.dv !== null ? '-' + c.dv : ''}</td><td>${[c.retieneRenta && 'Renta', c.retieneIva && 'IVA', c.retieneIca && 'ICA'].filter(Boolean).join(' · ') || '—'}</td><td class="nowrap">${c.plazoDias} días</td><td class="right num">${$p(saldos[c.id] || 0)}</td><td class="nowrap"><button class="btn peq" data-ver="${esc(c.id)}">Estado de cuenta</button> ${edita || tieneRol('aprobador') ? `<button class="btn peq" data-editar="${esc(c.id)}">${edita ? 'Editar' : 'Ver'}</button>` : ''}</td></tr>`,
        alPintar: (t) => {
          $$('[data-ver]', t).forEach((b) => (b.onclick = () => estadoCuenta(b.dataset.ver)));
          $$('[data-editar]', t).forEach((b) => (b.onclick = () => formCliente(b.dataset.editar)));
        },
      });
    };
    $('#cTexto').oninput = pintar;
    pintar();
    if ($('#nuevoCliente')) $('#nuevoCliente').onclick = () => formCliente();
  };

  const TIPOS_DOC = [['NIT', 'NIT'], ['CC', 'Cédula de ciudadanía'], ['CE', 'Cédula de extranjería'], ['PAS', 'Pasaporte'], ['PPT', 'Permiso por protección temporal'], ['NIT_EXT', 'NIT de otro país']];

  function formCliente(id) {
    const c = id ? E.clientes[id] : null;
    const edita = tieneRol('facturacion', 'tesoreria', 'administrador');
    const corrige = c && tieneRol('administrador', 'aprobador');
    const chk = (n, t, v) => `<label class="f check full"><input type="checkbox" name="${n}" ${v ? 'checked' : ''}> ${t}</label>`;
    const ct = (c && c.contactos[0]) || {};
    const m = ventana({
      titulo: c ? c.razonSocial : 'Nuevo cliente',
      sinPreguntar: !edita,
      cuerpo: `<div class="form">
        <label class="f">Tipo de documento<select name="tipoDocumento" ${c ? 'disabled' : ''}>${opciones(TIPOS_DOC, c ? c.tipoDocumento : 'NIT')}</select></label>
        <label class="f">Número<input name="documento" value="${esc(c ? c.documento : '')}" ${c ? 'readonly' : ''}>${corrige ? '<a href="#" class="small" id="corregirDoc">Corregir el documento</a>' : ''}</label>
        <label class="f">DV<input name="dv" value="${c && c.dv !== null ? c.dv : ''}" ${c ? 'readonly' : ''} maxlength="1"><span class="ayuda" id="dvCalc"></span></label>
        <label class="f full">Razón social o nombre<input name="razonSocial" value="${esc(c ? c.razonSocial : '')}"></label>
        <label class="f">Municipio<input name="municipio" value="${esc(c ? c.municipio : 'Bogotá D.C.')}"></label>
        <label class="f">Dirección<input name="direccion" value="${esc(c ? c.direccion : '')}"></label>
        <label class="f">Plazo de pago (días)<input name="plazoDias" inputmode="numeric" value="${c ? c.plazoDias : 30}"></label>
        <label class="f">Correo de cobro<input name="correo" value="${esc(ct.correo)}"></label>
        <label class="f">Contacto<input name="contacto" value="${esc(ct.nombre)}"></label>
        <label class="f">Teléfono<input name="telefono" value="${esc(ct.telefono)}"></label>
        ${chk('retieneRenta', 'Es agente de retención en la fuente (renta)', c && c.retieneRenta)}
        ${chk('retieneIva', 'Es agente retenedor de IVA (gran contribuyente, entidad pública u otro designado)', c && c.retieneIva)}
        ${chk('retieneIca', 'Es agente retenedor de ICA', c && c.retieneIca)}
        ${chk('granEmpresa', 'Es gran empresa (aplica Ley 2024 de 2020 de pago a mipymes en 60 días)', c && c.granEmpresa)}
        ${chk('autorizacionDatos', 'Hay autorización para el tratamiento de datos personales de sus contactos (Ley 1581 de 2012)', c && c.autorizacionDatos)}
        ${c ? chk('activo', 'Activo', c.activo) : ''}
      </div>`,
      pie: edita ? '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>' : '<button class="btn" data-cerrar>Cerrar</button>',
    });
    const f = (n) => m.querySelector(`[name=${n}]`);
    if (corrige)
      $('#corregirDoc', m).onclick = (ev) => {
        ev.preventDefault();
        m.cerrar();
        const mm = pedirMotivo({
          titulo: `Corregir el documento de ${c.razonSocial}`,
          explicacion: 'Para cuando el documento se digitó mal. Las facturas y pagos ya registrados siguen siendo de este mismo cliente.',
          campos: `<label class="f">Tipo<select name="tipoDocumento">${opciones(TIPOS_DOC, c.tipoDocumento)}</select></label><label class="f">Número correcto<input name="documento" value="${esc(c.documento)}"></label><label class="f">DV<input name="dv" maxlength="1" value="${c.dv ?? ''}"></label>`,
          boton: 'Corregir',
          listo: 'Documento corregido.',
          hacer: (d) => emitir('cliente.documento_corregido', { id: c.id, tipoDocumento: d.tipoDocumento, documento: d.documento, dv: d.dv === '' ? undefined : Number(d.dv), motivo: d.motivo }),
        });
        ponerDv(mm.querySelector('[name=documento]'), mm.querySelector('[name=dv]'), mm.querySelector('[name=tipoDocumento]'));
      };
    if (!edita) return void $$('input,select', m).forEach((x) => (x.disabled = true));
    if (!c) ponerDv(f('documento'), f('dv'), f('tipoDocumento'));
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        // Se edita el primer contacto; los demás se conservan
        const primero = d.correo || d.contacto || d.telefono ? [{ nombre: d.contacto, correo: d.correo, telefono: d.telefono }] : [];
        const comun = { razonSocial: d.razonSocial, municipio: d.municipio, direccion: d.direccion, plazoDias: Number(d.plazoDias), retieneRenta: d.retieneRenta, retieneIva: d.retieneIva, retieneIca: d.retieneIca, granEmpresa: d.granEmpresa, autorizacionDatos: d.autorizacionDatos, contactos: [...primero, ...(c ? c.contactos.slice(1) : [])] };
        if (!d.razonSocial) throw new Error('Escriba la razón social o el nombre.');
        if (c) await emitir('cliente.actualizado', { id: c.id, ...comun, activo: d.activo });
        else await emitir('cliente.registrado', { id: N.nuevoId('cli'), tipoDocumento: d.tipoDocumento, documento: d.documento, dv: d.dv === '' ? undefined : Number(d.dv), ...comun });
        m.cerrar();
        aviso('Cliente guardado.');
        render();
      });
  }

  /** El dígito de verificación se calcula solo mientras se escribe el NIT. */
  function ponerDv(doc, dv, tipo) {
    const poner = () => {
      const nit = N.limpiarNit(doc.value);
      if (tipo && tipo.value !== 'NIT') dv.value = '';
      else if (/^\d{5,}$/.test(nit)) dv.value = N.digitoVerificacion(nit);
    };
    doc.oninput = poner;
    if (tipo) tipo.onchange = poner;
  }

  /* ─────────── Retenciones ─────────── */
  PANTALLAS.retenciones = (st) => {
    const pend = certificadosPendientes();
    const anios = [...new Set([hoy().slice(0, 4), ...Object.values(E.recaudos).map((r) => r.fecha.slice(0, 4))])].sort().reverse();
    let anio = pref.get('anioRet', anios[0]);
    if (!anios.includes(anio)) anio = anios[0];
    const todas = retencionesDe({ desde: anio + '-01-01', hasta: anio + '-12-31' });
    const suma = (t) => todas.filter((x) => x.tipo === t).reduce((s, x) => s + x.valor, 0);
    st.innerHTML =
      cabeza('Retenciones', 'Lo que los clientes descontaron al pagar. Contabilidad las toma como anticipos de renta, IVA e ICA, y necesita el certificado de cada una.') +
      `<div class="filtros"><label class="f corta">Año<select id="anioRet">${opciones(anios.map((x) => [x, x]), anio)}</select></label>${botonesInforme('retExp')}</div>
      <div class="grid g3">${kpi('Retención en la fuente', $p(suma('renta')), anio)}${kpi('ReteIVA', $p(suma('iva')), anio)}${kpi('ReteICA', $p(suma('ica')), anio)}</div>
      <div class="card"><div class="card-head"><h2>Pendientes de certificado (${pend.length})</h2></div><div class="card-body flush" id="tPend"></div></div>`;
    $('#anioRet').onchange = () => (pref.set('anioRet', $('#anioRet').value), render());
    enlazarInforme('retExp', () => INFORMES.retenciones.hacer({ desde: anio + '-01-01', hasta: anio + '-12-31' }));
    tablaLarga($('#tPend'), {
      lista: pend.sort((a, b) => (a.fecha < b.fecha ? -1 : 1)),
      vacio: 'Todas las retenciones tienen certificado.',
      cabecera: '<th>Fecha</th><th>Cliente</th><th>Factura</th><th>Tipo</th><th class="right">Valor</th><th></th>',
      fila: (x) => `<tr><td class="nowrap">${x.fecha}</td><td>${esc(nombreCliente(x.clienteId))}</td><td>${esc(facDe(x.facturaId).consecutivo)}</td><td>${TIPO_RET[x.tipo]}</td><td class="right num">${$p(x.valor)}</td><td>${tieneRol('tesoreria', 'facturacion') ? `<button class="btn peq" data-cert="${esc(x.recaudoId)}|${esc(x.id)}">Registrar certificado</button>` : ''}</td></tr>`,
      alPintar: (t) => $$('[data-cert]', t).forEach((b) => (b.onclick = () => formCertificado(...b.dataset.cert.split('|')))),
    });
  };

  /** Un certificado suele cubrir varias retenciones del mismo cliente y tipo: se marcan todas de una vez. */
  function formCertificado(recaudoId, retencionId) {
    const pend = certificadosPendientes();
    const esta = pend.find((x) => x.id === retencionId);
    if (!esta) return aviso('Esa retención ya tiene certificado.', true);
    const iguales = pend.filter((x) => x.clienteId === esta.clienteId && x.tipo === esta.tipo);
    let archivo = '';
    const m = ventana({
      titulo: `Certificado de ${TIPO_RET[esta.tipo]}`,
      cuerpo: `<p>${esc(nombreCliente(esta.clienteId))}. Marque todas las retenciones que cubre el certificado.</p><div class="card"><div class="card-body flush"><table class="t"><tbody>${iguales.map((x) => `<tr><td style="width:34px"><input type="checkbox" data-ret-id="${esc(x.recaudoId)}|${esc(x.id)}" aria-label="Incluir ${esc(facDe(x.facturaId).consecutivo)}" ${x.id === retencionId ? 'checked' : ''}></td><td class="nowrap">${x.fecha}</td><td>${esc(facDe(x.facturaId).consecutivo)}</td><td class="right num">${$p(x.valor)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="3">Total del certificado</td><td class="right num" id="certTotal"></td></tr></tfoot></table></div></div><div class="form"><label class="f">Fecha de recibo<input name="fecha" type="date" max="${hoy()}" value="${hoy()}"></label><label class="f">Número<input name="numero"></label><label class="f">Período<input name="periodo" placeholder="2026 o 2026-03"></label><label class="f full">Archivo<input type="file" id="certArch"></label></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Registrar</button>',
    });
    const marcadas = () => $$('[data-ret-id]', m).filter((x) => x.checked).map((x) => iguales.find((y) => `${y.recaudoId}|${y.id}` === x.dataset.retId));
    const sumar = () => ($('#certTotal', m).textContent = $p(marcadas().reduce((s, x) => s + x.valor, 0)));
    $$('[data-ret-id]', m).forEach((x) => (x.onchange = sumar));
    sumar();
    $('#certArch', m).onchange = (ev) => accion(m.querySelector('[data-ok]'), async () => (archivo = ev.target.files[0] ? (await guardarDocumento(ev.target.files[0])).hash : ''));
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        const l = marcadas();
        if (!l.length) throw new Error('Marque al menos una retención.');
        for (const x of l) await emitir('retencion.certificada', { recaudoId: x.recaudoId, retencionId: x.id, fecha: d.fecha, numero: d.numero, periodo: d.periodo, archivo });
        m.cerrar();
        aviso(l.length > 1 ? `Certificado registrado para ${l.length} retenciones.` : 'Certificado registrado.');
        render();
      });
  }

  /* ─────────── Conciliación bancaria ─────────── */
  PANTALLAS.conciliacion = (st) => {
    const todo = N.parejasBanco(E);
    const mia = (r) => deEmpresa(r);
    const b = { ...todo, recs: todo.recs.filter(mia), seguras: todo.seguras.filter((x) => mia(x.r)), dudosas: todo.dudosas.filter((x) => mia(x.r)), sin: todo.sin.filter((x) => mia(x.r)), grupos: todo.grupos.filter((g) => g.recs.every(mia)) };
    const puede = tieneRol('tesoreria');
    const mov = (x) => `${x.fecha} · ${esc(x.descripcion.slice(0, 40))} · <span class="num">${$p(x.valor)}</span>`;
    const pago = (r) => `<span class="nowrap">${r.fecha}</span> · ${esc(nombreCliente(r.clienteId))} · <span class="num">${$p(r.valor)}</span><div class="small muted">${esc(r.cuenta)} ${esc(r.referencia)}</div>`;
    const btn = (movs, recs, t) => (puede ? `<button class="btn peq" data-conc="${esc(movs.map((x) => x.id).join(','))}|${esc(recs.map((x) => x.id).join(','))}">${t}</button>` : '');
    const filas = [
      ...b.seguras.map((x) => `<tr><td>${pago(x.r)}</td><td>${mov(x.c[0])}</td><td>${btn([x.c[0]], [x.r], 'Conciliar')}</td></tr>`),
      ...b.grupos.map((g) => `<tr><td>${g.recs.map(pago).join('')}</td><td>${g.movs.map((x) => `<div>${mov(x)}</div>`).join('')}<div class="small muted">Suman lo mismo: ${g.recs.length > 1 ? 'varios pagos en una consignación' : 'un pago que llegó en partes'}</div></td><td>${btn(g.movs, g.recs, 'Conciliar juntos')}</td></tr>`),
      ...b.dudosas.map((x) => `<tr><td>${pago(x.r)}</td><td>${x.c.map((c) => `<div class="opcion">${mov(c)} ${btn([c], [x.r], 'Es este')}</div>`).join('')}<div class="small muted">Hay más de una posibilidad: elija</div></td><td></td></tr>`),
      ...b.sin.map((x) => `<tr><td>${pago(x.r)}</td><td><span class="muted small">Sin coincidencias en el extracto</span></td><td>${puede && b.movs.length ? `<button class="btn peq" data-mano="${esc(x.r.id)}">Buscar a mano</button>` : ''}</td></tr>`),
    ];
    st.innerHTML =
      cabeza('Conciliación bancaria', 'Cruce de cada recaudo registrado con el movimiento del extracto. Un recaudo sin movimiento bancario no debe darse por cobrado.', puede ? `${b.seguras.length ? `<button class="btn" id="concTodas">Conciliar las ${b.seguras.length} seguras</button>` : ''}<label class="btn pri">Importar extracto (CSV)<input type="file" id="extracto" accept=".csv,.txt" hidden></label>` : '') +
      `<div class="aviso info">El extracto se importa como CSV. Si la primera fila tiene los títulos (<b>fecha, descripción, referencia, valor</b> o <b>crédito</b>), se reconocen en cualquier orden; si no, se toman en ese orden. Solo entran los créditos.</div>
      <div class="card"><div class="card-head"><h2>Recaudos por conciliar (${b.recs.length})</h2></div><div class="card-body flush">${filas.length ? `<table class="t"><thead><tr><th>Recaudo</th><th>En el banco</th><th></th></tr></thead><tbody>${filas.slice(0, 200).join('')}</tbody>${filas.length > 200 ? `<tfoot><tr><td colspan="3">y ${filas.length - 200} más</td></tr></tfoot>` : ''}</table>` : '<div class="vacio">Todo conciliado.</div>'}</div></div>
      <div class="card"><div class="card-head"><h2>Créditos del extracto sin recaudo (${b.movs.length})</h2></div><div class="card-body flush" id="tMovs"></div></div>`;
    tablaLarga($('#tMovs'), {
      lista: b.movs.sort((x, y) => (x.fecha < y.fecha ? 1 : -1)),
      vacio: 'No hay créditos pendientes.',
      cabecera: '<th>Fecha</th><th>Cuenta</th><th>Descripción</th><th class="right">Valor</th>',
      fila: (x) => `<tr><td class="nowrap">${x.fecha}</td><td>${esc(x.cuenta)}</td><td>${esc(x.descripcion)} <span class="small muted">${esc(x.referencia)}</span></td><td class="right num">${$p(x.valor)}</td></tr>`,
    });
    $$('[data-conc]', st).forEach(
      (q) =>
        (q.onclick = () =>
          accion(q, async () => {
            const [movs, recs] = q.dataset.conc.split('|').map((x) => x.split(','));
            await emitir('banco.conciliado', { movimientoIds: movs, recaudoIds: recs });
            render();
          })),
    );
    $$('[data-mano]', st).forEach((q) => (q.onclick = () => formConciliar(q.dataset.mano)));
    if ($('#concTodas'))
      $('#concTodas').onclick = (ev) =>
        accion(ev.target, async () => {
          let n = 0;
          try {
            for (const x of b.seguras) {
              await emitir('banco.conciliado', { movimientoIds: [x.c[0].id], recaudoIds: [x.r.id] });
              n++;
            }
          } finally {
            render();
          }
          aviso(`${n} recaudos conciliados.`);
        });
    if ($('#extracto'))
      $('#extracto').onchange = (ev) =>
        accion(null, async () => {
          const texto = await leerTexto(ev.target.files[0]);
          ev.target.value = '';
          const cuenta = await pedirTexto('Cuenta del extracto', '¿De qué cuenta bancaria es este extracto? (banco y número)', { sugerencias: cuentasUsadas(), ayuda: 'Escríbala igual que en los recaudos: solo se cruzan pagos y movimientos de la misma cuenta.' });
          if (!cuenta) return;
          const movimientos = await leerExtracto(texto, cuenta);
          if (!movimientos.length) throw new Error('No se encontraron créditos en el archivo.');
          for (let i = 0; i < movimientos.length; i += 2000) await emitir('banco.movimientos_importados', { cuenta, movimientos: movimientos.slice(i, i + 2000) });
          aviso(`${movimientos.length} créditos leídos del extracto.${movimientos.omitidas ? ` ${movimientos.omitidas} renglones no se entendieron y se omitieron: revíselos en el archivo.` : ''}`, !!movimientos.omitidas);
          render();
        });
  };

  /** Conciliar a mano: elegir uno o varios movimientos; la diferencia es la comisión que cobró el banco. */
  function formConciliar(recaudoId) {
    const r = E.recaudos[recaudoId];
    const movs = Object.values(E.movimientosBanco)
      .filter((x) => !x.recaudoId && x.valor > 0 && Math.abs(N.diasEntre(x.fecha, r.fecha)) <= 30 && x.valor <= r.valor)
      .sort((a, b) => Math.abs(a.valor - r.valor) - Math.abs(b.valor - r.valor))
      .slice(0, 50);
    if (!movs.length) return aviso('No hay movimientos cercanos (30 días) que puedan corresponder a ese pago.', true);
    const m = ventana({
      titulo: `Conciliar el pago de ${N.formatoPesos(r.valor)}`,
      cuerpo: `<p>${r.fecha} · ${esc(nombreCliente(r.clienteId))} · ${esc(r.cuenta)}</p><div class="card"><div class="card-body flush"><table class="t"><tbody>${movs.map((x) => `<tr><td style="width:34px"><input type="checkbox" data-mov="${esc(x.id)}" aria-label="Movimiento del ${x.fecha}"></td><td class="nowrap">${x.fecha}</td><td>${esc(x.descripcion)}<div class="small muted">${esc(x.cuenta)} ${esc(x.referencia)}</div></td><td class="right num">${$p(x.valor)}</td></tr>`).join('')}</tbody></table></div></div><div id="difMov"></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok disabled>Conciliar</button>',
    });
    const elegidos = () => $$('[data-mov]', m).filter((x) => x.checked).map((x) => E.movimientosBanco[x.dataset.mov]);
    const dif = () => r.valor - elegidos().reduce((s, x) => s + x.valor, 0);
    const ver = () => {
      const n = elegidos().length;
      const d = dif();
      const bien = n && d >= 0 && d <= Math.round(r.valor * 0.1);
      m.querySelector('[data-ok]').disabled = !bien;
      $('#difMov', m).innerHTML = !n ? '' : d === 0 ? '<div class="aviso ok">Suma exacta.</div>' : bien ? `<div class="aviso warn">Faltan ${$p(d)}. Si concilia, quedan registrados como <b>comisión del banco</b>.</div>` : `<div class="aviso bad">La diferencia es de ${$p(d)}: no parece ser el mismo pago.</div>`;
    };
    $$('[data-mov]', m).forEach((x) => (x.onchange = ver));
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        await emitir('banco.conciliado', { movimientoIds: elegidos().map((x) => x.id), recaudoIds: [r.id], comision: dif() });
        m.cerrar();
        aviso('Conciliado.');
        render();
      });
  }

  /** Los bancos entregan archivos en UTF-8 o en la codificación vieja de Windows. */
  async function leerTexto(archivo) {
    const b = await archivo.arrayBuffer();
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch {
      return new TextDecoder('windows-1252').decode(b);
    }
  }

  async function leerExtracto(texto, cuenta) {
    const lineas = texto.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    if (!lineas.length) return [];
    const veces = (c) => lineas.slice(0, 10).reduce((s, l) => s + l.split(c).length - 1, 0);
    const sep = [';', '\t', ','].sort((a, b) => veces(b) - veces(a))[0];
    // Un separador dentro de comillas es parte del texto
    const partir = (l) => {
      const out = [''];
      let en = false;
      for (const c of l) {
        if (c === '"') en = !en;
        else if (c === sep && !en) out.push('');
        else out[out.length - 1] += c;
      }
      return out.map((x) => x.trim());
    };
    let col = { fecha: 0, descripcion: 1, referencia: 2, valor: 3 };
    const RE = { fecha: /^fecha/, descripcion: /descrip|concepto|detalle|transaccion|movimiento/, referencia: /referenc|documento|comprobante/, credito: /credito|abono|ingreso|consignacion|entrada/, valor: /valor|monto|importe/ };
    const out = [];
    const vistos = {};
    let omitidas = 0;
    for (const l of lineas) {
      const c = partir(l);
      const t = c.map(N.normalizar);
      if (t.some((x) => RE.fecha.test(x)) && t.some((x) => RE.valor.test(x) || RE.credito.test(x))) {
        const b = (k) => t.findIndex((x) => RE[k].test(x));
        const cr = t.findIndex((x) => RE.credito.test(x));
        col = { fecha: b('fecha'), descripcion: b('descripcion'), referencia: b('referencia'), valor: cr >= 0 ? cr : b('valor') };
        continue;
      }
      const g = (k) => (col[k] >= 0 ? c[col[k]] || '' : '');
      let fecha = g('fecha').slice(0, 10).replace(/\//g, '-');
      const d = fecha.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
      if (d) fecha = `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`;
      let valor = null;
      try {
        valor = g('valor') ? N.aCentavos(g('valor').replace(/^\((.*)\)$/, '-$1')) : 0;
      } catch {
        if (/^-/.test(g('valor').replace(/[$\s]/g, ''))) valor = 0; // un débito
      }
      if (!N.esFecha(fecha) || valor === null) {
        // Los renglones de encabezado del banco no cuentan como perdidos
        if (/\d/.test(g('fecha')) && c.length >= 3) omitidas++;
        continue;
      }
      if (valor <= 0) continue;
      const k = `${fecha}|${valor}`;
      vistos[k] = (vistos[k] || 0) + 1;
      const id = 'mb_' + (await sha256Base64(new TextEncoder().encode(`${cuenta}|${fecha}|${g('descripcion')}|${g('referencia')}|${valor}|${vistos[k] - 1}`))).slice(0, 24);
      out.push({ id, fecha, descripcion: g('descripcion'), referencia: g('referencia'), valor });
    }
    return Object.assign(out, { omitidas });
  }

  /* ─────────── Reportes ─────────── */
  /** Informes: cada uno arma sus columnas y filas; de ahí salen el Excel, el PDF y el CSV. */
  const T = (titulo, valor, mas) => ({ titulo, valor, tipo: 'texto', ...mas });

  const F = (titulo, valor) => ({ titulo, valor, tipo: 'fecha' });

  const D = (titulo, valor, suma = true) => ({ titulo, valor, tipo: 'dinero', suma });

  const enPeriodo = (p) => (x) => (!p.desde || x >= p.desde) && (!p.hasta || x <= p.hasta);

  const detalleInforme = (p, mas = '') => [EMPRESA ? nombreEmpresa(EMPRESA) : variasEmpresas() ? 'Todas las empresas' : Object.values(E.empresas).map((x) => `${x.razonSocial} · NIT ${x.nit}-${x.dv}`)[0], p.desde || p.hasta ? `Del ${p.desde && p.desde > '2000-01-01' ? p.desde : 'inicio'} al ${p.hasta || hoy()}` : '', mas].filter(Boolean).join(' · ');

  const docCliente = (id) => (E.clientes[id] ? E.clientes[id].documento + (E.clientes[id].dv !== null ? '-' + E.clientes[id].dv : '') : '');

  const colEmpresa = () => (variasEmpresas() ? [T('Empresa', (x) => nombreEmpresa(x.empresaId))] : []);

  function retencionesDe(p) {
    return Object.values(E.recaudos)
      .filter((r) => !r.reversado && deEmpresa(r) && enPeriodo(p)(r.fecha))
      .flatMap((r) => r.retenciones.filter((x) => !x.porNota).map((x) => ({ ...x, recaudoId: r.id, clienteId: r.clienteId, empresaId: r.empresaId, fecha: r.fecha })))
      .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  }

  const INFORMES = {
    libro: {
      titulo: 'Libro de facturación',
      texto: 'Todas las facturas con su CUFE, base, IVA, notas, recaudos y saldo. Para cuadrar con el proveedor tecnológico y la DIAN.',
      hacer: (p, lista) => {
        const filas = (lista || Object.values(E.facturas).filter((f) => deEmpresa(f) && enPeriodo(p)(f.fechaEmision)).sort((a, b) => (a.fechaEmision < b.fechaEmision ? -1 : a.fechaEmision > b.fechaEmision ? 1 : a.numero - b.numero))).map((f) => ({ ...f, t: N.totalesFactura(f) }));
        const notas = Object.values(E.notas).filter((n) => filas.some((f) => f.id === n.facturaId));
        return {
          nombre: 'libro_facturacion',
          titulo: 'Libro de facturación',
          detalle: detalleInforme(p),
          horizontal: true,
          hojas: [
            {
              nombre: 'Facturas',
              filas,
              columnas: [...colEmpresa(), T('Factura', 'consecutivo'), T('CUFE', 'cufe', { soloExcel: true }), F('Emisión', 'fechaEmision'), F('Vence', 'fechaVencimiento'), T('Cliente', (f) => nombreCliente(f.clienteId)), T('NIT', (f) => docCliente(f.clienteId), { junto: true }), T('Proyecto', (f) => codProyecto(f.proyectoId)), D('Base', (f) => f.baseRetencion ?? f.baseAntesIva), D('IVA', 'iva'), D('Total', 'total'), D('Notas crédito', (f) => f.t.notasCredito), D('Notas débito', (f) => f.t.notasDebito), D('Recaudado', (f) => f.t.recaudado), D('Retenciones', (f) => f.t.retenido), D('Anticipos', (f) => f.t.saldoFavorAplicado), D('Saldo', (f) => f.t.saldo), T('Estado', (f) => N.NOMBRE_ESTADO[N.estadoFactura(f, hoy())])],
            },
            ...(notas.length ? [{ nombre: 'Notas', filas: notas, columnas: [T('Clase', (n) => (n.clase === 'credito' ? 'Crédito' : 'Débito')), T('Nota', (n) => n.prefijo + n.numero), T('CUDE', 'cude', { soloExcel: true }), F('Fecha', 'fecha'), T('Factura', (n) => facDe(n.facturaId).consecutivo), T('Concepto', 'concepto'), T('Descripción', 'descripcion'), D('IVA', 'iva'), D('Valor', 'valor')] }] : []),
          ],
        };
      },
    },
    recaudos: {
      titulo: 'Recaudos del período',
      texto: 'Pagos recibidos con su cuenta, referencia, facturas aplicadas y estado de conciliación.',
      hacer: (p) => ({
        nombre: 'recaudos',
        titulo: 'Recaudos',
        detalle: detalleInforme(p, 'Los reversados aparecen con valor cero'),
        horizontal: true,
        hojas: [
          {
            nombre: 'Recaudos',
            filas: Object.values(E.recaudos).filter((r) => deEmpresa(r) && enPeriodo(p)(r.fecha)).sort((a, b) => (a.fecha < b.fecha ? -1 : 1)),
            columnas: [...colEmpresa(), F('Fecha', 'fecha'), T('Cliente', (r) => nombreCliente(r.clienteId)), T('Cuenta', 'cuenta'), T('Referencia', 'referencia'), T('Medio', 'medio'), D('Recibido', (r) => (r.reversado ? 0 : r.valor)), D('Retenciones', (r) => (r.reversado ? 0 : totalRet(r))), T('Facturas', (r) => r.aplicaciones.map((a) => facDe(a.facturaId).consecutivo).join(' ')), D('Anticipo / a favor', (r) => (r.reversado ? 0 : r.excedente)), T('Estado', (r) => (r.reversado ? `Reversado el ${r.reversado.fecha}` : r.conciliado ? 'Conciliado' : r.valor ? 'Por conciliar' : 'Solo retenciones'))],
          },
        ],
      }),
    },
    cartera: {
      titulo: 'Cartera por edades',
      texto: 'Saldo de cada cliente según los días de vencimiento a la fecha final, con el detalle por factura.',
      soloCorte: true,
      hacer: (p) => {
        const corte = p.hasta || hoy();
        const c = N.carteraPorEdades(E, corte, { ...filtroEmp(), proyectoId: p.proyectoId });
        const det = c.filas.flatMap((x) => x.facturas.map((y) => ({ ...y, f: E.facturas[y.facturaId] })));
        return {
          nombre: 'cartera',
          titulo: 'Cartera por edades',
          detalle: detalleInforme({}, `Corte al ${corte}${p.proyectoId ? ` · proyecto ${codProyecto(p.proyectoId)}` : ''}`),
          horizontal: true,
          hojas: [
            { nombre: 'Por cliente', filas: c.filas, columnas: [T('Cliente', (f) => nombreCliente(f.clienteId)), T('Documento', (f) => docCliente(f.clienteId), { junto: true }), ...N.TRAMOS.map((t) => D(t.nombre, t.clave)), D('Total', 'total')] },
            { nombre: 'Por factura', filas: det, columnas: [T('Cliente', (x) => nombreCliente(x.f.clienteId)), T('Factura', (x) => x.f.consecutivo), T('Proyecto', (x) => codProyecto(x.f.proyectoId)), F('Emisión', (x) => x.f.fechaEmision), F('Vence', (x) => x.f.fechaVencimiento), { titulo: 'Días vencida', valor: 'diasVencida', tipo: 'entero' }, D('Saldo', 'saldo')] },
          ],
        };
      },
    },
    retenciones: {
      titulo: 'Retenciones practicadas',
      texto: 'Lo que los clientes retuvieron de renta, IVA e ICA, con su base, tarifa y certificado. Para las declaraciones.',
      hacer: (p) => {
        const filas = retencionesDe(p);
        const res = {};
        for (const x of filas) {
          const k = `${x.clienteId}|${x.tipo}`;
          res[k] = res[k] || { clienteId: x.clienteId, tipo: x.tipo, base: 0, valor: 0, pendiente: 0 };
          res[k].base += x.base;
          res[k].valor += x.valor;
          if (!x.certificado) res[k].pendiente += x.valor;
        }
        return {
          nombre: 'retenciones',
          titulo: 'Retenciones que practicaron los clientes',
          detalle: detalleInforme(p),
          horizontal: true,
          hojas: [
            { nombre: 'Detalle', filas, columnas: [...colEmpresa(), F('Fecha', 'fecha'), T('Cliente', (x) => nombreCliente(x.clienteId)), T('NIT', (x) => docCliente(x.clienteId), { junto: true }), T('Factura', (x) => facDe(x.facturaId).consecutivo), T('Tipo', (x) => TIPO_RET[x.tipo]), D('Base', 'base', false), { titulo: 'Tarifa %', valor: (x) => x.ppm / 10000, tipo: 'tasa' }, D('Valor', 'valor'), T('Certificado', (x) => (x.certificado ? x.certificado.numero || 'Sí' : 'Pendiente'))] },
            { nombre: 'Por cliente', filas: Object.values(res), columnas: [T('Cliente', (x) => nombreCliente(x.clienteId)), T('NIT', (x) => docCliente(x.clienteId), { junto: true }), T('Tipo', (x) => TIPO_RET[x.tipo]), D('Base', 'base', false), D('Valor', 'valor'), D('Sin certificado', 'pendiente')] },
          ],
        };
      },
    },
    proyectos: {
      titulo: 'Resumen por proyecto',
      texto: 'Contratado, facturado, recaudado, por cobrar y garantías a hoy.',
      sinPeriodo: true,
      hacer: () => ({
        nombre: 'proyectos',
        titulo: 'Resumen por proyecto',
        detalle: detalleInforme({}, `A hoy, ${hoy()}`),
        horizontal: true,
        hojas: [
          {
            nombre: 'Proyectos',
            filas: N.resumenProyectos(E, filtroEmp()).filter((p) => !EMPRESA || !E.proyectos[p.proyectoId].empresaId || E.proyectos[p.proyectoId].empresaId === EMPRESA),
            columnas: [T('Código', 'codigo'), T('Proyecto', 'nombre'), T('Cliente', (p) => nombreCliente(p.clienteId)), D('Contratado', 'valorContratado', false), T('El contrato', (p) => (p.valorContratado ? (p.valorIncluyeIva ? 'incluye IVA' : 'no incluye IVA') : '')), D('Facturado neto', 'facturadoNeto'), { titulo: '% facturado', valor: (p) => (p.pctFacturado === null ? '' : Math.round(p.pctFacturado * 1000) / 10), tipo: 'tasa' }, D('Recaudado', 'recaudado'), D('Retenciones', 'retenido'), D('Por cobrar', 'porCobrar'), D('Garantía retenida', 'garantiaRetenida'), D('Anticipo sin amortizar', 'anticipoDisponible'), D('Por facturar', (p) => p.porFacturar ?? '', false)],
          },
        ],
      }),
    },
    iva: {
      titulo: 'IVA generado y ventas por mes',
      texto: 'Base, IVA de las facturas y ajuste por notas, mes a mes. Insumo para la declaración de IVA; el contador la valida.',
      hacer: (p) => {
        const meses = new Set();
        const fs = Object.values(E.facturas).filter(deEmpresa);
        for (const f of fs) [f.fechaEmision, ...f.notasCredito.map((n) => n.fecha), ...f.notasDebito.map((n) => n.fecha)].filter(enPeriodo(p)).forEach((x) => meses.add(x.slice(0, 7)));
        const filas = [...meses].sort().map((mes) => {
          const a = mes + '-01';
          const z = N.sumarDias(N.sumarDias(a, 31).slice(0, 8) + '01', -1);
          const r = N.resumenGeneral(E, { desde: p.desde && p.desde > a ? p.desde : a, hasta: p.hasta && p.hasta < z ? p.hasta : z, hoy: hoy(), ...filtroEmp() });
          return { mes, ...r, ivaNeto: r.iva + r.ivaNotas };
        });
        return { nombre: 'iva_ventas', titulo: 'IVA generado y ventas por mes', detalle: detalleInforme(p), hojas: [{ nombre: 'Por mes', filas, columnas: [T('Mes', 'mes'), { titulo: 'Facturas', valor: 'facturas', tipo: 'entero' }, D('Base', 'base'), D('IVA facturado', 'iva'), D('IVA de notas', 'ivaNotas'), D('IVA generado', 'ivaNeto'), D('Total facturado', 'facturado'), D('Notas crédito', 'notasCredito'), D('Notas débito', 'notasDebito')] }] };
      },
    },
  };

  function informeEstadoCuenta(clienteId, hasta) {
    const c = E.clientes[clienteId];
    const ec = N.estadoCuentaCliente(E, clienteId, hasta, EMPRESA || undefined);
    const cart = N.carteraPorEdades(E, hasta, { clienteId, ...filtroEmp() });
    return {
      nombre: `estado_cuenta_${c.documento}`,
      titulo: `Estado de cuenta · ${c.razonSocial}`,
      detalle: detalleInforme({}, `${c.tipoDocumento} ${docCliente(clienteId)} · corte al ${hasta} · saldo ${N.formatoPesos(ec.saldo)}${ec.saldoFavor ? ` · anticipos y saldo a favor ${N.formatoPesos(ec.saldoFavor)}` : ''}`),
      hojas: [
        { nombre: 'Movimientos', filas: ec.filas, columnas: [F('Fecha', 'fecha'), T('Movimiento', 'tipo'), T('Documento', 'doc', { junto: true }), D('Cargo', (x) => x.cargo || ''), D('Abono', (x) => x.abono || ''), D('Saldo', 'saldo', false)] },
        ...(cart.filas.length ? [{ nombre: 'Facturas pendientes', filas: cart.filas[0].facturas.map((x) => ({ ...x, f: E.facturas[x.facturaId] })), columnas: [T('Factura', (x) => x.f.consecutivo), F('Emisión', (x) => x.f.fechaEmision), F('Vence', (x) => x.f.fechaVencimiento), { titulo: 'Días vencida', valor: 'diasVencida', tipo: 'entero' }, D('Saldo', 'saldo')] }] : []),
      ],
    };
  }

  const botonesInforme = (id) => `<span class="acciones" id="${id}"><button class="btn" type="button" data-formato="xlsx">Excel</button><button class="btn" type="button" data-formato="pdf">PDF</button></span>`;

  function enlazarInforme(id, fn, raiz = document) {
    $$(`#${id} [data-formato]`, raiz).forEach((b) => (b.onclick = () => accion(b, () => exportarInforme(fn(), b.dataset.formato))));
  }

  async function exportarInforme(inf, formato) {
    const archivo = `ARKEN_PAY_${inf.nombre}_${hoy()}`;
    if (formato === 'xlsx') return exportar(archivo + '.xlsx', aBase64(I.xlsx(inf)), true);
    if (formato === 'csv') {
      const cols = inf.hojas[0].columnas.map((c) => ({ titulo: c.titulo, valor: (f) => {
        const v = typeof c.valor === 'function' ? c.valor(f) : f[c.valor];
        return c.tipo === 'dinero' && v !== '' && v !== null && v !== undefined ? N.numExcel(v) : c.tipo === 'tasa' ? String(v).replace('.', ',') : v;
      } }));
      return exportar(archivo + '.csv', N.csv(inf.hojas[0].filas, cols));
    }
    // PDF: el informe se pone solo en la hoja, siempre en tema claro
    const caja = document.createElement('div');
    caja.id = 'informe';
    // La orientación va en @page: la hoja de estilos manda sobre lo que pida la impresora
    caja.innerHTML = `<style media="print">@page { size: letter ${inf.horizontal ? 'landscape' : 'portrait'}; }</style>` + I.html(inf, { pesos: (c) => N.formatoPesos(c), logo: LOGO, pie: `Generado por ${yo().nombre} el ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })} · ARKEN PAY` });
    const tema = document.documentElement.dataset.tema;
    document.body.append(caja);
    document.body.classList.add('informe');
    document.documentElement.dataset.tema = 'claro';
    try {
      await caja.querySelector('img').decode().catch(() => {});
      const r = await llamarConClave('pay:pdf', archivo + '.pdf', !!inf.horizontal);
      if (r) aviso('PDF guardado: ' + r);
      return r;
    } finally {
      caja.remove();
      document.body.classList.remove('informe');
      document.documentElement.dataset.tema = tema;
    }
  }

  async function exportar(nombre, contenido, base64) {
    const r = await llamar('pay:archivo:guardar', nombre, contenido, base64);
    if (r) aviso('Archivo guardado: ' + r);
    return r;
  }

  PANTALLAS.reportes = (st) => {
    const num = N.controlNumeracion(E, hoy(), filtroEmp());
    const p = { desde: hoy().slice(0, 4) + '-01-01', hasta: hoy(), ...pref.get('periodoReportes', {}) };
    st.innerHTML =
      cabeza('Reportes', 'El Excel trae los valores como números y las fechas como fechas, con filtros y totales. El PDF sale listo para enviar o imprimir.') +
      `<div class="filtros"><label class="f corta">Desde<input type="date" id="rpDesde" value="${esc(p.desde)}"></label><label class="f corta">hasta<input type="date" id="rpHasta" value="${esc(p.hasta)}"></label>
        <label class="f">Período<select id="rpRapido">${opciones([['mes', 'Este mes'], ['mesant', 'Mes pasado'], ['anio', 'Este año'], ['anioant', 'Año pasado'], ['todo', 'Todo']], '', 'Elegir…')}</select></label></div>
      <div class="grid g3">${Object.entries(INFORMES)
        .map(([k, x]) => `<div class="card reporte"><div class="card-body"><h2>${x.titulo}</h2><p class="muted small" style="margin-top:6px">${x.texto}${x.sinPeriodo ? ' No usa el período.' : x.soloCorte ? ' Usa solo la fecha final.' : ''}</p><div class="acciones" id="rep_${k}"><button class="btn" data-formato="xlsx">Excel</button><button class="btn" data-formato="pdf">PDF</button><button class="btn" data-formato="csv">CSV</button></div></div></div>`)
        .join('')}</div>
      <div class="card"><div class="card-head"><h2>Control de numeración</h2></div><div class="card-body flush"><table class="t"><thead><tr><th>Resolución</th>${variasEmpresas() ? '<th>Empresa</th>' : ''}<th>Prefijo</th><th>Rango</th><th>Último registrado</th><th class="right">Registradas</th><th class="right">Disponibles</th><th>Números faltantes en ARKEN PAY</th></tr></thead><tbody>${
        num.map((r) => `<tr><td>${esc(r.numero)}</td>${variasEmpresas() ? `<td>${esc(nombreEmpresa(E.resoluciones[r.resolucionId].empresaId))}</td>` : ''}<td>${esc(r.prefijo || '—')}</td><td class="nowrap">${r.desde}–${r.hasta}</td><td>${r.ultimo || '—'}</td><td class="right num">${r.registradas}</td><td class="right num">${r.disponibles}</td><td>${r.huecos.length ? `<span class="tag warn">${r.huecos.slice(0, 30).join(', ')}${r.huecos.length > 30 ? '…' : ''}</span>` : '<span class="tag ok">Sin saltos</span>'}</td></tr>`).join('') || '<tr><td colspan="8" class="vacio">Sin resoluciones.</td></tr>'
      }</tbody></table></div></div>
      <p class="ayuda">Un número faltante puede ser una factura emitida en el proveedor que aún no se registró aquí, o una factura rechazada por la DIAN. Revíselo contra el listado del proveedor tecnológico.</p>`;
    const periodo = () => {
      const d = { desde: $('#rpDesde').value, hasta: $('#rpHasta').value };
      if (d.desde && d.hasta && d.desde > d.hasta) throw new Error('La fecha inicial es posterior a la final.');
      return d;
    };
    $('#rpDesde').onchange = $('#rpHasta').onchange = () => pref.set('periodoReportes', { desde: $('#rpDesde').value, hasta: $('#rpHasta').value });
    $('#rpRapido').onchange = (ev) => {
      const h = hoy();
      const a = Number(h.slice(0, 4));
      const ini = h.slice(0, 8) + '01';
      const fin = N.sumarDias(ini, -1);
      const [d, z] = { mes: [ini, h], mesant: [fin.slice(0, 8) + '01', fin], anio: [a + '-01-01', h], anioant: [a - 1 + '-01-01', a - 1 + '-12-31'], todo: ['', ''] }[ev.target.value] || [p.desde, p.hasta];
      $('#rpDesde').value = d;
      $('#rpHasta').value = z;
      $('#rpDesde').onchange();
    };
    for (const [k, x] of Object.entries(INFORMES)) enlazarInforme('rep_' + k, () => x.hacer(periodo()), st);
  };

  /* ─────────── Bitácora ─────────── */
  PANTALLAS.bitacora = (st) => {
    const apart = E.cuarentena;
    st.innerHTML =
      cabeza('Bitácora', 'Todo lo que ha pasado, en orden, con quién y cuándo. Cada registro está encadenado al anterior con SHA-256: cualquier alteración se detecta.', '<button class="btn" id="verificar">Verificar integridad</button>') +
      `<div id="verMsg"></div>${apart.length ? `<div class="card"><div class="card-head"><h2>Registros que no se tuvieron en cuenta (${apart.length})</h2></div><div class="card-body flush"><table class="t"><thead><tr><th>#</th><th>Fecha y hora</th><th>Usuario</th><th>Registro</th><th>Por qué</th></tr></thead><tbody>${apart.map((x) => `<tr><td class="num">${x.seq}</td><td class="nowrap">${esc(x.fecha ? new Date(x.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : '')}</td><td>${esc(nombreUsuario(x.usuario))}</td><td>${esc(x.tipo)}</td><td>${esc(x.motivo)}</td></tr>`).join('')}</tbody></table><p class="ayuda" style="padding:10px 12px">Siguen en la bitácora, pero no suman en ninguna cuenta. Si alguno era un movimiento real, regístrelo de nuevo.</p></div></div>` : ''}
      <div class="filtros"><label class="f">Buscar<input id="bTexto" placeholder="Factura, usuario, cliente…"></label><label class="f corta">Desde<input type="date" id="bDesde"></label><label class="f corta">hasta<input type="date" id="bHasta"></label></div>
      <div class="card"><div class="card-body flush" id="tBit"></div></div>`;
    const pintar = () => {
      const pal = N.normalizar($('#bTexto').value).split(' ').filter(Boolean);
      const dia = (b) => N.hoyColombia(Date.parse(b.fecha));
      const en = enPeriodo({ desde: $('#bDesde').value, hasta: $('#bHasta').value });
      tablaLarga($('#tBit'), {
        lista: [...E.bitacora].reverse().filter((b) => en(dia(b)) && (!pal.length || pal.every((x) => N.normalizar(b.resumen + ' ' + nombreUsuario(b.usuario)).includes(x)))),
        vacio: 'Ningún registro coincide.',
        cabecera: '<th>#</th><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Huella</th>',
        fila: (b) => `<tr><td class="num">${b.seq}</td><td class="nowrap">${esc(new Date(b.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' }))}</td><td>${esc(nombreUsuario(b.usuario))}</td><td>${esc(b.resumen)}</td><td class="cufe">${esc(b.hash.slice(0, 12))}</td></tr>`,
      });
    };
    let espera = null;
    $('#bTexto').oninput = () => {
      clearTimeout(espera);
      espera = setTimeout(pintar, 200);
    };
    $('#bDesde').onchange = $('#bHasta').onchange = pintar;
    pintar();
    $('#verificar').onclick = (ev) =>
      accion(ev.target, async () => {
        const v = await llamarConClave('pay:verificar');
        const mal = !v.ok ? v.motivo : v.alterados ? `Hay ${plural(v.alterados, 'registro cambiado', 'registros cambiados')} por fuera del programa: ${(AVISOS.alterados || []).map((x) => '#' + x).join(', ')}.` : v.cambioExterno;
        $('#verMsg').innerHTML = mal ? `<div class="aviso bad">${esc(mal)}</div>` : `<div class="aviso ok">Integridad verificada: ${v.eventos} registros encadenados y sin alteraciones.</div>`;
      });
  };

  /* ─────────── Configuración ─────────── */
  PANTALLAS.configuracion = (st) => {
    const adm = tieneRol('administrador');
    const params = tieneRol('administrador', 'aprobador');
    const P = E.parametros;
    const fecha = (d) => (d <= '2000-01-01' ? 'siempre' : d);
    const cods = [...new Set(P.conceptosRetencion.map((c) => c.codigo))];
    const usada = (id) => Object.values(E.facturas).some((f) => f.resolucionId === id);
    st.innerHTML =
      cabeza('Configuración') +
      `<div class="card"><div class="card-head"><h2>Empresas emisoras</h2>${adm ? '<button class="btn peq" id="nuevaEmpresa">Agregar</button>' : ''}</div><div class="card-body flush"><table class="t"><thead><tr><th>Razón social</th><th>NIT</th><th>Régimen</th><th>Municipio</th><th>CIIU</th><th class="right">ICA</th><th>Retención en la fuente por defecto</th><th></th></tr></thead><tbody>${
        Object.values(E.empresas)
          .map((x) => `<tr><td>${esc(x.razonSocial)} ${x.activa ? '' : '<span class="tag">Inactiva</span>'}</td><td class="nowrap">${x.nit}-${x.dv}</td><td>${esc(x.regimen || '—')}</td><td>${esc(x.municipio)}</td><td>${esc(x.ciiu)}</td><td class="right num">${x.icaPpm ? porMil(x.icaPpm) : '—'}</td><td>${esc(x.conceptoRetencion || '—')}</td><td>${adm ? `<button class="btn peq" data-empresa="${esc(x.id)}">Editar</button>` : ''}</td></tr>`)
          .join('') || '<tr><td colspan="8" class="vacio">Sin empresas.</td></tr>'
      }</tbody></table></div></div>
      <div class="card"><div class="card-head"><h2>Resoluciones de facturación</h2>${tieneRol('administrador', 'facturacion') ? '<button class="btn peq" id="nuevaRes">Agregar</button>' : ''}</div><div class="card-body flush"><table class="t"><thead><tr><th>Número</th><th>Empresa</th><th>Prefijo</th><th>Rango</th><th>Vigencia</th><th></th></tr></thead><tbody>${
        Object.values(E.resoluciones)
          .map((r) => `<tr><td>${esc(r.numero)}</td><td>${esc(nombreEmpresa(r.empresaId))}</td><td>${esc(r.prefijo || '—')}</td><td class="nowrap">${r.desde}–${r.hasta}</td><td class="nowrap">${r.vigenciaDesde} a ${r.vigenciaHasta}</td><td>${params && !usada(r.id) ? `<button class="btn peq peligro" data-anular-res="${esc(r.id)}">Anular registro</button>` : ''}</td></tr>`)
          .join('') || '<tr><td colspan="6" class="vacio">Sin resoluciones.</td></tr>'
      }</tbody></table></div></div>
      <div class="grid g2">
        <div class="card"><div class="card-head"><h2>UVT</h2>${params ? '<button class="btn peq" id="nuevaUvt">Agregar o corregir año</button>' : ''}</div><div class="card-body flush"><table class="t"><tbody>${P.uvt.map((u) => `<tr><td>${u.anio}</td><td class="right num">${$p(u.valor)}</td><td class="small muted">${esc(u.fuente)}</td></tr>`).join('')}</tbody></table></div></div>
        <div class="card"><div class="card-head"><h2>Meses cerrados</h2>${tieneRol('aprobador') ? '<button class="btn peq" id="cerrarPeriodo">Cerrar un mes</button>' : ''}</div><div class="card-body">${
          Object.entries(E.periodosCerrados)
            .sort((a, b) => (a[0] < b[0] ? 1 : -1))
            .map(([p, x]) => `<div class="renglon"><span>${p} · cerrado por ${esc(nombreUsuario(x.por))}</span>${tieneRol('aprobador') ? `<button class="btn peq" data-reabrir="${p}">Reabrir</button>` : ''}</div>`)
            .join('') || '<span class="muted">Ningún mes cerrado. Cerrar un mes impide registrar, reversar o reclasificar movimientos con fecha de ese mes.</span>'
        }</div></div>
      </div>
      <div class="card"><div class="card-head"><h2>ReteICA por municipio</h2>${params && Object.keys(E.empresas).length ? '<button class="btn peq" id="nuevoIca">Agregar</button>' : ''}</div><div class="card-body flush"><table class="t"><thead><tr><th>Empresa</th><th>Municipio</th><th class="right">Tarifa</th><th class="right">Base mínima</th><th>Rige desde</th><th>Fuente</th></tr></thead><tbody>${
        P.ica.map((x) => `<tr><td>${esc(nombreEmpresa(x.empresaId))}</td><td>${esc(x.municipio)}</td><td class="right num">${porMil(x.ppm)}</td><td class="right num">${x.baseUvt} UVT</td><td class="nowrap">${fecha(x.desde)}</td><td class="small muted">${esc(x.fuente)}</td></tr>`).join('') || '<tr><td colspan="6" class="vacio">Sin tarifas por municipio: se usa la de la empresa solo en su propio municipio.</td></tr>'
      }</tbody></table></div></div>
      <div class="card"><div class="card-head"><h2>ReteIVA</h2>${params ? '<button class="btn peq" id="nuevoReteIva">Cambiar desde una fecha</button>' : ''}</div><div class="card-body flush"><table class="t"><thead><tr><th>Rige desde</th><th class="right">Tarifa</th><th class="right">Base servicios</th><th class="right">Base bienes</th><th>Fuente</th></tr></thead><tbody>${[...P.reteIva]
        .sort((a, b) => (a.desde < b.desde ? 1 : -1))
        .map((x) => `<tr class="${x === N.reteIvaVigente(E, hoy()) ? 'vigente' : 'muted'}"><td class="nowrap">${fecha(x.desde)}</td><td class="right num">${N.formatoTarifa(x.ppm)}</td><td class="right num">${x.baseUvtServicios} UVT</td><td class="right num">${x.baseUvtBienes} UVT</td><td class="small muted">${esc(x.fuente)}</td></tr>`)
        .join('')}</tbody></table></div></div>
      <div class="card"><div class="card-head"><h2>Conceptos de retención en la fuente</h2><label class="f check"><input type="checkbox" id="verHist"> Ver el historial por fechas</label>${params ? '<button class="btn peq" id="nuevoConcepto">Agregar o modificar</button>' : ''}</div><div class="card-body flush"><table class="t" id="tConceptos"><thead><tr><th>Código</th><th>Concepto</th><th>Rige desde</th><th class="right">Tarifa</th><th class="right">Base mínima</th><th>Fuente</th></tr></thead><tbody>${cods
        .flatMap((k) => {
          const hoyRige = N.conceptoVigente(E, k, hoy());
          return P.conceptosRetencion
            .filter((c) => c.codigo === k)
            .sort((a, b) => (a.desde < b.desde ? 1 : -1))
            .map((c) => `<tr class="${c === hoyRige ? '' : 'hist hide muted'}"><td>${esc(c.codigo)}</td><td>${esc(c.nombre)}</td><td class="nowrap">${fecha(c.desde)}</td><td class="right num">${N.formatoTarifa(c.ppm)}</td><td class="right num">${c.baseUvt} UVT</td><td class="small muted">${esc(c.fuente)}</td></tr>`);
        })
        .join('')}</tbody></table><div class="aviso warn" style="margin:12px">Son valores de partida (UVT 2026: Resolución DIAN 000238 de 2025; bases del Decreto 572 de 2025 con las fechas en que estuvo suspendido). <b>El contador debe validarlos</b> antes de confiar en las retenciones sugeridas. Un cambio aquí no altera facturas ya registradas.</div></div></div>
      <div class="card"><div class="card-head"><h2>Usuarios</h2>${adm ? '<button class="btn peq" id="nuevoUsuario">Agregar</button>' : ''}</div><div class="card-body flush"><table class="t"><thead><tr><th>Nombre</th><th>Usuario</th><th>Roles</th><th>Estado</th><th></th></tr></thead><tbody>${Object.values(E.usuarios)
        .map((u) => `<tr><td>${esc(u.nombre)}</td><td>${esc(u.usuario)}</td><td>${u.roles.map((r) => esc(N.ROLES[r])).join(', ')}${N.rolesIncompatibles(u.roles).length ? `<div class="small malo">${N.rolesIncompatibles(u.roles).map(esc).join('; ')}${u.excepcion ? ` · excepción: ${esc(u.excepcion)}` : ' · sin justificar'}</div>` : ''}</td><td>${u.activo ? '<span class="tag ok">Activo</span>' : '<span class="tag">Inactivo</span>'}</td><td>${adm ? `<button class="btn peq" data-usuario="${esc(u.id)}">Editar</button>` : ''}</td></tr>`)
        .join('')}</tbody></table></div></div>
      ${adm ? `<div class="card"><div class="card-head"><h2>Código de recuperación</h2><button class="btn peq" id="nuevoCodigo">Generar código nuevo</button></div><div class="card-body">${E.recuperacion ? `Definido el ${esc(new Date(E.recuperacion.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' }))}. Sirve para que un administrador recupere su contraseña. Si cree que alguien más lo vio, genere uno nuevo: el anterior deja de servir.` : '<div class="aviso warn">No hay código de recuperación. Si olvida su contraseña, no podrá recuperarla. Genere uno ahora.</div>'}</div></div>` : ''}
      ${host.escritorio ? '<div class="card"><div class="card-head"><h2>Copias de seguridad</h2></div><div class="card-body" id="cjCopias"><span class="muted">Consultando…</span></div></div>' : ''}
      <div class="card"><div class="card-head"><h2>Conexión</h2></div><div class="card-body"><dl class="defs"><dt>Modo</dt><dd>${esc(CONEXION.modo === 'nube' ? 'Base de datos en la nube' : CONEXION.modo === 'local' ? 'Solo este equipo' : 'Demostración')}</dd><dt>Ubicación</dt><dd>${esc(CONEXION.ubicacion || '')}</dd><dt>Registros</dt><dd>${E.seq}</dd><dt>Versión</dt><dd>ARKEN PAY ${esc(host.version || '')}</dd></dl></div></div>`;
    const on = (sel, fn) => $(sel) && ($(sel).onclick = fn);
    on('#nuevaEmpresa', () => formEmpresa());
    $$('[data-empresa]', st).forEach((b) => (b.onclick = () => formEmpresa(b.dataset.empresa)));
    on('#nuevaRes', formResolucion);
    $$('[data-anular-res]', st).forEach((b) => (b.onclick = () => pedirMotivo({ titulo: 'Anular la resolución', explicacion: `Para cuando se digitó mal. La resolución ${esc(E.resoluciones[b.dataset.anularRes].numero)} no tiene facturas registradas; después puede agregarla bien.`, boton: 'Anular registro', listo: 'Registro de la resolución anulado.', hacer: (d) => emitir('resolucion.registro_anulado', { resolucionId: b.dataset.anularRes, motivo: d.motivo }) })));
    on('#nuevaUvt', () => formUvt());
    on('#nuevoIca', formIca);
    on('#nuevoReteIva', formReteIva);
    on('#nuevoConcepto', formConcepto);
    $('#verHist').onchange = (ev) => $$('#tConceptos .hist').forEach((x) => x.classList.toggle('hide', !ev.target.checked));
    on('#nuevoUsuario', () => formUsuario());
    $$('[data-usuario]', st).forEach((b) => (b.onclick = () => formUsuario(b.dataset.usuario)));
    on('#cerrarPeriodo', formCerrarMes);
    $$('[data-reabrir]', st).forEach((b) => (b.onclick = () => pedirMotivo({ titulo: `Reabrir ${b.dataset.reabrir}`, explicacion: 'Mientras esté abierto se podrán registrar y corregir movimientos de ese mes. Ciérrelo de nuevo al terminar.', boton: 'Reabrir', listo: 'Mes reabierto.', hacer: (d) => emitir('periodo.reabierto', { periodo: b.dataset.reabrir, motivo: d.motivo }) })));
    on('#nuevoCodigo', () =>
      accion(null, async () => {
        if (E.recuperacion && !(await confirmar('Código nuevo', 'El código actual dejará de servir. ¿Generar uno nuevo?', 'Generar'))) return;
        const { codigo } = await llamarConClave('pay:nuevoCodigo');
        await sincronizar();
        await mostrarCodigo(codigo, true);
        render();
      }),
    );
    if ($('#cjCopias')) pintarCopias();
  };

  const porMil = (ppm) => (ppm / 1000).toString().replace('.', ',') + ' ‰';

  /** Estado de las copias y lo que se puede hacer con ellas. */
  async function pintarCopias() {
    let c;
    try {
      c = await llamarConClave('pay:copias:estado');
    } catch (e) {
      if ($('#cjCopias')) $('#cjCopias').innerHTML = `<div class="aviso warn">${esc(e.message)}</div>`;
      return;
    }
    const caja = $('#cjCopias');
    if (!caja) return;
    const adm = tieneRol('administrador');
    caja.innerHTML = `${c.error ? `<div class="aviso bad">La última copia falló: ${esc(c.error)}</div>` : ''}${c.segunda ? `<div class="aviso bad">${esc(c.segunda)}</div>` : ''}${!c.segundaCarpeta ? '<div class="aviso warn">Las copias están solo en este computador. Si el disco se daña, se pierden con él: elija una segunda carpeta en una memoria USB, OneDrive o un disco de red.</div>' : ''}
      <dl class="defs"><dt>Última copia</dt><dd>${c.fecha ? esc(new Date(c.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' })) : 'Ninguna desde que abrió el programa'}</dd><dt>Carpeta</dt><dd>${esc(c.carpeta)}</dd><dt>Segunda carpeta</dt><dd>${esc(c.segundaCarpeta || 'Sin definir')}</dd></dl>
      <p class="ayuda">Se hace una copia sola al registrar y al cerrar el programa, con los soportes incluidos; se conservan 30 días. La copia completa es un solo archivo para guardar aparte o pasar a otro computador.</p>
      <div class="acciones"><button class="btn peq" data-c="ahora">Copiar ahora</button><button class="btn peq" data-c="abrir">Abrir la carpeta</button>${adm ? `<button class="btn peq" data-c="segunda">${c.segundaCarpeta ? 'Cambiar' : 'Elegir'} segunda carpeta</button>${c.segundaCarpeta ? '<button class="btn peq" data-c="quitar">Quitar segunda carpeta</button>' : ''}<button class="btn peq" data-c="completa">Guardar copia completa</button><button class="btn peq peligro" data-c="restaurar">Restaurar una copia</button>` : ''}</div>`;
    const hacer = {
      ahora: async () => {
        const r = await llamarConClave('pay:copias:ahora');
        aviso(r.error || r.segunda || 'Copia hecha.', !!(r.error || r.segunda));
      },
      abrir: () => llamarConClave('pay:copias:abrir'),
      segunda: async () => {
        const r = await llamarConClave('pay:copias:segunda');
        if (r) aviso(r.segunda || r.error || 'Segunda carpeta lista: ya tiene la primera copia.', !!(r.segunda || r.error));
      },
      quitar: async () => (await confirmar('Quitar la segunda carpeta', 'Las copias quedarán solo en este computador. Lo que ya hay en la segunda carpeta no se borra.', 'Quitar')) && llamarConClave('pay:copias:segunda', true),
      completa: async () => {
        const r = await llamarConClave('pay:copia:completa');
        if (r) aviso(`Copia completa guardada: ${r.archivo}`);
      },
      restaurar: restaurarCopia,
    };
    $$('[data-c]', caja).forEach(
      (b) =>
        (b.onclick = () =>
          accion(b, async () => {
            await hacer[b.dataset.c]();
            if ($('#cjCopias')) pintarCopias();
          })),
    );
  }

  function formCerrarMes() {
    const ini = hoy().slice(0, 8) + '01';
    const meses = [];
    for (let d = N.sumarDias(ini, -1), i = 0; i < 24; i++, d = N.sumarDias(d.slice(0, 8) + '01', -1)) if (!E.periodosCerrados[d.slice(0, 7)]) meses.push(d.slice(0, 7));
    const m = ventana({ titulo: 'Cerrar un mes', clase: 'angosto', sinPreguntar: true, cuerpo: `<div class="form"><label class="f">Mes<select name="periodo">${opciones(meses.map((x) => [x, x]), meses[0])}</select></label></div><div id="mesPend" style="margin-top:12px"></div>`, pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Cerrar el mes</button>' });
    const sel = m.querySelector('[name=periodo]');
    // Antes de cerrar, lo que quedó a medias en ese mes
    const ver = () => {
      const p = sel.value;
      const sinConc = Object.values(E.recaudos).filter((r) => r.fecha.startsWith(p) && !r.reversado && !r.conciliado && r.valor > 0).length;
      const movs = Object.values(E.movimientosBanco).filter((x) => x.fecha.startsWith(p) && !x.recaudoId && x.valor > 0).length;
      const huecos = N.controlNumeracion(E, hoy()).reduce((s, r) => s + r.huecos.length, 0);
      const l = [sinConc && `${plural(sinConc, 'recaudo', 'recaudos')} de ese mes sin conciliar`, movs && `${plural(movs, 'crédito', 'créditos')} del banco sin recaudo`, huecos && `${plural(huecos, 'número', 'números')} de factura faltantes`].filter(Boolean);
      $('#mesPend', m).innerHTML = l.length ? `<div class="aviso warn">Antes de cerrar, revise: ${l.join('; ')}.</div>` : '<div class="aviso ok">No hay pendientes de ese mes.</div>';
    };
    sel.onchange = ver;
    ver();
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const { periodo } = leerForm(m);
        await emitir('periodo.cerrado', { periodo });
        m.cerrar();
        aviso(`Mes ${periodo} cerrado.`);
        render();
      });
  }

  function formEmpresa(id) {
    const x = id ? E.empresas[id] : null;
    const conFacturas = x && Object.values(E.facturas).some((f) => f.empresaId === x.id);
    const m = ventana({
      titulo: x ? x.razonSocial : 'Empresa emisora',
      cuerpo: `<div class="form">
        <label class="f">NIT<input name="nit" value="${x ? x.nit : ''}" ${x ? 'readonly' : ''}>${x && !conFacturas ? '<a href="#" class="small" id="corregirNit">Corregir el NIT</a>' : ''}</label>
        <label class="f">DV<input name="dv" value="${x ? x.dv : ''}" maxlength="1" ${x ? 'readonly' : ''}></label>
        <label class="f full">Razón social<input name="razonSocial" value="${esc(x ? x.razonSocial : '')}"></label>
        <label class="f">Régimen<select name="regimen">${opciones([['Responsable de IVA', 'Responsable de IVA'], ['No responsable de IVA', 'No responsable de IVA'], ['Régimen simple', 'Régimen simple de tributación']], x ? x.regimen : 'Responsable de IVA')}</select><span class="ayuda">Al régimen simple no se le retiene renta ni ICA.</span></label>
        <label class="f">Responsabilidades (RUT)<input name="responsabilidades" value="${esc(x ? x.responsabilidades : '')}" placeholder="O-13, O-15, R-99-PN…"></label>
        <label class="f">Actividad CIIU principal<input name="ciiu" value="${esc(x ? x.ciiu : '')}"></label>
        <label class="f">Municipio<input name="municipio" value="${esc(x ? x.municipio : 'Bogotá D.C.')}"></label>
        <label class="f">Tarifa ICA de la actividad (por mil)<input name="ica" inputmode="decimal" value="${x && x.icaPpm ? (x.icaPpm / 1000).toString().replace('.', ',') : ''}" placeholder="ej. 9,66"><span class="ayuda">Solo se usa en el municipio de la empresa. Los demás van en «ReteICA por municipio».</span></label>
        <label class="f">Retención en la fuente usual<select name="conceptoRetencion">${opciones(conceptosLista(), x ? x.conceptoRetencion : 'SERV-D', 'Ninguna')}</select></label>
        <label class="f check full"><input type="checkbox" name="declarante" ${!x || x.declarante ? 'checked' : ''}> Declarante del impuesto de renta</label>
        ${x ? `<label class="f check full"><input type="checkbox" name="activa" ${x.activa ? 'checked' : ''}> Activa: se le pueden registrar facturas nuevas</label>` : ''}
      </div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>',
    });
    const f = (n) => m.querySelector(`[name=${n}]`);
    if (!x) ponerDv(f('nit'), f('dv'));
    if ($('#corregirNit', m))
      $('#corregirNit', m).onclick = (ev) => {
        ev.preventDefault();
        m.cerrar();
        const mm = pedirMotivo({ titulo: 'Corregir el NIT', explicacion: `${esc(x.razonSocial)} todavía no tiene facturas registradas, así que el NIT se puede corregir.`, campos: `<label class="f">NIT correcto<input name="nit" value="${x.nit}"></label><label class="f">DV<input name="dv" maxlength="1" value="${x.dv}"></label>`, boton: 'Corregir', listo: 'NIT corregido.', hacer: (d) => emitir('empresa.nit_corregido', { id: x.id, nit: d.nit, dv: Number(d.dv), motivo: d.motivo }) });
        ponerDv(mm.querySelector('[name=nit]'), mm.querySelector('[name=dv]'));
      };
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (!d.razonSocial) throw new Error('Escriba la razón social.');
        const datos = { razonSocial: d.razonSocial, regimen: d.regimen, responsabilidades: d.responsabilidades, ciiu: d.ciiu, municipio: d.municipio, icaPpm: d.ica ? N.aPpm(d.ica, 'pormil') : 0, conceptoRetencion: d.conceptoRetencion, declarante: d.declarante };
        if (x) await emitir('empresa.actualizada', { id: x.id, ...datos, activa: d.activa });
        else await emitir('empresa.registrada', { id: N.nuevoId('emp'), nit: d.nit, dv: Number(d.dv), ...datos });
        m.cerrar();
        aviso('Empresa guardada.');
        render();
      });
  }

  function formResolucion() {
    if (!Object.keys(E.empresas).length) return aviso('Primero agregue la empresa emisora.', true);
    const m = ventana({
      titulo: 'Resolución de facturación',
      cuerpo: `<div class="form">
        <label class="f">Empresa<select name="empresaId">${opciones(Object.values(E.empresas).map((x) => [x.id, x.razonSocial]), EMPRESA)}</select></label>
        <label class="f">Número de resolución<input name="numero"></label>
        <label class="f">Fecha<input name="fecha" type="date"></label>
        <label class="f">Prefijo<input name="prefijo" maxlength="4"></label>
        <label class="f">Desde el número<input name="desde" inputmode="numeric"></label>
        <label class="f">Hasta el número<input name="hasta" inputmode="numeric"></label>
        <label class="f">Vigente desde<input name="vigenciaDesde" type="date"></label>
        <label class="f">Vigente hasta<input name="vigenciaHasta" type="date"></label>
      </div><p class="ayuda">Los datos están en el formulario 1876 de la DIAN o en el XML de cualquier factura de esa numeración (al cargar un XML, ARKEN PAY ofrece registrarla).</p>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>',
    });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        const n = (x) => Number(x.replace(/\./g, ''));
        await emitir('resolucion.registrada', { id: N.nuevoId('res'), ...d, desde: n(d.desde), hasta: n(d.hasta) });
        m.cerrar();
        aviso('Resolución guardada.');
        render();
      });
  }

  function formUvt(anio) {
    const a = anio || Number(hoy().slice(0, 4)) + (E.parametros.uvt.some((u) => u.anio === Number(hoy().slice(0, 4))) ? 1 : 0);
    const m = ventana({ titulo: 'Valor de la UVT', clase: 'angosto', cuerpo: `<p class="ayuda">Tome el valor de la resolución definitiva de la DIAN, no del proyecto de resolución.</p><div class="form"><label class="f">Año<input name="anio" inputmode="numeric" value="${a}"></label><label class="f">Valor<input name="valor" class="num"></label><label class="f full">Fuente (resolución DIAN)<input name="fuente" placeholder="Resolución DIAN … de …"></label></div>`, pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>' });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (!d.fuente) throw new Error('Escriba la resolución de la DIAN de donde sale el valor.');
        await emitir('parametro.registrado', { clase: 'uvt', anio: Number(d.anio), valor: dinero(d.valor, 'Valor'), fuente: d.fuente });
        m.cerrar();
        aviso(`UVT ${d.anio} guardada.`);
        render();
      });
  }

  const baseUvt = (v) => {
    const n = Number(String(v || '0').replace(',', '.'));
    if (!Number.isFinite(n)) throw new Error('La base en UVT debe ser un número.');
    return n;
  };

  function formIca() {
    const m = ventana({
      titulo: 'Tarifa de ReteICA',
      cuerpo: `<div class="form"><label class="f">Empresa<select name="empresaId">${opciones(Object.values(E.empresas).map((x) => [x.id, x.razonSocial]), EMPRESA)}</select></label><label class="f">Municipio de la obra<input name="municipio" list="munis"><datalist id="munis">${[...new Set(Object.values(E.proyectos).map((p) => p.municipio).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist></label><label class="f">Tarifa (por mil)<input name="tarifa" inputmode="decimal" placeholder="ej. 9,66"></label><label class="f">Base mínima (UVT)<input name="baseUvt" inputmode="decimal" value="0"></label><label class="f">Rige desde<input name="desde" type="date" value="${hoy().slice(0, 4)}-01-01"></label><label class="f full">Fuente (acuerdo municipal)<input name="fuente"></label></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>',
    });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (!d.tarifa) throw new Error('Escriba la tarifa.');
        await emitir('parametro.registrado', { clase: 'ica', empresaId: d.empresaId, municipio: d.municipio, ppm: N.aPpm(d.tarifa, 'pormil'), baseUvt: baseUvt(d.baseUvt), desde: d.desde, fuente: d.fuente });
        m.cerrar();
        aviso('Tarifa guardada.');
        render();
      });
  }

  function formReteIva() {
    const v = N.reteIvaVigente(E, hoy());
    const m = ventana({
      titulo: 'ReteIVA desde una fecha',
      cuerpo: `<p class="ayuda">El valor nuevo rige desde la fecha que indique; los anteriores se conservan para las facturas de antes.</p><div class="form"><label class="f">Rige desde<input name="desde" type="date" value="${hoy()}"></label><label class="f">Tarifa (%)<input name="tarifa" inputmode="decimal" value="${(v.ppm / 10000).toString().replace('.', ',')}"></label><label class="f">Base servicios (UVT)<input name="bs" inputmode="decimal" value="${v.baseUvtServicios}"></label><label class="f">Base bienes (UVT)<input name="bb" inputmode="decimal" value="${v.baseUvtBienes}"></label><label class="f full">Fuente normativa<input name="fuente"></label></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>',
    });
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        await emitir('parametro.registrado', { clase: 'reteIva', ppm: N.aPpm(d.tarifa), baseUvtServicios: baseUvt(d.bs), baseUvtBienes: baseUvt(d.bb), desde: d.desde, fuente: d.fuente });
        m.cerrar();
        aviso('ReteIVA guardado.');
        render();
      });
  }

  function formConcepto() {
    const lista = N.conceptosVigentes(E, hoy());
    const m = ventana({
      titulo: 'Concepto de retención en la fuente',
      cuerpo: `<p class="ayuda">Para cambiar uno existente escriba su código: el valor nuevo rige desde la fecha indicada y el anterior se conserva para las facturas de antes.</p><div class="form"><label class="f">Código<input name="codigo" list="codConc"><datalist id="codConc">${lista.map((c) => `<option value="${esc(c.codigo)}">${esc(c.nombre)}</option>`).join('')}</datalist></label><label class="f full">Nombre<input name="nombre"></label><label class="f">Tarifa (%)<input name="tarifa" inputmode="decimal"></label><label class="f">Base mínima (UVT)<input name="baseUvt" inputmode="decimal" value="0"></label><label class="f">Para el ReteIVA es<select name="tipoConcepto">${opciones([['servicios', 'Un servicio'], ['bienes', 'Una compra de bienes']], 'servicios')}</select></label><label class="f">Rige desde<input name="desde" type="date" value="${hoy()}"></label><label class="f full">Fuente normativa<input name="fuente"></label></div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>',
    });
    const cod = m.querySelector('[name=codigo]');
    cod.onchange = () => {
      const c = lista.find((x) => x.codigo === cod.value.trim().toUpperCase());
      if (!c) return;
      for (const [k, v] of Object.entries({ codigo: c.codigo, nombre: c.nombre, tarifa: (c.ppm / 10000).toString().replace('.', ','), baseUvt: c.baseUvt, tipoConcepto: c.clase, fuente: c.fuente })) m.querySelector(`[name=${k}]`).value = v;
    };
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        if (!d.tarifa) throw new Error('Escriba la tarifa.');
        await emitir('parametro.registrado', { clase: 'conceptoRetencion', codigo: d.codigo.toUpperCase(), nombre: d.nombre, ppm: N.aPpm(d.tarifa), baseUvt: baseUvt(d.baseUvt), tipoConcepto: d.tipoConcepto, desde: d.desde, fuente: d.fuente });
        m.cerrar();
        aviso('Concepto guardado.');
        render();
      });
  }

  function formUsuario(id) {
    const u = id ? E.usuarios[id] : null;
    const m = ventana({
      titulo: u ? u.nombre : 'Nuevo usuario',
      cuerpo: `<div class="form">
        <label class="f">Nombre<input name="nombre" value="${esc(u ? u.nombre : '')}"></label>
        <label class="f">Usuario<input name="usuario" value="${esc(u ? u.usuario : '')}" ${u ? 'readonly' : ''}></label>
        <label class="f">Correo<input name="correo" value="${esc(u ? u.correo : '')}"></label>
        <label class="f">${u ? 'Nueva contraseña temporal (opcional)' : 'Contraseña temporal'}<input name="clave" type="password" autocomplete="new-password"><span class="ayuda">El usuario deberá cambiarla al ingresar.</span></label>
        <div class="full"><div class="eyebrow" style="margin-bottom:6px">Roles</div>${Object.entries(N.ROLES)
          .map(([k, t]) => `<label class="f check"><input type="checkbox" name="rol_${k}" ${u && u.roles.includes(k) ? 'checked' : ''}> ${t}</label>`)
          .join('')}<div id="rolAviso"></div></div>
        <label class="f full hide" id="fExcepcion">Por qué se acepta esa excepción<input name="excepcion" value="${esc(u ? u.excepcion : '')}" placeholder="ej. solo hay dos personas; el gerente revisa cada mes"></label>
        ${u ? `<label class="f check full"><input type="checkbox" name="activo" ${u.activo ? 'checked' : ''}> Activo</label>` : ''}
      </div>`,
      pie: '<button class="btn" data-cerrar>Cancelar</button><button class="btn pri" data-ok>Guardar</button>',
    });
    const rolesDe = (d) => Object.keys(N.ROLES).filter((k) => d['rol_' + k]);
    const ver = () => {
      const inc = N.rolesIncompatibles(rolesDe(leerForm(m)));
      $('#rolAviso', m).innerHTML = inc.length ? `<div class="aviso warn" style="margin-top:8px">Esta persona ${inc.map(esc).join('; ')}. Nadie revisaría ese paso. Si no hay otra persona, escriba la razón: queda en la bitácora y a la vista.</div>` : '<p class="ayuda">Separe funciones: quien factura no recibe la plata, y otra persona aprueba las correcciones.</p>';
      $('#fExcepcion', m).classList.toggle('hide', !inc.length);
      return inc;
    };
    $$('[name^=rol_]', m).forEach((x) => (x.onchange = ver));
    ver();
    m.querySelector('[data-ok]').onclick = (ev) =>
      accion(ev.target, async () => {
        const d = leerForm(m);
        const roles = rolesDe(d);
        const excepcion = ver().length ? d.excepcion : '';
        const iguales = u && roles.length === u.roles.length && roles.every((r) => u.roles.includes(r)) && excepcion === (u.excepcion || '');
        if (d.clave) N.validarClaveNueva(d.clave);
        if (u) await emitir('usuario.actualizado', { id: u.id, nombre: d.nombre, correo: d.correo, ...(iguales ? {} : { roles, excepcion }), activo: d.activo, clave: d.clave || undefined });
        else {
          if (!d.clave) throw new Error('Asigne una contraseña temporal.');
          await emitir('usuario.creado', { id: N.nuevoId('u'), usuario: d.usuario, nombre: d.nombre, correo: d.correo, roles, excepcion, clave: d.clave });
        }
        m.cerrar();
        aviso('Usuario guardado.');
        render();
      });
  }

  window.addEventListener('error', (e) => console.error(e.error || e.message));
  window.addEventListener('unhandledrejection', (e) => fallo(e.reason));
  for (const t of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(t, () => (ultimaActividad = Date.now()), { passive: true, capture: true });
  // Windows suspendió o bloqueó el equipo: el guardián ya cerró la sesión; aquí se pide la contraseña
  puente.alBloquear(() => USUARIO && pantallaBloqueo('La pantalla se bloqueó con el equipo. Escriba su contraseña para seguir donde iba.'));
  document.addEventListener('DOMContentLoaded', arrancar);
})();
