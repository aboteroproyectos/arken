/* ARKEN PAY · ventana de ARKO. Pinta los bloques que entrega el motor (nucleo/arko.js), siempre como
 * texto: nada de lo que escriba el usuario o venga en un archivo se interpreta como HTML.
 * La conversación vive solo mientras dura la sesión; lo registrado queda en la bitácora. */
(function () {
  'use strict';
  const IMG = 'arko.webp';
  const MAX_ARCHIVO = 20 * 1024 * 1024;
  let P = null; // {fab, panel, chat, vista, entrada, motor, dep}

  const el = (etiqueta, clase, texto) => {
    const e = document.createElement(etiqueta);
    if (clase) e.className = clase;
    if (texto !== undefined) e.textContent = texto;
    return e;
  };
  const boton = (clase, texto, fn, titulo) => {
    const b = el('button', clase, texto);
    b.type = 'button';
    if (titulo) {
      b.title = titulo;
      b.setAttribute('aria-label', titulo);
    }
    b.onclick = fn;
    return b;
  };
  const imagen = () => {
    const i = el('img');
    i.src = IMG;
    i.alt = '';
    i.draggable = false;
    return i;
  };
  /** Texto con **negrita** y saltos de línea. */
  function rico(texto) {
    const d = document.createDocumentFragment();
    texto.split('\n').forEach((l, n) => {
      if (n) d.append(el('br'));
      l.split('**').forEach((t, i) => d.append(i % 2 ? el('b', '', t) : t));
    });
    return d;
  }

  function montar(dep) {
    if (P) document.removeEventListener('keydown', P.tecla, true);
    const motor = window.Arko.crear({ ...dep, app: { ...dep.app, adjuntar: () => P.archivo.click() } });
    const raiz = el('div', 'arko');
    const fab = boton('arko-fab', undefined, () => alternar(), 'ARKO, su asistente (Ctrl + Mayús + K)');
    fab.append(imagen(), el('span', '', 'ARKO'));
    const panel = el('section', 'arko-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'ARKO, asistente');

    const cab = el('header', 'arko-cab');
    const titulo = el('div', 'arko-titulo');
    titulo.append(el('b', '', 'ARKO'), el('small', '', 'Su asistente · funciona sin internet'));
    const tabs = el('nav', 'arko-tabs');
    for (const [k, n] of [['chat', 'Conversación'], ['sabe', 'Qué sé hacer'], ['hist', 'Historial']]) {
      const b = boton('', n, () => pestana(k));
      b.dataset.arko = k;
      tabs.append(b);
    }
    cab.append(imagen(), titulo, boton('arko-x', '⤢', () => panel.classList.toggle('amplio'), 'Ampliar o reducir'), boton('arko-x', '✕', () => alternar(false), 'Cerrar (Esc)'), tabs);

    const cuerpo = el('div', 'arko-cuerpo');
    const chat = el('div', 'arko-chat');
    chat.setAttribute('aria-live', 'polite');
    const vista = el('div', 'arko-vista');
    vista.hidden = true;
    cuerpo.append(chat, vista);

    const curso = el('div', 'arko-curso');
    curso.hidden = true;
    curso.append(el('span'), boton('', '✕ Cancelar solicitud', () => escribir('Cancelar'), 'Cancelar la solicitud en curso; no se guarda nada'));
    const sug = el('div', 'arko-sug');

    const pie = el('footer', 'arko-pie');
    const entrada = el('textarea');
    entrada.rows = 1;
    entrada.placeholder = 'Dígame qué necesita…';
    entrada.setAttribute('aria-label', 'Mensaje para ARKO');
    const archivo = el('input');
    archivo.type = 'file';
    archivo.multiple = true;
    archivo.accept = '.xml,.csv,.txt';
    archivo.hidden = true;
    archivo.onchange = () => {
      const l = [...archivo.files];
      archivo.value = '';
      adjuntar(l);
    };
    pie.append(boton('arko-b', '📎', () => archivo.click(), 'Adjuntar el XML de una factura o nota, o el extracto en CSV'), archivo, entrada, boton('arko-b pri', '➤', () => enviar(), 'Enviar (Enter)'));
    panel.append(cab, cuerpo, curso, sug, pie);
    raiz.append(panel, fab);
    document.body.append(raiz);

    P = { raiz, fab, panel, chat, vista, curso, sug, entrada, archivo, motor, dep, dichos: [], pos: 0, ocupado: false };

    entrada.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        enviar();
      } else if (ev.key === 'Tab' && !ev.shiftKey && P.sug.firstChild) {
        ev.preventDefault();
        P.sug.firstChild.click();
      } else if (ev.key === 'ArrowUp' && (!entrada.value || P.pos < P.dichos.length) && P.pos > 0) {
        ev.preventDefault();
        poner(P.dichos[--P.pos]);
      } else if (ev.key === 'ArrowDown' && P.pos < P.dichos.length) {
        ev.preventDefault();
        poner(P.dichos[++P.pos] || '');
      }
    });
    entrada.addEventListener('input', () => {
      alto();
      sugerir();
    });
    panel.addEventListener('keydown', (ev) => ev.key === 'Escape' && alternar(false));
    panel.addEventListener('dragover', (ev) => {
      ev.preventDefault();
      panel.classList.add('soltar');
    });
    panel.addEventListener('dragleave', () => panel.classList.remove('soltar'));
    panel.addEventListener('drop', (ev) => {
      ev.preventDefault();
      panel.classList.remove('soltar');
      adjuntar([...ev.dataTransfer.files]);
    });
    P.tecla = (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'k' && P.raiz.isConnected) {
        ev.preventDefault();
        if (!document.querySelector('.velo')) alternar();
      }
    };
    document.addEventListener('keydown', P.tecla, true);
    pestana('chat');
  }

  function alternar(abrir = !P.panel.classList.contains('abierto')) {
    P.panel.classList.toggle('abierto', abrir);
    P.fab.classList.toggle('activo', abrir);
    if (!abrir) return P.fab.focus();
    if (!P.chat.childElementCount) pintar(P.motor.bienvenida());
    P.entrada.focus();
  }
  function alto() {
    P.entrada.style.height = 'auto';
    P.entrada.style.height = Math.min(120, P.entrada.scrollHeight + 2) + 'px';
  }
  function poner(t) {
    P.entrada.value = t;
    P.entrada.focus();
    P.entrada.setSelectionRange(t.length, t.length);
    alto();
    P.sug.replaceChildren();
  }
  function sugerir() {
    P.sug.replaceChildren(...P.motor.sugerir(P.entrada.value).map((s) => boton('', s, () => poner(s), 'Completar (Tab)')));
  }
  function enviar() {
    const t = P.entrada.value.trim();
    if (!t || P.ocupado) return;
    poner('');
    escribir(t);
  }

  /** Una sola solicitud a la vez: evita registrar dos veces con un doble clic. */
  async function turno(dicho, fn) {
    if (P.ocupado) return;
    const p = P;
    p.ocupado = true;
    pestana('chat');
    p.chat.querySelectorAll('.arko-ops:not(.usadas)').forEach((x) => {
      x.classList.add('usadas');
      x.querySelectorAll('button').forEach((b) => (b.disabled = true));
    });
    if (dicho) burbuja('usuario', dicho);
    const espera = el('div', 'arko-espera', 'Un momento…');
    const reloj = setTimeout(() => p.chat.append(espera), 250);
    try {
      const r = await fn();
      if (p === P) pintar(r);
    } finally {
      clearTimeout(reloj);
      espera.remove();
      p.ocupado = false;
    }
  }
  function escribir(t) {
    if (P.dichos[P.dichos.length - 1] !== t) P.dichos.push(t);
    P.pos = P.dichos.length;
    return turno(t, () => P.motor.recibir(t));
  }
  function adjuntar(archivos) {
    if (!archivos.length) return;
    turno('📎 ' + archivos.map((f) => f.name).join(', '), async () => {
      const grandes = archivos.filter((f) => f.size > MAX_ARCHIVO);
      if (grandes.length) return [{ t: 'texto', nivel: 'aviso', texto: `El archivo «${grandes[0].name}» supera 20 MB.` }];
      return P.motor.adjuntar(await Promise.all(archivos.map(async (f) => ({ nombre: f.name, texto: await f.text(), guardar: () => P.dep.guardarDocumento(f) }))));
    });
  }

  function burbuja(quien, contenido, nivel) {
    const m = el('div', `arko-msg de-${quien} ${nivel || ''}`);
    const b = el('div', 'arko-burbuja');
    b.append(contenido);
    m.append(b);
    P.chat.append(m);
    return m;
  }
  function tabla(t) {
    const caja = el('div', 'arko-tw');
    const tb = el('table', 'arko-t');
    const fila = (celda, valores) => {
      const tr = el('tr');
      valores.forEach((v, i) => tr.append(el(celda, t.cols[i].der ? 'der' : '', v)));
      return tr;
    };
    const cab = el('thead');
    cab.append(fila('th', t.cols.map((c) => c.n)));
    const cu = el('tbody');
    t.filas.forEach((f, i) => {
      const tr = fila('td', f);
      const a = t.abre && t.abre[i];
      if (a) {
        tr.className = 'abre';
        tr.tabIndex = 0;
        tr.title = 'Abrir';
        tr.onclick = () => P.motor.elegir({ app: a });
        tr.onkeydown = (ev) => ev.key === 'Enter' && tr.onclick();
      }
      cu.append(tr);
    });
    tb.append(cab, cu);
    caja.append(tb);
    return caja;
  }
  function opciones(b) {
    const caja = el('div', 'arko-ops');
    b.ops.forEach((o) => {
      const x = boton(`arko-op${o.primaria ? ' pri' : ''}${o.tenue ? ' tenue' : ''}`, undefined, () => {
        if (P.ocupado) return;
        // Abrir una pantalla no gasta las demás opciones
        if (o.app) return o.cierra ? turno(o.n, () => P.motor.elegir(o)) : void P.motor.elegir(o);
        x.classList.add('elegida');
        turno(o.n, () => P.motor.elegir(o));
      });
      x.append(el('span', '', o.n));
      if (o.det) x.append(el('small', '', o.det));
      caja.append(x);
    });
    return caja;
  }
  function pintar(bloques) {
    let primero = null;
    for (const b of bloques) {
      let n;
      if (b.t === 'texto') n = burbuja('arko', rico(b.texto), b.nivel);
      else if (b.t === 'tabla') n = burbuja('arko', tabla(b), 'ancha');
      else if (b.t === 'ops') P.chat.append((n = opciones(b)));
      else if (b.t === 'copiar') {
        const f = document.createDocumentFragment();
        const area = el('textarea', 'arko-carta');
        area.value = b.texto;
        area.rows = 12;
        const c = boton('btn peq', 'Copiar', async () => {
          try {
            await navigator.clipboard.writeText(area.value);
          } catch {
            area.select();
            document.execCommand('copy');
          }
          c.textContent = '✓ Copiado';
        });
        f.append(area, c);
        n = burbuja('arko', f, 'ancha');
      } else if (b.t === 'kv') {
        const f = document.createDocumentFragment();
        if (b.titulo) f.append(el('div', 'arko-res-t', b.titulo));
        const t = el('table', 'arko-kv');
        b.filas.forEach(([k, v]) => {
          const tr = el('tr');
          tr.append(el('th', '', k), el('td', '', v));
          t.append(tr);
        });
        f.append(t);
        if (b.tabla) f.append(tabla(b.tabla));
        (b.avisos || []).forEach((a) => f.append(el('div', 'arko-alerta', a)));
        n = burbuja('arko', f, 'ancha');
      }
      primero = primero || n;
    }
    const c = P.motor.enCurso();
    P.curso.hidden = !c;
    P.curso.firstChild.textContent = c ? 'En curso: ' + c.toLowerCase() : '';
    // Se muestra desde el comienzo de la respuesta, salvo que quepa completa
    if (primero) P.chat.scrollTop = Math.min(P.chat.scrollHeight - P.chat.clientHeight, primero.offsetTop - 46);
  }

  function pestana(k) {
    P.panel.querySelectorAll('[data-arko]').forEach((b) => {
      b.classList.toggle('on', b.dataset.arko === k);
      b.setAttribute('aria-pressed', b.dataset.arko === k);
    });
    P.chat.hidden = k !== 'chat';
    P.vista.hidden = k === 'chat';
    if (k === 'sabe') sabe();
    if (k === 'hist') historial();
  }
  const ejemplo = (t) =>
    boton('arko-ej', `«${t}»`, () => {
      pestana('chat');
      poner(t);
    });
  function sabe() {
    const c = P.motor.catalogo();
    const v = P.vista;
    v.replaceChildren(el('p', 'arko-nota', 'Toque un ejemplo, cámbielo a su caso y envíelo. No hace falta decirlo con estas palabras.'));
    for (const g of c.consultas) {
      const d = el('div', 'arko-card');
      d.append(el('div', 'arko-card-t', g.t), ...g.ej.map(ejemplo));
      v.append(d);
    }
    for (const a of c.acciones) {
      const d = el('div', 'arko-card' + (a.puede ? '' : ' no'));
      d.append(el('div', 'arko-card-t', `${a.ic} ${a.n}`));
      if (!a.puede) d.append(el('p', 'arko-nota', `Lo hace: ${a.roles.join(' o ')}.`));
      else d.append(...a.ej.map((e) => (e.startsWith('(') ? el('p', 'arko-nota', e.slice(1, -1).replace(/^a/, 'A') + '.') : ejemplo(e))));
      v.append(d);
    }
    const al = P.motor.alias();
    if (al.length) {
      const d = el('div', 'arko-card');
      d.append(el('div', 'arko-card-t', '🧠 Nombres que me enseñó'));
      al.forEach((x) => {
        const f = el('div', 'arko-alias');
        f.append(
          el('span', '', `«${x.k}» es ${x.nombre}`),
          boton('btn peq', 'Olvidar', () => {
            P.motor.olvidar(x.k);
            sabe();
          }),
        );
        d.append(f);
      });
      v.append(d);
    }
    const l = el('div', 'arko-card');
    const ul = el('ul');
    ['Guardar sin mostrarle un resumen y sin su confirmación.', 'Hacer algo que su usuario no pueda hacer.', 'Borrar información.', 'Tocar usuarios, roles, contraseñas o el código de recuperación.', 'Conectarse a internet o a una inteligencia artificial.'].forEach((x) => ul.append(el('li', '', x)));
    l.append(el('div', 'arko-card-t', '🛡 Lo que nunca hago'), ul);
    v.append(l);
    v.scrollTop = 0;
  }
  function historial() {
    const e = P.dep.estado();
    const l = e.bitacora.filter((b) => / · vía ARKO$/.test(b.resumen)).slice(-200).reverse();
    const v = P.vista;
    v.replaceChildren(el('p', 'arko-nota', l.length ? 'Lo que se ha registrado por medio de ARKO. También está en la Bitácora, a nombre de quien lo confirmó.' : 'Todavía no se ha registrado nada por medio de ARKO.'));
    if (l.length) v.append(tabla({ cols: [{ n: 'Cuándo' }, { n: 'Quién' }, { n: 'Qué' }], filas: l.map((b) => [new Date(b.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' }), e.usuarios[b.usuario] ? e.usuarios[b.usuario].nombre : b.usuario, b.resumen.replace(/ · vía ARKO$/, '')]) }));
  }

  window.ArkoPanel = { montar };
})();
