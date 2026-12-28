// ARKEN PAY · prueba de la app de escritorio (Electron) con el almacén local.
// Abre la app con una carpeta de datos vacía, elige «Solo este equipo», crea el administrador,
// registra la empresa, cierra, vuelve a abrir y comprueba que los datos siguen ahí y que la
// bitácora en disco está encadenada.
// Uso: npm run prueba:escritorio  (en Linux sin pantalla: xvfb-run -a npm run prueba:escritorio)

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { _electron as electron } from 'playwright-core';
import { createRequire } from 'node:module';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const N = createRequire(import.meta.url)('../nucleo/arken-pay-nucleo.js');
const datos = mkdtempSync(join(tmpdir(), 'arken-pay-'));
let app = null;
const binario = createRequire(import.meta.url)('electron');

async function abrir() {
  const app = await electron.launch({
    executablePath: binario,
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), RAIZ],
    env: { ...process.env, ARKEN_PAY_DATOS: datos, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
    timeout: 60000,
  });
  const ventana = await app.firstWindow();
  const errores = [];
  ventana.on('pageerror', (e) => errores.push(e.message));
  return { app, ventana, errores };
}

try {
  console.log('· Primera apertura: conexión local y administrador');
  let ventana, errores;
  ({ app, ventana, errores } = await abrir());
  await ventana.waitForSelector('#cxGuardar');
  assert.equal(await ventana.evaluate(() => window.arkenPay.escritorio), true);
  assert.equal(await ventana.evaluate(() => typeof require), 'undefined', 'el programa no tiene acceso a Node');
  await ventana.check('input[name=modo][value=local]');
  await ventana.click('#cxGuardar');
  await ventana.waitForSelector('#instalar');
  await ventana.fill('[name=nombre]', 'Adolfo');
  await ventana.fill('[name=usuario]', 'adolfo');
  await ventana.fill('[name=clave]', 'ArkenPay2026');
  await ventana.fill('[name=clave2]', 'ArkenPay2026');
  await ventana.click('#instalar');
  await ventana.waitForSelector('#codigoRec');
  await ventana.check('#codigoGuardado');
  await ventana.click('.modal [data-ok]');
  await ventana.waitForSelector('#fIngreso');
  await ventana.fill('#fIngreso [name=usuario]', 'adolfo');
  await ventana.fill('#fIngreso [name=clave]', 'ArkenPay2026');
  await ventana.click('#fIngreso button[type=submit]');
  await ventana.waitForSelector('#rail');
  await ventana.click('#rail [data-vista=configuracion]');
  await ventana.click('#nuevaEmpresa');
  await ventana.fill('.modal [name=nit]', '900123456');
  await ventana.fill('.modal [name=razonSocial]', 'ARKEN PROYECTOS S.A.S.');
  await ventana.click('.modal [data-ok]');
  await ventana.waitForFunction(() => !document.querySelector('.velo'));

  console.log('· ARKO registra la resolución conversando');
  await ventana.keyboard.press('Control+Shift+K');
  await ventana.waitForSelector('.arko-panel.abierto');
  for (const [dicho, espera] of [['registra la resolución 18764000001234 prefijo FE del 1 al 1000', 'Desde qué fecha'], ['hoy', 'Hasta qué fecha'], ['en dos años', 'Confirmar y registrar'], ['sí', 'Listo. Resolución']]) {
    await ventana.fill('.arko-pie textarea', dicho);
    await ventana.press('.arko-pie textarea', 'Enter');
    await ventana.waitForFunction((t) => document.querySelector('.arko-chat').textContent.includes(t), espera);
  }
  assert.deepEqual(errores, []);
  await app.close();

  const lineas = readFileSync(join(datos, 'eventos.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lineas.length, 4, 'sistema.iniciado (con el código de recuperación), usuario.creado, empresa.registrada y resolucion.registrada en disco');
  assert.equal(lineas[3].datos.via, 'arko');
  assert.equal((await N.verificarCadena(lineas)).ok, true, 'cadena de hashes en disco');

  console.log('· Segunda apertura: los datos siguen ahí');
  ({ app, ventana, errores } = await abrir());
  await ventana.waitForSelector('#fIngreso');
  await ventana.fill('#fIngreso [name=usuario]', 'adolfo');
  await ventana.fill('#fIngreso [name=clave]', 'ArkenPay2026');
  await ventana.click('#fIngreso button[type=submit]');
  await ventana.waitForSelector('#topEmpresa');
  assert.match(await ventana.textContent('#topEmpresa'), /ARKEN PROYECTOS/);
  assert.match(await ventana.textContent('#topCx'), /Solo este equipo/);

  console.log('· Copias de seguridad: automática, segunda carpeta, copia completa, PDF y Excel');
  const aparte = join(datos, 'aparte');
  mkdirSync(aparte);
  // Las ventanas de «Guardar» y «Abrir» son de Windows: se responde por ellas
  const responder = (guardar, abrir) =>
    app.evaluate(({ dialog }, [g, a]) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: g });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [a] });
    }, [guardar, abrir]);
  const listo = async (re) => {
    await ventana.waitForFunction((t) => new RegExp(t).test(document.querySelector('.toast')?.textContent || ''), re.source, { timeout: 20000 });
    await ventana.evaluate(() => document.querySelector('.toast').remove());
  };
  const completa = join(aparte, 'todo.arkenpay');
  await responder(completa, aparte);
  await ventana.click('#rail [data-vista=configuracion]');
  await ventana.click('#cjCopias [data-c=segunda]');
  await listo(/Segunda carpeta lista/);
  assert.ok(readdirSync(join(aparte, 'ARKEN PAY copias')).length > 0, 'la segunda carpeta tiene copia');
  await ventana.click('#cjCopias [data-c=completa]');
  await listo(/Copia completa guardada/);
  assert.ok(existsSync(completa));
  await ventana.click('#rail [data-vista=reportes]');
  await responder(join(aparte, 'informe.pdf'), aparte);
  await ventana.locator('#stage [data-formato=pdf]').first().click();
  await listo(/PDF guardado/);
  assert.equal(readFileSync(join(aparte, 'informe.pdf')).subarray(0, 5).toString(), '%PDF-');
  if (process.env.CAPTURA) copyFileSync(join(aparte, 'informe.pdf'), process.env.CAPTURA.replace(/\.png$/, '.pdf'));

  console.log('· Restaurar: rechaza una copia alterada y recupera la buena');
  await ventana.click('#rail [data-vista=clientes]');
  await ventana.click('#rail [data-vista=configuracion]');
  await ventana.click('#nuevaEmpresa');
  await ventana.fill('.modal [name=nit]', '901555777');
  await ventana.fill('.modal [name=razonSocial]', 'EMPRESA DE MAS S.A.S.');
  await ventana.click('.modal [data-ok]');
  await ventana.waitForFunction(() => !document.querySelector('.velo'));
  const mala = join(aparte, 'mala.jsonl');
  writeFileSync(mala, readFileSync(join(datos, 'eventos.jsonl'), 'utf8').replace('ARKEN PROYECTOS', 'OTRA'));
  await responder(completa, mala);
  await ventana.click('#cjCopias [data-c=restaurar]');
  await listo(/no pasó la verificación/);
  await responder(completa, completa);
  await ventana.click('#cjCopias [data-c=restaurar]');
  await ventana.click('.modal [data-si]');
  await listo(/Copia restaurada/);
  assert.equal(readFileSync(join(datos, 'eventos.jsonl'), 'utf8').trim().split('\n').length, 4, 'vuelve a los 4 registros de la copia');
  await ventana.waitForSelector('#fIngreso');
  await ventana.fill('#fIngreso [name=usuario]', 'adolfo');
  await ventana.fill('#fIngreso [name=clave]', 'ArkenPay2026');
  await ventana.click('#fIngreso button[type=submit]');
  await ventana.waitForSelector('#topEmpresa');

  console.log('· Nadie recuerda la contraseña: empezar de cero sin borrar los datos');
  await ventana.click('#btnSalir');
  await ventana.waitForSelector('#olvido');
  await ventana.click('#olvido');
  await ventana.fill('#confirmaCero', 'empezar de cero');
  await ventana.click('#empezarCero');
  await ventana.waitForSelector('#instalar');
  assert.deepEqual(errores, []);
  await app.close();
  const archivados = readdirSync(datos).filter((n) => /^eventos-archivado-.*\.jsonl$/.test(n)).sort().slice(-1);
  assert.equal(archivados.length, 1, 'la bitácora anterior queda archivada');
  assert.equal(readFileSync(join(datos, archivados[0]), 'utf8').trim().split('\n').length, 4, 'con sus 4 eventos');
  assert.equal(existsSync(join(datos, 'eventos.jsonl')), false);
  console.log('\n✔ App de escritorio probada.');
} catch (e) {
  if (process.env.CAPTURA) await (await app?.firstWindow().catch(() => null))?.screenshot({ path: process.env.CAPTURA }).catch(() => {});
  console.error('\n✖ ' + (e.stack || e.message));
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  rmSync(datos, { recursive: true, force: true });
}
