// ARKEN PAY · app de escritorio (Windows, macOS y Linux).
//
// Muestra el programa (www/index.html) en una ventana propia, servido desde app://pay/, y le da:
//   · el almacén de la bitácora de eventos (local o en la nube, ver almacen.cjs);
//   · la conexión a la nube, con la contraseña cifrada por el sistema operativo (safeStorage);
//   · el guardián (nucleo/arken-pay-guardian.js): la sesión, los permisos y la verificación de cada
//     registro ocurren aquí, no en las pantallas;
//   · guardar archivos (reportes en Excel, CSV y PDF), copias de seguridad y restauración.
// Los datos quedan en la carpeta de la app del usuario:
//   Windows: %APPDATA%\ARKEN PAY      macOS: ~/Library/Application Support/ARKEN PAY

const { app, BrowserWindow, Menu, dialog, ipcMain, net, powerMonitor, protocol, safeStorage, session, shell } = require('electron');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const N = require('../www/arken-pay-nucleo.js');
const { crearGuardian } = require('../www/arken-pay-guardian.js');
const { crearLocal, crearNube, escribirCopia, leerCopia } = require('./almacen.cjs');

const ESQUEMA = 'app';
const ORIGEN = 'app://pay';
const WWW = path.join(__dirname, '..', 'www');
const NOMBRE = 'ARKEN PAY';
app.commandLine.appendSwitch('lang', 'es-CO'); // fechas y calendarios en español de Colombia

protocol.registerSchemesAsPrivileged([{ scheme: ESQUEMA, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (!ventana) return;
    if (ventana.isMinimized()) ventana.restore();
    ventana.focus();
  });
  app.whenReady().then(iniciar);
}

let ventana = null;
let almacen = null;
let guardian = null;
let preferencias = {};
let copiaPorRestaurar = null; // { archivo, eventos } ya revisada, a la espera de la confirmación
const dirDatos = () => process.env.ARKEN_PAY_DATOS || path.join(app.getPath('userData'), 'datos');
const archivoConexion = () => path.join(dirDatos(), 'conexion.json');
const leerJson = async (nombre, vacio) => {
  try {
    return JSON.parse(await fsp.readFile(path.join(dirDatos(), nombre), 'utf8'));
  } catch {
    return vacio;
  }
};
const guardarJson = async (nombre, x) => {
  await fsp.mkdir(dirDatos(), { recursive: true });
  const destino = path.join(dirDatos(), nombre);
  await fsp.writeFile(destino + '.tmp', JSON.stringify(x));
  await fsp.rename(destino + '.tmp', destino);
};

/* Hasta dónde iba la bitácora la última vez, por base de datos y cifrado por el sistema: si alguien
 * recorta o reemplaza el archivo de datos, el guardián lo nota al abrir. */
function crearAncla(clave) {
  const cifra = () => safeStorage.isEncryptionAvailable();
  return {
    leer: async () => {
      const v = (await leerJson('ancla.json', {}))[clave];
      if (!v) return null;
      return JSON.parse(v.c ? safeStorage.decryptString(Buffer.from(v.c, 'base64')) : v.t);
    },
    guardar: async (x) => {
      const todo = await leerJson('ancla.json', {});
      if (!x) delete todo[clave];
      else todo[clave] = cifra() ? { c: safeStorage.encryptString(JSON.stringify(x)).toString('base64') } : { t: JSON.stringify(x) };
      await guardarJson('ancla.json', todo);
    },
  };
}

/* ─────────── Conexión (configuración del almacén) ─────────── */
async function leerConexion() {
  try {
    const c = JSON.parse(await fsp.readFile(archivoConexion(), 'utf8'));
    if (c.modo === 'nube' && c.claveCifrada) {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('El sistema no permite descifrar la contraseña guardada.');
      c.clave = safeStorage.decryptString(Buffer.from(c.claveCifrada, 'base64'));
    }
    return c;
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function guardarConexion(c) {
  await fsp.mkdir(dirDatos(), { recursive: true });
  const guardar = { modo: c.modo, guardada: new Date().toISOString() };
  if (c.modo === 'nube') {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Este equipo no tiene cifrado del sistema disponible: no se puede guardar la contraseña de forma segura.');
    Object.assign(guardar, { url: c.url, claveAnonima: c.claveAnonima, correo: c.correo, claveCifrada: safeStorage.encryptString(c.clave).toString('base64') });
  }
  await fsp.writeFile(archivoConexion(), JSON.stringify(guardar, null, 2), { mode: 0o600 });
}

function abrirAlmacen(c) {
  const carpeta = dirDatos();
  const segunda = () => preferencias.segundaCarpeta || '';
  const nube = c && c.modo !== 'local';
  almacen = nube ? crearNube({ url: c.url, claveAnonima: c.claveAnonima, correo: c.correo, clave: c.clave, carpeta: path.join(carpeta, 'nube'), segunda }) : crearLocal({ carpeta, segunda });
  guardian = crearGuardian({ N, almacen, ancla: crearAncla(nube ? c.url : 'local') });
}

async function iniciar() {
  preferencias = await leerJson('preferencias.json', {});
  protocol.handle(ESQUEMA, (req) => {
    const url = new URL(req.url);
    if (url.host !== 'pay') return new Response('No encontrado', { status: 404 });
    let ruta = decodeURIComponent(url.pathname);
    if (ruta === '/' || ruta === '') ruta = '/index.html';
    const archivo = path.join(WWW, ruta);
    const rel = path.relative(WWW, archivo);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return new Response('Prohibido', { status: 403 });
    return net.fetch(pathToFileURL(archivo).toString());
  });
  configurarSesion(session.defaultSession);
  registrarIPC();
  Menu.setApplicationMenu(crearMenu());
  crearVentana();
  app.on('activate', () => !ventana && crearVentana());
  // Windows se bloqueó o el equipo se suspendió: ARKEN PAY también pide la contraseña al volver
  for (const s of ['lock-screen', 'suspend'])
    powerMonitor.on(s, () => {
      if (guardian) guardian.bloquear();
      if (ventana) ventana.webContents.send('pay:bloqueada');
    });
}
app.on('window-all-closed', () => app.quit());

// Al salir se deja hecha la copia del día, sin demorar la salida más de unos segundos. Se termina con
// app.exit: un app.quit() pedido mientras Electron todavía atiende este aviso se pierde y el programa
// quedaría abierto sin ventana.
let copiado = false;
app.on('will-quit', (e) => {
  if (copiado || !almacen) return;
  e.preventDefault();
  copiado = true;
  Promise.race([almacen.copiar().catch(() => {}), new Promise((r) => setTimeout(r, 6000))]).then(() => setImmediate(() => app.exit(0)));
});

function crearVentana() {
  ventana = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 620,
    show: false,
    title: NOMBRE,
    backgroundColor: '#16181A',
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'recursos', 'icono.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      devTools: !app.isPackaged,
      additionalArguments: ['--arken-pay-version=' + app.getVersion()],
    },
  });
  ventana.once('ready-to-show', () => ventana.show());
  const wc = ventana.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (!url.startsWith(ORIGEN + '/')) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  // Volver a cargar cierra la sesión: la pantalla que empieza no hereda la de antes
  wc.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument && guardian) guardian.salir().catch(() => {});
  });
  ventana.on('closed', () => (ventana = null));
  ventana.loadURL(ORIGEN + '/index.html');
}

function configurarSesion(ses) {
  ses.setPermissionRequestHandler((_wc, permiso, responder) => responder(['clipboard-sanitized-write'].includes(permiso)));
  ses.on('will-download', (_e, item) => item.setSaveDialogOptions({ title: 'Guardar archivo', defaultPath: path.join(app.getPath('downloads'), item.getFilename()) }));
}

function registrarIPC() {
  const deLaApp = (e) => !!(e.senderFrame && String(e.senderFrame.url).startsWith(ORIGEN + '/'));
  const manejar = (canal, fn) =>
    ipcMain.handle(canal, async (e, ...args) => {
      if (!deLaApp(e)) return { ok: false, error: 'Solo el programa de la app puede usar esta función.' };
      try {
        return { ok: true, valor: await fn(e, ...args) };
      } catch (err) {
        return { ok: false, error: String((err && err.message) || err).slice(0, 1000), codigo: (err && err.codigo) || '', incierto: !!(err && err.incierto) };
      }
    });

  const asegurar = async () => {
    if (!guardian) abrirAlmacen(await leerConexion());
    return guardian;
  };
  const conGuardian = (canal, fn) => manejar(canal, async (_e, ...a) => fn(await asegurar(), ...a));

  manejar('pay:conexion:info', async () => {
    const c = await leerConexion();
    await asegurar();
    let info = { modo: almacen.modo, ubicacion: '' };
    try {
      info = await almacen.info();
    } catch {
      // el archivo está dañado: se informa al leer los datos, con la opción de restaurar
    }
    return { configurada: !!c, ...info, cifradoDisponible: safeStorage.isEncryptionAvailable() };
  });
  manejar('pay:conexion:probar', async (_e, c) => crearNube({ ...c, carpeta: path.join(dirDatos(), 'prueba') }).probar());
  manejar('pay:conexion:guardar', async (_e, c) => {
    if (c.modo !== 'local' && c.modo !== 'nube') throw new Error('Modo inválido.');
    if (c.modo === 'nube') await crearNube({ ...c, carpeta: path.join(dirDatos(), 'prueba') }).probar();
    await guardarConexion(c);
    abrirAlmacen(await leerConexion());
    return almacen.info();
  });

  conGuardian('pay:estado', (g) => g.estadoPublico());
  conGuardian('pay:instalar', (g, x) => g.instalar(x));
  conGuardian('pay:ingresar', (g, x) => g.ingresar(x));
  conGuardian('pay:desbloquear', (g, x) => g.desbloquear(x));
  conGuardian('pay:bloquear', (g) => g.bloquear());
  conGuardian('pay:salir', (g) => g.salir());
  conGuardian('pay:recuperar', (g, x) => g.recuperar(x));
  conGuardian('pay:nuevoCodigo', (g) => g.nuevoCodigo());
  conGuardian('pay:leer', (g, desde, epoca) => g.leer(desde, epoca));
  conGuardian('pay:emitir', (g, x) => g.emitir(x));
  conGuardian('pay:verificar', (g) => g.verificar());
  conGuardian('pay:aceptarCambio', (g) => g.aceptarCambioExterno());
  conGuardian('pay:documentos:guardar', (g, hash, base64, nombre) => g.documentos.guardar(hash, base64, nombre));
  conGuardian('pay:documentos:leer', (g, hash) => g.documentos.leer(hash));

  const elegirDestino = async (nombre, filtro) => {
    const r = await dialog.showSaveDialog(ventana, { title: 'Guardar', defaultPath: path.join(app.getPath('documents'), String(nombre).replace(/[\\/:*?"<>|]/g, '_')), ...(filtro ? { filters: [filtro] } : {}) });
    return r.canceled || !r.filePath ? null : r.filePath;
  };
  const escribir = async (destino, contenido) => {
    try {
      await fsp.writeFile(destino, contenido);
    } catch (e) {
      throw ['EBUSY', 'EPERM', 'EACCES'].includes(e.code) ? new Error(`No se pudo guardar en ${destino}: el archivo está abierto en otro programa o la carpeta no permite escribir. Ciérrelo o elija otro nombre.`) : e;
    }
    return destino;
  };
  manejar('pay:archivo:guardar', async (_e, nombre, contenido, base64) => {
    const destino = await elegirDestino(nombre);
    return destino && escribir(destino, base64 ? Buffer.from(String(contenido), 'base64') : String(contenido));
  });
  // Lo que la pantalla dejó listo para imprimir, en un PDF tamaño carta
  manejar('pay:pdf', async (e, nombre, horizontal) => {
    const destino = await elegirDestino(nombre, { name: 'PDF', extensions: ['pdf'] });
    if (!destino) return null;
    return escribir(destino, await e.sender.printToPDF({ pageSize: 'Letter', landscape: !!horizontal, printBackground: true, margins: { top: 0.5, bottom: 0.6, left: 0.5, right: 0.5 }, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: '<div style="width:100%;font:8px sans-serif;color:#666;text-align:right;padding-right:0.5in">Página <span class="pageNumber"></span> de <span class="totalPages"></span></div>' }));
  });

  manejar('pay:local:archivar', async () => {
    const g = await asegurar();
    if (almacen.modo !== 'local') throw new Error('Solo una instalación «Solo este equipo» puede empezar de cero. En la nube, use el código de recuperación.');
    const r = await almacen.archivar();
    await g.reiniciar();
    return r;
  });

  /* ─────────── Copias de seguridad ─────────── */
  manejar('pay:copias:estado', async () => {
    const g = await asegurar();
    g.conSesion();
    return { ...almacen.estadoCopias(), carpeta: almacen.carpetaCopias(), segundaCarpeta: preferencias.segundaCarpeta || '' };
  });
  manejar('pay:copias:ahora', async () => {
    (await asegurar()).conSesion();
    return almacen.copiar();
  });
  manejar('pay:copias:abrir', async () => {
    await asegurar();
    const dir = almacen.carpetaCopias();
    await fsp.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
    return true;
  });
  manejar('pay:copias:segunda', async (_e, quitar) => {
    (await asegurar()).administrador();
    if (quitar) preferencias.segundaCarpeta = '';
    else {
      const r = await dialog.showOpenDialog(ventana, { title: 'Segunda carpeta para las copias (memoria USB, OneDrive, disco de red)', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return null;
      preferencias.segundaCarpeta = r.filePaths[0];
    }
    await guardarJson('preferencias.json', preferencias);
    return almacen.copiar();
  });
  manejar('pay:copia:completa', async () => {
    const g = await asegurar();
    g.administrador();
    const destino = await elegirDestino(`ARKEN_PAY_copia_${N.hoyColombia()}.arkenpay`, { name: 'Copia de ARKEN PAY', extensions: ['arkenpay'] });
    if (!destino) return null;
    return { archivo: destino, ...(await escribirCopia(destino, await g.todos(), almacen.documentos, app.getVersion())) };
  });
  // Restaurar en dos pasos: primero se elige y se revisa la copia; después se confirma y se aplica
  manejar('pay:copia:elegir', async () => {
    await asegurar();
    const r = await dialog.showOpenDialog(ventana, { title: 'Copia de ARKEN PAY', properties: ['openFile'], filters: [{ name: 'Copia de ARKEN PAY', extensions: ['arkenpay', 'jsonl'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const { eventos, cabecera } = await leerCopia(r.filePaths[0]);
    if (!eventos.length) throw new Error('La copia no tiene registros.');
    const v = await N.verificarCadena(eventos);
    if (!v.ok) throw new Error(`La copia no pasó la verificación: ${v.motivo}`);
    const e = N.reconstruirTolerante(eventos);
    copiaPorRestaurar = { archivo: r.filePaths[0], eventos };
    return { archivo: path.basename(r.filePaths[0]), registros: eventos.length, hasta: eventos[eventos.length - 1].fecha, facturas: Object.keys(e.facturas).length, documentos: cabecera.documentos, empresas: Object.values(e.empresas).map((x) => x.razonSocial) };
  });
  manejar('pay:copia:restaurar', async () => {
    const g = await asegurar();
    if (!copiaPorRestaurar) throw new Error('Primero elija la copia.');
    const { archivo, eventos } = copiaPorRestaurar;
    const r = await g.restaurar(eventos);
    copiaPorRestaurar = null;
    let documentos = 0;
    let sinDocumentos = '';
    try {
      await leerCopia(archivo, async (hash, base64) => {
        await almacen.documentos.guardar(hash, base64, '');
        documentos++;
      });
    } catch (e) {
      sinDocumentos = String(e.message || e);
    }
    return { ...r, documentos, sinDocumentos };
  });
}

function crearMenu() {
  return Menu.buildFromTemplate([
    {
      label: 'Archivo',
      submenu: [{ role: 'reload', label: 'Volver a cargar' }, { type: 'separator' }, { role: 'quit', label: 'Salir de ARKEN PAY' }],
    },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Ver',
      submenu: [{ role: 'resetZoom', label: 'Tamaño normal' }, { role: 'zoomIn', label: 'Acercar' }, { role: 'zoomOut', label: 'Alejar' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Pantalla completa' }],
    },
    {
      label: 'Ayuda',
      submenu: [
        { label: 'Abrir la carpeta de copias', click: () => almacen && shell.openPath(almacen.carpetaCopias()) },
        { label: `Acerca de ${NOMBRE}`, click: () => dialog.showMessageBox(ventana, { title: NOMBRE, message: `${NOMBRE} ${app.getVersion()}`, detail: 'Control de facturación, cartera y recaudo. Familia ARKEN.' }) },
      ],
    },
  ]);
}
