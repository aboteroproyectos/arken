// ARKEN PAY · lo común de las pruebas de interfaz: sirve www/, abre Chromium y da los atajos para
// llenar formularios, aceptar ventanas, navegar y hablarle a ARKO. Anota todo error de la página.
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const AQUI = dirname(fileURLToPath(import.meta.url));
const WWW = join(dirname(fileURLToPath(import.meta.url)), '..', 'www');
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp' };
const servidor = createServer((req, res) => {
  const ruta = join(WWW, new URL(req.url, 'http://x').pathname.replace(/^\/$/, '/index.html'));
  if (!ruta.startsWith(WWW) || !existsSync(ruta)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TIPOS[extname(ruta)] || 'application/octet-stream' }).end(readFileSync(ruta));
});
await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
export const URL_APP = `http://127.0.0.1:${servidor.address().port}/`;

const candidatos = [process.env.CHROME_PATH, '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
const ejecutable = candidatos.find((c) => existsSync(c));
const navegador = await chromium.launch(ejecutable ? { executablePath: ejecutable } : { channel: 'chrome' });
export const pagina = await navegador.newPage({ viewport: { width: 1440, height: 900 } });
export const errores = [];
pagina.on('pageerror', (e) => errores.push(e.message));
pagina.on('console', (m) => m.type() === 'error' && errores.push(m.text()));

// La app en el navegador no necesita ningún servidor: ARKO tampoco puede salir a internet
export const externas = [];
pagina.on('request', (r) => !/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(r.url()) && externas.push(r.url()));

export const paso = (t) => console.log('· ' + t);
export const llenar = async (sel, valores) => {
  for (const [k, v] of Object.entries(valores)) {
    const el = pagina.locator(`${sel} [name="${k}"]`);
    const tipo = await el.evaluate((x) => x.tagName + ':' + (x.type || ''));
    if (tipo.startsWith('SELECT')) await el.selectOption(v);
    else if (tipo.endsWith(':checkbox')) await el.setChecked(v);
    else await el.fill(String(v));
  }
};
export const modal = '.velo:last-of-type .modal';
export const aceptar = async () => {
  await pagina.click(`${modal} [data-ok]`);
  await pagina.waitForFunction(() => !document.querySelector('.velo') || document.querySelector('.toast.bad'), null, { timeout: 15000 });
  const malo = await pagina.locator('.toast.bad').count();
  if (malo) throw new Error('La app rechazó la acción: ' + (await pagina.locator('.toast.bad').textContent()));
};
export const limpiarAviso = () => pagina.evaluate(() => document.querySelector('.toast')?.remove());
export const ir = async (vista) => {
  await pagina.click(`#rail [data-vista="${vista}"]`);
  await pagina.waitForSelector(`#rail [data-vista="${vista}"].active`);
};
/** Le escribe a ARKO (o pulsa una opción) y devuelve lo que respondió. */
export const arko = async (texto, opcion) => {
  const antes = await pagina.locator('.arko-chat > *').count();
  if (opcion) await pagina.locator('.arko-ops:not(.usadas) .arko-op', { hasText: opcion }).last().click();
  else {
    await pagina.fill('.arko-pie textarea', texto);
    await pagina.press('.arko-pie textarea', 'Enter');
  }
  await pagina.waitForFunction((n) => document.querySelectorAll('.arko-chat > *:not(.arko-espera)').length > n + 1, antes);
  return (await pagina.locator('.arko-chat > *').allTextContents()).slice(antes + 1).join('\n');
};
export const ingresar = async (usuario, clave) => {
  await pagina.waitForSelector('#fIngreso');
  await llenar('#fIngreso', { usuario, clave });
  await pagina.click('#fIngreso button[type=submit]');
};

export const cerrarTodo = async () => {
  await navegador.close();
  servidor.close();
};
/** Corre la prueba y, si falla, muestra también los errores de la página. */
export async function correr(prueba, exito) {
  try {
    await prueba();
    if (externas.length) throw new Error('Hubo conexiones a internet: ' + externas.join(', '));
    if (errores.length) throw new Error('Errores en la página');
    console.log('\n✔ ' + exito);
  } catch (e) {
    console.error('\n✖ ' + (e.stack || e.message));
    if (errores.length) console.error('Errores de la página:\n' + errores.join('\n'));
    if (process.env.CAPTURA) await pagina.screenshot({ path: process.env.CAPTURA.replace(/\.png$/, '-fallo.png') }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await cerrarTodo();
  }
}
