// ARKEN BANK · prueba del cifrado de los datos en el navegador.
//
// Ingresa, crea un cliente, comprueba que en IndexedDB no queda legible, recarga y vuelve a
// entrar, habilita a un segundo usuario, frena los intentos fallidos, descarga un respaldo
// cifrado, borra el cliente y lo recupera restaurando el respaldo con la contraseña.

import { servidor, navegador, RUTA_BANK, afirmar, igual, terminar } from './comun.mjs';

const srv = await servidor();
const nav = await navegador();
const ctx = await nav.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true });
const p = await ctx.newPage();
const errores = [];
p.on('pageerror', (e) => errores.push(e.message));
p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errores.push(m.text()); });

const NOMBRE = 'Pedro Cifrado Prueba';
const listo = () => p.waitForFunction(() => !document.querySelector('#gBtn').disabled);
async function ingresar(u, c) {
  await listo();
  await p.fill('#gUser', u); await p.fill('#gPass', c); await p.click('#gBtn');
}
async function cambiar(nueva) {
  await p.waitForSelector('#ccA'); await p.waitForTimeout(200);
  await p.fill('#ccA', nueva); await p.fill('#ccB', nueva);
  await p.click('.modal-foot .btn.primary');
  await p.waitForSelector('#stage .page-head');
}
const crudo = () => p.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('arken-bank');
  r.onsuccess = () => { const q = r.result.transaction('clientes').objectStore('clientes').getAll(); q.onsuccess = () => { res(q.result); r.result.close(); }; };
}));

try {
  await p.goto(srv.url(RUTA_BANK));
  console.log('Datos de una versión anterior, sin cifrar');
  await listo();
  await p.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('arken-bank');
    r.onsuccess = () => { const t = r.result.transaction('clientes', 'readwrite'); t.objectStore('clientes').put({ id:'cli_viejo', nombre:'Cliente Antiguo', tipo:'asalariado', perfil:{}, estado:'prospecto' }); t.oncomplete = () => { r.result.close(); res(); }; };
  }));
  console.log('Primer ingreso');
  await ingresar('admin', 'arken'); await cambiar('clave-segura-1');
  afirmar(await p.evaluate(() => !!S.usuarios[0].llave), 'el administrador queda con su llave de datos envuelta');
  const viejo = await crudo();
  afirmar(viejo.length === 1 && viejo[0]._cif && !JSON.stringify(viejo).includes('Antiguo'), 'el cliente que estaba sin cifrar se cifra al primer ingreso');
  afirmar(await p.evaluate(() => S.clientes.some((c) => c.nombre === 'Cliente Antiguo')), 'y se sigue viendo en el programa');
  await p.evaluate(() => Modelo.borrarCliente('cli_viejo'));

  console.log('Cliente cifrado');
  await p.click('#btnNuevoCliente');
  await p.waitForSelector('#pd_nombre'); await p.waitForTimeout(200);
  await p.fill('#pd_nombre', NOMBRE); await p.selectOption('#pd_tipo', 'asalariado');
  await p.click('.modal-foot .btn.primary');
  await p.waitForFunction((n) => S.clientes.some((c) => c.nombre === n), NOMBRE);
  const reg = await crudo();
  afirmar(reg.length === 1 && reg[0]._cif && !JSON.stringify(reg).includes('Pedro'), 'en IndexedDB el cliente está cifrado: no aparece su nombre');

  console.log('Recargar y volver a entrar');
  await p.reload();
  afirmar(await p.evaluate(() => S.clientes.length === 0), 'antes de ingresar no hay clientes en memoria');
  await ingresar('admin', 'clave-segura-1');
  await p.waitForSelector('#stage .page-head');
  afirmar(await p.evaluate((n) => S.clientes.some((c) => c.nombre === n), NOMBRE), 'al ingresar, el cliente se lee de nuevo');

  console.log('Segundo usuario');
  await p.evaluate(() => App.ir('admin'));
  await p.click('[data-accion="nuevo-usuario"]');
  await p.fill('#pd_usuario', 'ana'); await p.fill('#pd_nombre', 'Ana Analista');
  await p.check('#pd_rol_analista');
  await p.fill('#pd_clave', 'temporal-123');
  await p.click('.modal-foot .btn.primary');
  await p.waitForFunction(() => S.usuarios.some((u) => u.usuario === 'ana' && u.llave));
  afirmar(true, 'el usuario nuevo recibe la llave con su contraseña temporal');
  await p.click('#btnSalir');
  await ingresar('ana', 'temporal-123'); await cambiar('clave-de-ana-1');
  afirmar(await p.evaluate((n) => S.clientes.some((c) => c.nombre === n), NOMBRE), 'Ana ve los clientes con su propia contraseña');
  await p.click('#btnSalir');

  console.log('Intentos fallidos');
  for (let i = 0; i < 5; i++) { await ingresar('ana', 'equivocada'); await p.waitForSelector('#gateErr .alert'); }
  await ingresar('ana', 'clave-de-ana-1');
  await p.waitForFunction(() => /Demasiados intentos/.test(document.querySelector('#gateErr').textContent));
  afirmar(true, 'tras 5 intentos fallidos pide esperar, aun con la contraseña correcta');

  console.log('Respaldo cifrado y restauración');
  await p.reload();
  await ingresar('admin', 'clave-segura-1');
  await p.waitForSelector('#stage .page-head');
  await p.evaluate(() => { Sesion.pestanas.adm = 'respaldos'; App.ir('admin'); });
  const bajada = p.waitForEvent('download');
  await p.click('[data-accion="descargar-respaldo"]');
  const zip = await (await bajada).path();
  afirmar(!!zip, 'descarga el respaldo');
  await p.evaluate(() => { Modelo.abrir(S.clientes[0].id); App.ir('02'); });
  await p.click('[data-accion="borrar-cliente"]');
  await p.fill('#cfPalabra', 'ELIMINAR'); await p.click('.modal-foot .btn.danger');
  await p.waitForFunction(() => S.clientes.length === 0 && Sesion.modulo === '01');
  afirmar(true, 'el cliente se elimina');
  await p.evaluate(() => { Sesion.pestanas.adm = 'respaldos'; App.ir('admin'); });
  await p.waitForSelector('[data-accion="restaurar-respaldo"]');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('[data-accion="restaurar-respaldo"]')]);
  await fc.setFiles(zip);
  await p.waitForSelector('#pd_usuario');
  await p.fill('#pd_usuario', 'admin'); await p.fill('#pd_clave', 'clave-segura-1');
  await p.click('.modal-foot .btn.primary');
  await p.waitForSelector('#cfPalabra');
  await p.fill('#cfPalabra', 'REEMPLAZAR'); await p.click('.modal-foot .btn.danger');
  await p.waitForSelector('#gate', { state: 'visible' });
  await ingresar('admin', 'clave-segura-1');
  await p.waitForSelector('#stage .page-head');
  afirmar(await p.evaluate((n) => S.clientes.some((c) => c.nombre === n), NOMBRE), 'el respaldo cifrado devuelve el cliente');
  afirmar(await p.evaluate(() => S.auditoria.some((a) => a.accion === 'restaurar') && S.auditoria.some((a) => a.accion === 'borrar')), 'la auditoría conserva lo de antes y anota la restauración');
  igual(errores.length, 0, 'sin errores en la consola' + (errores.length ? ': ' + errores.join(' | ') : ''));
} finally {
  await nav.close(); await srv.cerrar();
}
terminar('Prueba del cifrado de ARKEN BANK');
