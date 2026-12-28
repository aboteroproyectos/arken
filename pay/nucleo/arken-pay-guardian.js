/* ARKEN PAY · guardián: la única puerta entre las pantallas y la bitácora.
 *
 * En la app de escritorio corre en el proceso principal, fuera del alcance de las pantallas. Por eso:
 *   · quién escribe lo decide la sesión que se abrió con usuario y contraseña, no lo que diga la
 *     pantalla: nadie registra a nombre de otro ni fuera de su rol;
 *   · sin sesión no se entrega ningún dato, y las contraseñas y sus huellas nunca salen de aquí;
 *   · cada evento que llega del almacén se verifica (huella y enlace). Uno alterado se aparta, queda
 *     señalado y no detiene el programa.
 * El almacén ({ modo, leer, agregar, importar, documentos, ingresar?, salir? }) solo guarda y entrega.
 */
(function (raiz, fabrica) {
  const G = fabrica();
  if (typeof module === 'object' && module.exports) module.exports = G;
  else raiz.ArkenPayGuardian = G;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_FALLOS = 5;
  const HORA = 3600000;
  const falla = (mensaje, codigo) => Object.assign(new Error(mensaje), { codigo });

  /** Quita de un evento las huellas de contraseñas: las pantallas no las necesitan. */
  function sinClaves(ev) {
    const d = ev.datos;
    if (!d || (d.claveHash === undefined && d.recuperacionHash === undefined)) return ev;
    const datos = { ...d };
    for (const k of ['claveHash', 'recuperacionHash']) if (datos[k]) datos[k] = `pbkdf2$oculta$${ev.seq}`;
    return { ...ev, datos };
  }

  /**
   * ancla (opcional): { leer(), guardar(x) } recuerda en este equipo hasta dónde iba la bitácora. Si la
   * próxima vez hay menos registros o la huella no es la misma, alguien cambió el archivo por fuera.
   */
  function crearGuardian({ N, almacen, ancla, ahora = Date.now }) {
    let E = N.crearEstado();
    let eventos = [];
    let epoca = 1; // cambia cuando hay que volver a leer todo desde cero
    let sesion = null; // { id, bloqueada }
    let sinConexion = false;
    let reparado = '';
    let cambioExterno = ''; // aviso del ancla
    let cargado = false;
    let incierto = null; // último envío del que no hubo respuesta
    const resueltos = [];
    const alterados = new Map(); // seq → motivo
    const fallos = new Map(); // usuario → { n, hasta }
    let cola = Promise.resolve();
    const enOrden = (fn) => {
      const r = cola.then(fn, fn);
      cola = r.catch(() => {});
      return r;
    };

    /* ═════════════  Lectura y verificación  ═════════════ */
    async function revisar(ev, previo) {
      if ((ev.hashPrevio || '') !== previo) return 'no enlaza con el registro anterior';
      return (await N.hashEvento(ev)) === ev.hash ? '' : 'su contenido no corresponde a su huella: fue cambiado por fuera del programa';
    }
    async function recibir(nuevos) {
      let previo = eventos.length ? eventos[eventos.length - 1].hash : '';
      let rehacer = false;
      for (const ev of nuevos) {
        const malo = await revisar(ev, previo);
        previo = ev.hash;
        eventos.push(ev);
        if (malo) {
          alterados.set(ev.seq, malo);
          if (!rehacer) N.apartar(E, ev, `Registro alterado: ${malo}.`);
        } else if (!rehacer)
          try {
            N.aplicarTolerante(E, ev);
          } catch (err) {
            if (!err.parcial) throw err;
            rehacer = true;
          }
      }
      if (rehacer) reconstruir();
    }
    /** Vuelve a armar el estado cuando un registro falló a mitad de camino. */
    function reconstruir() {
      E = N.reconstruirTolerante(eventos.map((ev) => (alterados.has(ev.seq) ? { ...ev, tipo: 'registro.alterado' } : ev)));
      epoca++;
    }
    async function sincronizar() {
      let lista = await almacen.leer(eventos.length);
      const ult = eventos[eventos.length - 1];
      // La base cambió por debajo (otra base, una restauración): se empieza de nuevo
      if (eventos.length && ((lista.total !== undefined && lista.total < eventos.length) || (lista[0] && (lista[0].seq !== eventos.length + 1 || (lista[0].hashPrevio || '') !== ult.hash)))) {
        const todo = await almacen.leer(0);
        if (!todo[eventos.length - 1] || todo[eventos.length - 1].hash !== ult.hash) {
          E = N.crearEstado();
          eventos = [];
          alterados.clear();
          epoca++;
          lista = todo;
        }
      }
      sinConexion = lista.sinConexion || false;
      reparado = lista.reparado || '';
      if (lista.length) await recibir([...lista]);
      if (!cargado) await compararAncla();
      cargado = true;
      if (lista.length && !cambioExterno) await guardarAncla();
      if (incierto && !sinConexion) {
        const quedo = eventos.some((ev) => ev.id === incierto.id);
        resueltos.push({ tipo: incierto.tipo, quedo });
        incierto = null;
      }
      return lista.length;
    }

    async function compararAncla() {
      if (!ancla) return;
      const a = await Promise.resolve(ancla.leer()).catch(() => null);
      if (!a || !a.seq) return;
      if (eventos.length < a.seq) cambioExterno = `La última vez que se usó en este equipo había ${a.seq} registros y ahora hay ${eventos.length}: faltan ${a.seq - eventos.length}. Alguien pudo reemplazar o recortar los datos por fuera del programa.`;
      else if (eventos[a.seq - 1].hash !== a.hash) cambioExterno = `El registro ${a.seq} no es el mismo que había la última vez que se usó en este equipo. Los datos fueron reemplazados por fuera del programa.`;
    }
    async function guardarAncla() {
      if (!ancla || !eventos.length) return;
      const u = eventos[eventos.length - 1];
      await Promise.resolve(ancla.guardar({ seq: u.seq, hash: u.hash })).catch(() => {});
    }

    /* ═════════════  Sesión  ═════════════ */
    const usuarioDeSesion = () => {
      const u = sesion && E.usuarios[sesion.id];
      if (!u || !u.activo) {
        sesion = null;
        throw falla('Ingrese con su usuario y contraseña.', 'ingreso');
      }
      if (sesion.bloqueada) throw falla('La pantalla está bloqueada. Escriba su contraseña.', 'bloqueada');
      return u;
    };
    const exigirAdministrador = () => {
      const u = usuarioDeSesion();
      if (!u.roles.includes('administrador')) throw falla('Solo un administrador puede hacer esto.', 'permiso');
      return u;
    };
    const SIN_USUARIO = 'pbkdf2$210000$00112233445566778899aabbccddeeff$' + '0'.repeat(64);
    function frenar(nombre) {
      const f = fallos.get(nombre);
      if (f && f.hasta > ahora()) throw falla(`Demasiados intentos. Espere ${Math.ceil((f.hasta - ahora()) / 1000)} segundos.`, 'espera');
    }
    function contarFallo(nombre) {
      const f = fallos.get(nombre) || { n: 0, hasta: 0 };
      f.n++;
      if (f.n >= MAX_FALLOS) f.hasta = ahora() + 1000 * Math.min(900, 30 * 2 ** (f.n - MAX_FALLOS));
      fallos.set(nombre, f);
    }
    /** Comprueba usuario y contraseña. Con la nube, los verifica la base; sin conexión, solo este equipo. */
    async function comprobar(nombre, clave) {
      frenar(nombre);
      const u = Object.values(E.usuarios).find((x) => x.usuario === nombre);
      let ok = null;
      if (almacen.ingresar) {
        try {
          const r = await almacen.ingresar(nombre, clave);
          if (r) {
            if (r.espera) throw falla(`Demasiados intentos. Espere ${r.espera} segundos.`, 'espera');
            ok = r.ok;
          }
        } catch (e) {
          if (!e.sinRespuesta) throw e;
          sinConexion = String(e.message);
        }
      }
      if (ok === null) ok = await N.verificarClave(clave, u ? u.claveHash : SIN_USUARIO);
      if (!ok || !u || !u.activo) {
        contarFallo(nombre);
        throw falla('Usuario o contraseña incorrectos.', 'clave');
      }
      fallos.delete(nombre);
      return u;
    }
    const datosDeSesion = () => {
      const u = E.usuarios[sesion.id];
      return { id: u.id, usuario: u.usuario, nombre: u.nombre, roles: u.roles, debeCambiarClave: !!u.debeCambiarClave };
    };

    /* ═════════════  Escritura  ═════════════ */
    async function escribir(tipo, datos, usuario, opciones = {}) {
      for (let intento = 0; intento < 8; intento++) {
        await sincronizar();
        if (sinConexion) throw falla('Sin conexión con la base de datos en la nube: puede consultar, pero no registrar cambios.', 'conexion');
        if (E.requiereActualizar) throw falla('Otro equipo ya usa una versión más nueva de ARKEN PAY. Actualice este equipo para poder registrar; mientras tanto puede consultar.', 'version');
        if (opciones.antes) opciones.antes();
        const ult = eventos[eventos.length - 1];
        if (ult && Date.parse(ult.fecha) - ahora() > HORA) throw falla(`El reloj de este equipo está atrasado: el último registro es del ${new Date(ult.fecha).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}. Corrija la fecha y la hora de Windows.`, 'reloj');
        const ev = await N.sellarEvento(E, { tipo, datos, usuario });
        N.probar(E, ev); // lanza ErrorNegocio con el motivo
        let r;
        try {
          r = await almacen.agregar(ev, { codigo: opciones.codigo });
        } catch (e) {
          if (e.incierto) incierto = e.incierto;
          throw e;
        }
        if (r && r.conflicto) {
          await new Promise((s) => setTimeout(s, Math.round((30 + Math.random() * 90) * (intento + 1))));
          continue;
        }
        N.aplicar(E, ev);
        eventos.push(ev);
        if (!cambioExterno) await guardarAncla();
        return ev;
      }
      throw falla('Otros usuarios están registrando al mismo tiempo. Intente de nuevo.', 'conflicto');
    }
    const derivar = async (clave) => {
      N.validarClaveNueva(clave);
      return N.derivarClave(clave);
    };
    const nuevoCodigoConHuella = async () => {
      const codigo = N.generarCodigoRecuperacion();
      return { codigo, hash: await N.derivarClave(N.normalizarCodigo(codigo)) };
    };

    async function emitirDeSesion({ tipo, datos }) {
      const u = usuarioDeSesion();
      if (['sistema.iniciado', 'sistema.recuperacion_definida', 'usuario.clave_recuperada'].includes(tipo)) throw falla('Ese registro no se hace por aquí.', 'permiso');
      const d = JSON.parse(JSON.stringify(datos || {}));
      for (const k of ['claveHash', 'recuperacionHash', 'esquema']) delete d[k];
      if (tipo === 'usuario.clave_cambiada') {
        if (!u.debeCambiarClave) {
          frenar(u.usuario);
          if (!(await N.verificarClave(d.claveActual || '', u.claveHash))) {
            contarFallo(u.usuario);
            throw falla('La contraseña actual no es correcta.', 'clave');
          }
          fallos.delete(u.usuario);
        }
        if (await N.verificarClave(d.clave || '', u.claveHash)) throw falla('La contraseña nueva debe ser distinta de la actual.');
        d.id = u.id;
      }
      if (tipo.startsWith('usuario.') && d.clave) d.claveHash = await derivar(d.clave);
      delete d.clave;
      delete d.claveActual;
      if (tipo === 'usuario.creado') d.debeCambiarClave = true;
      const ev = await escribir(tipo, d, u.id, {
        antes: () => {
          if (usuarioDeSesion().debeCambiarClave && tipo !== 'usuario.clave_cambiada') throw falla('Primero defina su propia contraseña.', 'cambiar_clave');
        },
      });
      return { seq: ev.seq, id: ev.id };
    }

    /* ═════════════  Lo que se ofrece afuera  ═════════════ */
    return {
      /** Lo mínimo para la pantalla de ingreso. No incluye datos de nadie. */
      estadoPublico: () =>
        enOrden(async () => {
          await sincronizar();
          return { iniciado: E.iniciado, hayUsuarios: Object.keys(E.usuarios).length > 0, hayRecuperacion: !!E.recuperacion, facturas: Object.keys(E.facturas).length, registros: eventos.length, modo: almacen.modo, sinConexion, reparado };
        }),

      instalar: ({ instalacion, nombre, usuario, clave }) =>
        enOrden(async () => {
          await sincronizar();
          if (Object.keys(E.usuarios).length) throw falla('Esta instalación ya tiene usuarios. Ingrese con el suyo.');
          const login = String(usuario || '').trim().toLowerCase();
          if (!String(nombre || '').trim()) throw falla('Escriba su nombre.');
          if (!/^[a-z0-9._-]{3,60}$/.test(login)) throw falla('El usuario solo admite letras sin tildes, números, punto, guion y guion bajo, sin espacios (mínimo 3). Ejemplo: adolfo');
          const claveHash = await derivar(clave);
          const c = await nuevoCodigoConHuella();
          const yaIniciado = E.iniciado; // un intento anterior quedó a la mitad
          if (!yaIniciado) await escribir('sistema.iniciado', { nombre: instalacion, recuperacionHash: c.hash }, '');
          const id = N.nuevoId('u');
          await escribir('usuario.creado', { id, usuario: login, nombre, roles: ['administrador'], claveHash }, '');
          if (yaIniciado) {
            await comprobar(login, clave);
            await escribir('sistema.recuperacion_definida', { recuperacionHash: c.hash }, id);
            if (almacen.salir) await almacen.salir();
          }
          return { codigo: c.codigo };
        }),

      ingresar: ({ usuario, clave }) =>
        enOrden(async () => {
          sesion = null;
          await sincronizar();
          const u = await comprobar(String(usuario || '').trim().toLowerCase(), String(clave || ''));
          sesion = { id: u.id, bloqueada: false };
          return { ...datosDeSesion(), esquemaViejo: !!(almacen.esquemaViejo && almacen.esquemaViejo()) };
        }),
      /** Misma persona, después de un rato sin usar el programa o cuando venció la sesión de la nube. */
      desbloquear: ({ clave }) =>
        enOrden(async () => {
          if (!sesion || !E.usuarios[sesion.id]) throw falla('Ingrese con su usuario y contraseña.', 'ingreso');
          await comprobar(E.usuarios[sesion.id].usuario, String(clave || ''));
          sesion.bloqueada = false;
          return datosDeSesion();
        }),
      bloquear: async () => {
        if (sesion) sesion.bloqueada = true;
        return true;
      },
      salir: () =>
        enOrden(async () => {
          sesion = null;
          if (almacen.salir) await almacen.salir();
          return true;
        }),

      /** Registros desde un número, sin contraseñas. Si «epoca» cambia, la pantalla vuelve a leer todo. */
      leer: (desde = 0, epocaConocida) =>
        enOrden(async () => {
          usuarioDeSesion();
          await sincronizar();
          usuarioDeSesion();
          const d = epocaConocida === epoca ? Number(desde) || 0 : 0;
          const apartados = E.cuarentena.map((c) => ({ seq: c.seq, motivo: c.motivo }));
          return { eventos: eventos.slice(d).map(sinClaves), desde: d, epoca, apartados, alterados: [...alterados.keys()], sinConexion, reparado, cambioExterno, requiereActualizar: E.requiereActualizar, resueltos: resueltos.splice(0) };
        }),
      emitir: (x) => enOrden(() => emitirDeSesion(x || {})),

      nuevoCodigo: () =>
        enOrden(async () => {
          const u = exigirAdministrador();
          const c = await nuevoCodigoConHuella();
          await escribir('sistema.recuperacion_definida', { recuperacionHash: c.hash }, u.id, { antes: exigirAdministrador });
          return { codigo: c.codigo };
        }),
      recuperar: ({ usuario, codigo, clave }) =>
        enOrden(async () => {
          await sincronizar();
          frenar('código de recuperación');
          const u = Object.values(E.usuarios).find((x) => x.usuario === String(usuario || '').trim().toLowerCase());
          const cod = N.normalizarCodigo(codigo);
          const bien = await N.verificarClave(cod, E.recuperacion ? E.recuperacion.hash : SIN_USUARIO);
          if (!bien || !u || !u.activo || !u.roles.includes('administrador')) {
            contarFallo('código de recuperación');
            throw falla('El usuario no es un administrador o el código no es correcto.', 'clave');
          }
          const claveHash = await derivar(clave);
          const c = await nuevoCodigoConHuella();
          await escribir('usuario.clave_recuperada', { id: u.id, claveHash, recuperacionHash: c.hash }, '', { codigo: cod });
          fallos.delete('código de recuperación');
          fallos.delete(u.usuario);
          return { codigo: c.codigo };
        }),

      /** Vuelve a revisar toda la bitácora, registro por registro. */
      verificar: () =>
        enOrden(async () => {
          usuarioDeSesion();
          await sincronizar();
          const v = await N.verificarCadena(eventos);
          return { ...v, eventos: eventos.length, alterados: alterados.size, cambioExterno };
        }),
      /** Un administrador da por visto el aviso de datos reemplazados y se sigue desde lo que hay. */
      aceptarCambioExterno: () =>
        enOrden(async () => {
          exigirAdministrador();
          cambioExterno = '';
          await guardarAncla();
          return true;
        }),

      documentos: {
        guardar: async (hash, base64, nombre) => (usuarioDeSesion(), almacen.documentos.guardar(hash, base64, nombre)),
        leer: async (hash) => (usuarioDeSesion(), almacen.documentos.leer(hash)),
      },

      /** Para el proceso principal: copias y restauración. */
      administrador: () => exigirAdministrador() && true,
      conSesion: () => usuarioDeSesion() && true,
      vacio: () => enOrden(async () => (await sincronizar(), eventos.length === 0)),
      todos: () => enOrden(async () => (await sincronizar(), [...eventos])),
      /** Reemplaza todo por los eventos de una copia ya revisada. */
      restaurar: (nuevos) =>
        enOrden(async () => {
          const v = await N.verificarCadena(nuevos);
          if (!v.ok) throw falla(`La copia no pasó la verificación: ${v.motivo}`);
          // Con el archivo de este equipo dañado no hay cómo ingresar: ahí la copia es la salida
          const danado = await sincronizar().then(() => false, (e) => (almacen.modo === 'local' ? true : Promise.reject(e)));
          if (!danado && eventos.length) exigirAdministrador();
          const r = await almacen.importar(nuevos);
          await reiniciar(nuevos[nuevos.length - 1]);
          return r;
        }),
      /** Se empezó de cero o se cambió de base: se olvida lo leído y la sesión. */
      reiniciar: () => enOrden(() => reiniciar(null)),
    };

    async function reiniciar(ultimo) {
      E = N.crearEstado();
      eventos = [];
      alterados.clear();
      sesion = null;
      incierto = null;
      cambioExterno = '';
      cargado = false;
      epoca++;
      if (ancla) await Promise.resolve(ancla.guardar(ultimo ? { seq: ultimo.seq, hash: ultimo.hash } : null)).catch(() => {});
    }
  }

  return { crearGuardian, sinClaves };
});
