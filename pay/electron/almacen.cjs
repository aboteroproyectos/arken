// ARKEN PAY · app de escritorio · almacén de la bitácora de eventos.
//
// Toda la información de ARKEN PAY es una lista de eventos encadenados (ver nucleo/). El almacén
// solo guarda y entrega esos eventos; las reglas de negocio las valida el núcleo antes de enviar.
// Garantías del almacén, en los dos modos:
//   · solo agrega: no hay forma de editar ni borrar un evento;
//   · orden estricto: un evento solo entra si su número es el siguiente y enlaza con el hash del
//     último. Si otro usuario escribió primero, la respuesta es «conflicto» y el programa vuelve a
//     leer, revalida y reintenta.
//
// Modos:
//   local · un archivo eventos.jsonl en la carpeta de la app. Para probar o para un solo equipo.
//   nube  · una base PostgreSQL en Supabase (supabase/esquema.sql). Varios usuarios y equipos. La
//           tabla no admite UPDATE ni DELETE (disparador) y solo se escribe por la función
//           arken_pay_agregar_evento, que verifica número y enlace dentro de una transacción.
//           Se guarda una copia local de lo leído (una por proyecto) para abrir rápido.
//
// Un corte de luz puede dejar la última línea a medias. Al abrir se repara: se guarda el archivo como
// estaba en «danados», se quita solo el pedazo incompleto y se sigue desde el último registro bueno.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const readline = require('node:readline');
const { once } = require('node:events');
const crypto = require('node:crypto');

const RE_DIARIA = /^ARKEN_PAY_eventos_\d{4}-\d{2}-\d{2}\.jsonl$/;

function validarForma(ev) {
  if (!ev || typeof ev !== 'object') throw new Error('Evento inválido.');
  if (!Number.isSafeInteger(ev.seq) || ev.seq < 1) throw new Error('Número de evento inválido.');
  for (const k of ['id', 'tipo', 'fecha', 'hash']) if (typeof ev[k] !== 'string' || !ev[k]) throw new Error(`Evento sin ${k}.`);
  if (typeof ev.usuario !== 'string' || typeof ev.hashPrevio !== 'string') throw new Error('Evento incompleto.');
  if (!ev.datos || typeof ev.datos !== 'object') throw new Error('Evento sin datos.');
  if (JSON.stringify(ev).length > 5 * 1024 * 1024) throw new Error('Evento demasiado grande (más de 5 MB).');
  return { seq: ev.seq, id: ev.id, tipo: ev.tipo, fecha: ev.fecha, usuario: ev.usuario, datos: ev.datos, hashPrevio: ev.hashPrevio, hash: ev.hash };
}

// En Windows, el antivirus, el indexador o una copia en curso pueden tener el archivo abierto un
// instante y la operación falla con EBUSY, EPERM o EACCES. Se reintenta con espera creciente
// (hasta unos 6 segundos) antes de mostrar el error.
const BLOQUEO = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);
async function reintentar(fn, intentos = 12) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!BLOQUEO.has(e && e.code) || i >= intentos - 1) {
        if (e && BLOQUEO.has(e.code)) e.message = `Windows tiene ocupado el archivo de datos (${e.code}). Cierre otras ventanas de ARKEN PAY y programas que lo estén abriendo (antivirus, OneDrive, Excel) e intente de nuevo. Detalle: ${e.message}`;
        throw e;
      }
      await new Promise((r) => setTimeout(r, Math.min(1000, 50 * 2 ** i)));
    }
  }
}

const sello = () => new Date().toISOString().replace(/[:.]/g, '-');

/**
 * Separa los eventos de un archivo .jsonl. Devuelve { eventos, dano }: dano = null si está perfecto o
 * la descripción de lo que se pudo recuperar. Lanza error si falta algo en el medio.
 */
function partirJsonl(texto) {
  const eventos = [];
  let dano = texto && !texto.endsWith('\n') ? 'La última línea no terminó de escribirse.' : null;
  const lineas = texto.split('\n');
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i].trim();
    if (!l) continue;
    try {
      eventos.push(JSON.parse(l));
      continue;
    } catch {
      // sigue abajo
    }
    // Una línea a medias a la que se le pegó el registro siguiente: se rescatan los que estén enteros
    const rescatados = [];
    let resto = l;
    for (let k = resto.lastIndexOf('{"seq":'); k > 0; k = resto.lastIndexOf('{"seq":', k - 1)) {
      try {
        rescatados.unshift(JSON.parse(resto.slice(k)));
        resto = resto.slice(0, k);
        k = resto.length;
      } catch {
        // no empieza aquí: se prueba más atrás
      }
    }
    try {
      rescatados.unshift(JSON.parse(resto));
    } catch {
      // el pedazo inicial está incompleto: se descarta
    }
    const ultima = !lineas.slice(i + 1).some((x) => x.trim());
    const sigue = rescatados.length && (!eventos.length || rescatados[0].seq === eventos[eventos.length - 1].seq + 1);
    if (!ultima && !sigue) throw new Error(`El archivo de eventos está dañado en la línea ${i + 1}. Restaure la última copia de seguridad desde Configuración › Copias.`);
    if (sigue) eventos.push(...rescatados);
    dano = ultima && !rescatados.length ? `El último registro (línea ${i + 1}) quedó a medias por un cierre inesperado y se descartó.` : `La línea ${i + 1} tenía un registro a medias; se recuperaron los completos.`;
  }
  return { eventos, dano };
}

async function escribirEntero(archivo, contenido) {
  const tmp = archivo + '.tmp';
  const fh = await reintentar(() => fsp.open(tmp, 'w'));
  try {
    await fh.writeFile(contenido);
    await fh.sync();
  } finally {
    await fh.close();
  }
  await reintentar(() => fsp.rename(tmp, archivo));
}

/** Lee el archivo y, si estaba dañado al final, lo deja reparado y guarda cómo estaba. */
async function leerJsonl(archivo) {
  let texto;
  try {
    texto = await reintentar(() => fsp.readFile(archivo, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const { eventos, dano } = partirJsonl(texto);
  if (dano) {
    const dir = path.join(path.dirname(archivo), 'danados');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, `${path.basename(archivo, '.jsonl')}-${sello()}.jsonl`), texto);
    await escribirEntero(archivo, eventos.map((e) => JSON.stringify(e) + '\n').join(''));
    eventos.reparado = dano;
  }
  return eventos;
}

/** Agrega una línea y comprueba en el disco que quedó completa. Si algo falla, deja todo como estaba. */
async function agregarLinea(archivo, obj) {
  const linea = Buffer.from(JSON.stringify(obj) + '\n');
  const fh = await reintentar(() => fsp.open(archivo, 'a+'));
  let antes = 0;
  let fallo = null;
  try {
    antes = (await fh.stat()).size;
    await fh.appendFile(linea);
    await fh.sync();
    const leido = Buffer.alloc(linea.length);
    const { bytesRead } = await fh.read(leido, 0, linea.length, antes);
    if (bytesRead !== linea.length || !leido.equals(linea)) throw new Error('El registro no quedó completo en el disco. Revise el espacio libre y el estado del disco.');
  } catch (e) {
    fallo = e;
  } finally {
    await fh.close();
  }
  if (fallo) {
    await reintentar(() => fsp.truncate(archivo, antes)).catch(() => {});
    throw fallo.code === 'ENOSPC' ? new Error('No hay espacio en el disco: no se guardó nada. Libere espacio e intente de nuevo.') : fallo;
  }
}

/* ═════════════  Copias de seguridad  ═════════════
 * Copia diaria: la bitácora completa del día (se guardan las últimas) y los documentos, cada uno una
 * sola vez. Si hay una segunda carpeta (memoria USB, OneDrive, disco de red), se copia igual allá.
 */
const hashesDe = (eventos) => {
  const h = new Set();
  const ver = (x) => {
    if (Array.isArray(x)) x.forEach(ver);
    else if (x && typeof x === 'object')
      for (const [k, v] of Object.entries(x)) {
        if ((k === 'hash' || k === 'xmlHash') && typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)) h.add(v);
        else ver(v);
      }
  };
  for (const e of eventos) ver(e.datos);
  return [...h];
};

async function copiarEn(dir, eventos, documentos, diarias) {
  await fsp.mkdir(dir, { recursive: true });
  const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  await escribirEntero(path.join(dir, `ARKEN_PAY_eventos_${hoy}.jsonl`), eventos.map((e) => JSON.stringify(e) + '\n').join(''));
  const viejas = (await fsp.readdir(dir)).filter((n) => RE_DIARIA.test(n)).sort();
  for (const n of viejas.slice(0, Math.max(0, viejas.length - diarias))) await fsp.unlink(path.join(dir, n)).catch(() => {});
  const docs = path.join(dir, 'documentos');
  await fsp.mkdir(docs, { recursive: true });
  let faltan = 0;
  for (const h of hashesDe(eventos)) {
    const destino = path.join(docs, h);
    if (fs.existsSync(destino)) continue;
    const b64 = await documentos.leer(h).catch(() => null);
    if (b64 === null) faltan++;
    else await escribirEntero(destino, Buffer.from(b64, 'base64'));
  }
  return { faltan };
}

function crearCopias({ dir, leerEventos, documentos, diarias = 30, segunda = () => '' }) {
  let ultima = 0;
  const estado = { fecha: '', error: '', segunda: '' };
  async function hacer(forzar) {
    if (!forzar && Date.now() - ultima < 10 * 60 * 1000) return estado;
    ultima = Date.now();
    const eventos = await leerEventos();
    if (!eventos.length) return estado;
    try {
      await copiarEn(dir, eventos, documentos, diarias);
      Object.assign(estado, { fecha: new Date().toISOString(), error: '' });
    } catch (e) {
      estado.error = String(e.message || e);
    }
    const otra = segunda();
    estado.segunda = '';
    if (otra)
      try {
        await copiarEn(path.join(otra, 'ARKEN PAY copias'), eventos, documentos, diarias);
      } catch (e) {
        estado.segunda = `No se pudo copiar en ${otra}: ${e.message || e}`;
      }
    return estado;
  }
  return { hacer, estado: () => ({ ...estado }) };
}

/** Copia completa en un solo archivo .arkenpay: la bitácora y todos los documentos, comprimidos. */
async function escribirCopia(archivo, eventos, documentos, version = '') {
  const tmp = archivo + '.tmp';
  const gz = zlib.createGzip();
  const salida = fs.createWriteStream(tmp);
  const fin = once(salida, 'finish');
  fin.catch(() => {});
  const poner = async (o) => {
    if (!gz.write(JSON.stringify(o) + '\n')) await once(gz, 'drain');
  };
  gz.pipe(salida);
  const hashes = hashesDe(eventos);
  let docs = 0;
  await poner({ formato: 'arken-pay-copia', version: 1, programa: version, creada: new Date().toISOString(), eventos: eventos.length, documentos: hashes.length });
  for (const e of eventos) await poner({ e });
  for (const h of hashes) {
    const b64 = await documentos.leer(h).catch(() => null);
    if (b64 === null) continue;
    await poner({ d: h, c: b64 });
    docs++;
  }
  await poner({ fin: true, documentos: docs });
  gz.end();
  await fin;
  await reintentar(() => fsp.rename(tmp, archivo));
  return { eventos: eventos.length, documentos: docs, faltan: hashes.length - docs };
}

/** Lee una copia completa (.arkenpay) o una bitácora suelta (.jsonl). alDocumento(hash, base64) recibe cada soporte. */
async function leerCopia(archivo, alDocumento) {
  if (/\.jsonl$/i.test(archivo)) {
    const { eventos } = partirJsonl(await fsp.readFile(archivo, 'utf8'));
    if (alDocumento) {
      const docs = path.join(path.dirname(archivo), 'documentos');
      for (const h of hashesDe(eventos)) if (fs.existsSync(path.join(docs, h))) await alDocumento(h, (await fsp.readFile(path.join(docs, h))).toString('base64'));
    }
    return { eventos, cabecera: { creada: '', documentos: hashesDe(eventos).length } };
  }
  const gz = zlib.createGunzip();
  const entrada = fs.createReadStream(archivo);
  let error = null;
  const danar = () => (error = new Error('El archivo de la copia está dañado o incompleto.'));
  entrada.on('error', (e) => gz.destroy(e));
  gz.on('error', danar);
  const eventos = [];
  let cabecera = null;
  let completa = false;
  try {
    for await (const l of readline.createInterface({ input: entrada.pipe(gz), crlfDelay: Infinity })) {
      if (!l) continue;
      const o = JSON.parse(l);
      if (!cabecera) {
        if (o.formato !== 'arken-pay-copia') throw new Error('El archivo no es una copia de ARKEN PAY.');
        cabecera = o;
      } else if (o.e) eventos.push(o.e);
      else if (o.d) {
        validarDoc(o.d, o.c);
        if (alDocumento) await alDocumento(o.d, o.c);
      } else if (o.fin) completa = true;
    }
  } catch (e) {
    if (/no es una copia/.test(e.message)) throw e;
    danar();
  }
  if (error || !completa || !cabecera || cabecera.eventos !== eventos.length) throw error || new Error('El archivo de la copia está dañado o incompleto.');
  return { eventos, cabecera };
}

/* ═════════════  Modo local  ═════════════ */
function crearLocal({ carpeta, segunda }) {
  const archivo = path.join(carpeta, 'eventos.jsonl');
  const dirDiarias = path.join(carpeta, 'copias-diarias');
  let eventos = null;
  let reparado = '';
  let cola = Promise.resolve();
  const enOrden = (fn) => {
    const r = cola.then(fn, fn);
    cola = r.catch(() => {});
    return r;
  };
  const documentos = crearDocumentosLocales(path.join(carpeta, 'documentos'));
  // En la misma cola que las escrituras, para no leer un archivo a medio escribir (y en Windows, para
  // no chocar con él)
  const copias = crearCopias({ dir: dirDiarias, leerEventos: cargar, documentos, segunda });
  async function cargar() {
    if (!eventos) {
      await fsp.mkdir(carpeta, { recursive: true });
      const lista = await leerJsonl(archivo);
      lista.forEach((e, i) => {
        if (e.seq !== i + 1) throw new Error(`El archivo de eventos tiene un hueco en el número ${i + 1}. Restaure la última copia de seguridad.`);
      });
      reparado = lista.reparado || '';
      eventos = lista;
    }
    return eventos;
  }
  return {
    modo: 'local',
    info: async () => ({ modo: 'local', ubicacion: archivo, eventos: (await cargar()).length }),
    leer: (desde = 0) =>
      enOrden(async () => {
        const lista = await cargar();
        const out = lista.slice(desde);
        out.total = lista.length;
        out.reparado = reparado;
        return out;
      }),
    agregar: (ev) =>
      enOrden(async () => {
        const lista = await cargar();
        const e = validarForma(ev);
        const ultimo = lista[lista.length - 1];
        if (e.seq !== lista.length + 1 || e.hashPrevio !== (ultimo ? ultimo.hash : '')) return { conflicto: true, ultimo: lista.length };
        await agregarLinea(archivo, e);
        lista.push(e);
        enOrden(() => copias.hacer()).catch(() => {});
        return { ok: true, seq: e.seq };
      }),
    carpetaCopias: () => dirDiarias,
    copiar: () => enOrden(() => copias.hacer(true)),
    estadoCopias: copias.estado,
    /** Reemplaza todo por una copia. Lo que había queda archivado al lado, no se borra. */
    importar: (nuevos) =>
      enOrden(async () => {
        await fsp.mkdir(carpeta, { recursive: true });
        let anterior = '';
        if (fs.existsSync(archivo)) {
          anterior = path.join(carpeta, `eventos-archivado-${sello()}.jsonl`);
          await reintentar(() => fsp.copyFile(archivo, anterior));
        }
        await escribirEntero(archivo, nuevos.map((e) => JSON.stringify(validarForma(e)) + '\n').join(''));
        eventos = null;
        return { ok: true, eventos: nuevos.length, anterior };
      }),
    // Empezar de cero en este equipo (por ejemplo, si nadie recuerda la contraseña del administrador
    // y no hay código de recuperación). No borra: la bitácora se guarda aparte con la fecha.
    archivar: () =>
      enOrden(async () => {
        await fsp.mkdir(carpeta, { recursive: true });
        const destino = path.join(carpeta, `eventos-archivado-${sello()}.jsonl`);
        try {
          await reintentar(() => fsp.rename(archivo, destino));
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
        eventos = null;
        return { ok: true, archivo: destino };
      }),
    documentos,
  };
}

/* Documentos (XML y PDF de facturas y notas): se guardan por su hash SHA-256 y nunca se reemplazan. */
const MAX_DOC = 15 * 1024 * 1024;
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function validarDoc(hash, base64) {
  if (!/^[0-9a-f]{64}$/.test(String(hash))) throw new Error('Hash de documento inválido.');
  const buf = Buffer.from(String(base64), 'base64');
  if (buf.length === 0 || buf.length > MAX_DOC) throw new Error('El documento está vacío o supera 15 MB.');
  if (sha256(buf) !== hash) throw new Error('El documento no corresponde a su hash.');
  return buf;
}
function crearDocumentosLocales(dir) {
  return {
    guardar: async (hash, base64, nombre) => {
      const buf = validarDoc(hash, base64);
      await fsp.mkdir(dir, { recursive: true });
      const destino = path.join(dir, hash);
      if (!fs.existsSync(destino)) await escribirEntero(destino, buf);
      return { ok: true, hash, nombre: String(nombre || '') };
    },
    leer: async (hash) => {
      if (!/^[0-9a-f]{64}$/.test(String(hash))) throw new Error('Hash inválido.');
      try {
        const buf = await fsp.readFile(path.join(dir, hash));
        if (sha256(buf) !== hash) throw new Error('El documento guardado en este equipo está dañado. Restáurelo desde una copia.');
        return buf.toString('base64');
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
  };
}

/* ═════════════  Modo nube (Supabase)  ═════════════ */
function crearNube({ url, claveAnonima, correo, clave, carpeta, segunda, fetch = globalThis.fetch, espera = 20000 }) {
  const base = String(url || '').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(base) && !/^https:\/\/[\w.-]+(:\d+)?$/i.test(base)) throw new Error('La dirección del proyecto debe ser https://xxxx.supabase.co');
  if (!claveAnonima) throw new Error('Falta la clave pública (anon) del proyecto.');
  // Un archivo por proyecto: al cambiar de base no se mezclan los datos de una con los de otra
  const cache = path.join(carpeta, `cache-nube-${sha256(Buffer.from(base)).slice(0, 12)}.jsonl`);
  const locales = crearDocumentosLocales(path.join(carpeta, 'documentos'));
  let sesion = null; // { access_token, refresh_token, expira }
  let persona = ''; // sesión de ARKEN PAY de quien ingresó (arken_pay_ingresar)
  let esquemaViejo = false; // la base aún tiene el esquema.sql de la 0.2
  let verificada = false; // la copia local ya se comparó con la base
  let eventos = null;
  let cola = Promise.resolve();
  const enOrden = (fn) => {
    const r = cola.then(fn, fn);
    cola = r.catch(() => {});
    return r;
  };

  async function pedir(ruta, opciones = {}, conSesion = true) {
    const cab = { apikey: claveAnonima, 'Content-Type': 'application/json', ...(opciones.headers || {}) };
    if (conSesion) cab.Authorization = 'Bearer ' + (await token());
    let r;
    try {
      r = await fetch(base + ruta, { ...opciones, headers: cab, signal: AbortSignal.timeout(opciones.espera || espera) });
      r.cuerpoTexto = await r.text();
    } catch (e) {
      const tarde = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      throw Object.assign(new Error(tarde ? 'La base de datos en la nube no respondió a tiempo. Revise internet e intente de nuevo.' : 'Sin conexión con la base de datos en la nube. Revise internet. (' + (e.message || e) + ')'), { sinRespuesta: true });
    }
    const texto = r.cuerpoTexto;
    let cuerpo = null;
    try {
      cuerpo = texto ? JSON.parse(texto) : null;
    } catch {
      cuerpo = texto;
    }
    if (!r.ok) {
      const msg = (cuerpo && (cuerpo.message || cuerpo.msg || cuerpo.error_description || cuerpo.error)) || texto || r.statusText;
      const err = new Error(String(msg));
      err.status = r.status;
      err.cuerpo = cuerpo;
      throw err;
    }
    return { cuerpo, cabeceras: r.headers };
  }

  async function token() {
    const ahora = Date.now();
    if (sesion && sesion.expira - 60000 > ahora) return sesion.access_token;
    let cuerpo;
    try {
      if (sesion && sesion.refresh_token) {
        ({ cuerpo } = await pedir('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: sesion.refresh_token }) }, false));
      }
    } catch {
      cuerpo = null;
    }
    if (!cuerpo) {
      try {
        ({ cuerpo } = await pedir('/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: correo, password: clave }) }, false));
      } catch (e) {
        if (e.status === 400) throw new Error('El correo o la contraseña de la conexión a la nube no son válidos.');
        throw e;
      }
    }
    sesion = { access_token: cuerpo.access_token, refresh_token: cuerpo.refresh_token, expira: ahora + (cuerpo.expires_in || 3600) * 1000 };
    return sesion.access_token;
  }

  const deFila = (f) => ({ seq: Number(f.seq), id: f.id, tipo: f.tipo, fecha: f.fecha, usuario: f.usuario, datos: f.datos, hashPrevio: f.hash_previo, hash: f.hash });

  async function cargarCache() {
    if (eventos) return eventos;
    await fsp.mkdir(carpeta, { recursive: true });
    let lista = [];
    try {
      lista = await leerJsonl(cache);
      if (lista.some((e, i) => e.seq !== i + 1 || (e.hashPrevio || '') !== (i ? lista[i - 1].hash : ''))) lista = [];
    } catch {
      lista = [];
    }
    if (!lista.length) await fsp.rm(cache, { force: true }); // es solo una copia: se vuelve a bajar
    return (eventos = lista);
  }

  const COLUMNAS = 'select=seq,id,tipo,fecha,usuario,datos,hash_previo,hash';
  async function traerNuevos() {
    let lista = await cargarCache();
    // La copia de este equipo debe coincidir con la base: si no, se descarta y se baja de nuevo
    if (!verificada && lista.length) {
      const ult = lista[lista.length - 1];
      const { cuerpo } = await pedir(`/rest/v1/arken_pay_eventos?select=seq,hash&seq=eq.${ult.seq}`);
      if (!Array.isArray(cuerpo) || !cuerpo[0] || cuerpo[0].hash !== ult.hash) {
        await fsp.rm(cache, { force: true });
        lista = eventos = [];
      }
    }
    verificada = true;
    for (;;) {
      const desde = lista.length;
      const { cuerpo } = await pedir(`/rest/v1/arken_pay_eventos?${COLUMNAS}&seq=gt.${desde}&order=seq.asc&limit=1000`);
      if (!Array.isArray(cuerpo) || cuerpo.length === 0) break;
      const nuevos = cuerpo.map(deFila);
      nuevos.forEach((ev, i) => {
        if (ev.seq !== desde + i + 1) throw new Error('La base de la nube entregó eventos fuera de orden.');
      });
      await guardarEnCache(nuevos);
      lista.push(...nuevos);
      if (cuerpo.length < 1000) break;
    }
    return lista;
  }
  // La copia local acelera la próxima apertura; si el disco falla, el programa sigue con la base
  async function guardarEnCache(nuevos) {
    try {
      if (nuevos.length === 1) await agregarLinea(cache, nuevos[0]);
      else await fsp.appendFile(cache, nuevos.map((e) => JSON.stringify(e) + '\n').join(''));
    } catch {
      await fsp.rm(cache, { force: true }).catch(() => {});
    }
  }
  const llamar = (fn, args, opciones = {}) => pedir(`/rest/v1/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args), ...opciones });
  const noExiste = (e) => e.status === 404 || /PGRST202|Could not find the function|does not exist/i.test(`${e.message} ${(e.cuerpo && e.cuerpo.code) || ''}`);
  /** ¿Quedó guardado el evento que se envió y del que no hubo respuesta? null = no se sabe. */
  async function quedoGuardado(e) {
    try {
      const { cuerpo } = await pedir(`/rest/v1/arken_pay_eventos?select=seq,hash&seq=eq.${e.seq}`);
      return Array.isArray(cuerpo) && cuerpo[0] ? cuerpo[0].hash === e.hash : null;
    } catch {
      return null;
    }
  }
  async function versionEsquema() {
    try {
      const v = Number((await llamar('arken_pay_version', {})).cuerpo) || 1;
      esquemaViejo = v < 2;
      return v;
    } catch (e) {
      if (!noExiste(e)) throw e;
      esquemaViejo = true;
      return 1;
    }
  }
  const copias = crearCopias({ dir: path.join(carpeta, 'copias-diarias'), leerEventos: cargarCache, documentos: { leer: (h) => leerDocumento(h) }, segunda });
  async function leerDocumento(hash) {
    const local = await locales.leer(hash).catch(() => null);
    if (local) return local;
    const { cuerpo } = await pedir(`/rest/v1/arken_pay_documentos?select=contenido&hash=eq.${hash}`, { espera: 120000 });
    if (!Array.isArray(cuerpo) || !cuerpo[0]) return null;
    await locales.guardar(hash, cuerpo[0].contenido).catch(() => {});
    return cuerpo[0].contenido;
  }

  return {
    modo: 'nube',
    info: async () => ({ modo: 'nube', ubicacion: base, correo, eventos: (await cargarCache()).length }),
    probar: async () => {
      await token();
      const { cuerpo } = await pedir('/rest/v1/arken_pay_eventos?select=seq&order=seq.desc&limit=1');
      return { ok: true, eventos: Array.isArray(cuerpo) && cuerpo[0] ? Number(cuerpo[0].seq) : 0, esquema: await versionEsquema() };
    },
    leer: (desde = 0) =>
      enOrden(async () => {
        let lista;
        let sinConexion = false;
        try {
          lista = await traerNuevos();
        } catch (e) {
          lista = await cargarCache();
          if (!lista.length) throw e;
          sinConexion = String(e.message || e);
        }
        const out = lista.slice(desde);
        out.total = lista.length;
        if (sinConexion) out.sinConexion = sinConexion;
        else enOrden(() => copias.hacer()).catch(() => {});
        return out;
      }),
    /** Comprueba la contraseña en la base y abre la sesión de la persona. null = la base es de la 0.2. */
    ingresar: async (usuario, claveUsuario) => {
      persona = '';
      let r;
      try {
        r = (await llamar('arken_pay_ingresar', { p_usuario: usuario, p_clave: claveUsuario })).cuerpo;
        esquemaViejo = false;
      } catch (e) {
        if (!noExiste(e)) throw e;
        esquemaViejo = true;
        return null;
      }
      if (r && r.ok) persona = r.token;
      return { ok: !!(r && r.ok), id: r && r.id, espera: Number((r && r.espera) || 0) };
    },
    salir: async () => {
      const t = persona;
      persona = '';
      if (t) await llamar('arken_pay_salir', { p_token: t }).catch(() => {});
    },
    esquemaViejo: () => esquemaViejo,
    agregar: (ev, { codigo } = {}) =>
      enOrden(async () => {
        const e = validarForma(ev);
        const args = { p_seq: e.seq, p_id: e.id, p_tipo: e.tipo, p_fecha: e.fecha, p_usuario: e.usuario, p_datos: e.datos, p_hash_previo: e.hashPrevio, p_hash: e.hash };
        try {
          try {
            await llamar('arken_pay_agregar_evento', { ...args, p_token: persona, p_codigo: codigo || '' });
          } catch (err) {
            if (!noExiste(err)) throw err;
            esquemaViejo = true;
            await llamar('arken_pay_agregar_evento', args);
          }
        } catch (err) {
          if (/ARKEN_PAY_CONFLICTO/.test(err.message) || err.status === 409) return { conflicto: true };
          if (/ARKEN_PAY_(INGRESO|PERMISO|VERSION)/.test(err.message)) throw Object.assign(new Error(err.message.replace(/^.*?ARKEN_PAY_\w+:\s*/, '').replace(/^./, (x) => x.toUpperCase())), { codigo: /INGRESO/.test(err.message) ? 'ingreso' : 'permiso' });
          if (!err.sinRespuesta && !(err.status >= 500)) throw err;
          // Se envió pero no hubo respuesta: puede haber quedado guardado
          const quedo = await quedoGuardado(e);
          if (quedo === false) return { conflicto: true };
          if (quedo === null) throw Object.assign(new Error('Se perdió la conexión mientras se guardaba y no hay certeza de si quedó. NO lo repita todavía: cuando vuelva la conexión, ARKEN PAY le dirá si se guardó.'), { incierto: { id: e.id, tipo: e.tipo, seq: e.seq } });
        }
        const lista = await cargarCache();
        if (lista.length === e.seq - 1) {
          await guardarEnCache([e]);
          lista.push(e);
        }
        return { ok: true, seq: e.seq };
      }),
    importar: (nuevos) =>
      enOrden(async () => {
        try {
          await llamar('arken_pay_importar', { p_eventos: nuevos.map(validarForma) }, { espera: 120000 });
        } catch (e) {
          if (noExiste(e)) throw new Error('Antes de restaurar, ejecute en Supabase el esquema.sql de esta versión.');
          throw new Error(e.message.replace(/^ARKEN_PAY_\w+:\s*/, ''));
        }
        await fsp.rm(cache, { force: true });
        eventos = null;
        return { ok: true, eventos: nuevos.length };
      }),
    carpetaCopias: () => path.join(carpeta, 'copias-diarias'),
    copiar: () => enOrden(() => copias.hacer(true)),
    estadoCopias: copias.estado,
    documentos: {
      guardar: async (hash, base64, nombre) => {
        validarDoc(hash, base64);
        try {
          await pedir('/rest/v1/arken_pay_documentos', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ hash, nombre: String(nombre || '').slice(0, 200), contenido: base64 }), espera: 120000 });
        } catch (e) {
          if (e.status !== 409 && !/duplicate key/i.test(e.message)) throw e;
        }
        await locales.guardar(hash, base64, nombre);
        return { ok: true, hash };
      },
      leer: leerDocumento,
    },
  };
}

module.exports = { crearLocal, crearNube, leerJsonl, partirJsonl, validarForma, escribirCopia, leerCopia, hashesDe };
