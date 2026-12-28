// ARKEN PAY · prueba del almacén en la nube contra un servidor simulado con las mismas reglas de
// Supabase: inicio de sesión, lectura paginada, la función arken_pay_agregar_evento (número
// siguiente y hash previo, si no ARKEN_PAY_CONFLICTO) y documentos verificados por hash.
// El simulador reordena las llaves de «datos» como hace jsonb, para comprobar que el hash no depende
// del orden. Dos «equipos» escriben a la vez y ninguno pierde ni duplica eventos.
// Uso: node --test pruebas/nube.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { abrirServidor, baseEnMemoria } from './servidor-nube.mjs';

const require = createRequire(import.meta.url);
const N = require('../nucleo/arken-pay-nucleo.js');
const { crearNube } = require('../electron/almacen.cjs');

const dir = mkdtempSync(join(tmpdir(), 'arken-pay-nube-'));
const base = baseEnMemoria();
const { filas } = base;
const servidor = await abrirServidor(dir, base);
const URL_NUBE = servidor.url;
const equipo = (n, clave = 'clave-nube') => crearNube({ url: URL_NUBE, claveAnonima: 'anon', correo: 'pay@arken.co', clave, carpeta: join(dir, 'equipo' + n), espera: 3000 });

/** Lo que hace la interfaz: sincroniza, sella, valida y agrega; ante conflicto, reintenta. */
async function emitir(almacen, estado, tipo, datos, usuario) {
  for (let i = 0; i < 10; i++) {
    for (const ev of await almacen.leer(estado.seq)) N.aplicar(estado, ev);
    const ev = await N.sellarEvento(estado, { tipo, datos, usuario });
    N.probar(estado, ev);
    const r = await almacen.agregar(ev);
    if (r.conflicto) continue;
    N.aplicar(estado, ev);
    return ev;
  }
  throw new Error('demasiados conflictos');
}

test('credenciales inválidas se informan claro', async () => {
  await assert.rejects(equipo(9, 'mala').probar(), /correo o la contraseña/);
});

test('dos equipos escriben a la vez sin perder ni duplicar eventos', async () => {
  const a = equipo(1);
  const b = equipo(2);
  assert.deepEqual(await a.probar(), { ok: true, eventos: 0, esquema: 2 });
  const ea = N.crearEstado();
  const eb = N.crearEstado();
  const admin = 'u_admin';
  await emitir(a, ea, 'sistema.iniciado', { nombre: 'ARKEN PAY' }, '');
  await emitir(a, ea, 'usuario.creado', { id: admin, usuario: 'adolfo', nombre: 'Adolfo', roles: ['administrador'], claveHash: await N.derivarClave('ArkenPay2026') }, '');
  // Cada equipo registra 5 clientes al mismo tiempo
  const nits = ['860034313', '900123456', '830077655', '800197268', '890903938', '860002964', '811036609', '900156264', '830025638', '860069804'];
  await Promise.all([
    (async () => {
      for (const n of nits.slice(0, 5)) await emitir(a, ea, 'cliente.registrado', { id: 'c' + n, tipoDocumento: 'NIT', documento: n, dv: N.digitoVerificacion(n), razonSocial: 'Cliente ' + n, plazoDias: 30 }, admin);
    })(),
    (async () => {
      for (const n of nits.slice(5)) await emitir(b, eb, 'cliente.registrado', { id: 'c' + n, tipoDocumento: 'NIT', documento: n, dv: N.digitoVerificacion(n), razonSocial: 'Cliente ' + n, plazoDias: 30 }, admin);
    })(),
  ]);
  assert.equal(filas.length, 12);
  const todos = await equipo(3).leer(0);
  assert.equal(todos.length, 12);
  const v = await N.verificarCadena(todos);
  assert.equal(v.ok, true, v.motivo);
  assert.equal(Object.keys(N.reconstruir(todos).clientes).length, 10);
  // El equipo A, al releer, ve lo de B
  for (const ev of await a.leer(ea.seq)) N.aplicar(ea, ev);
  assert.equal(ea.seq, 12);
});

test('documentos: se guardan por hash y se rechaza uno alterado', async () => {
  const a = equipo(1);
  const contenido = Buffer.from('<Invoice>FE1</Invoice>').toString('base64');
  const hash = createHash('sha256').update('<Invoice>FE1</Invoice>').digest('hex');
  await a.documentos.guardar(hash, contenido, 'FE1.xml');
  await a.documentos.guardar(hash, contenido, 'FE1.xml'); // repetido: no falla
  assert.equal(await equipo(4).documentos.leer(hash), contenido);
  await assert.rejects(a.documentos.guardar('0'.repeat(64), contenido, 'x'));
});

test('se pierde la respuesta al guardar: se comprueba y no se repite', async () => {
  const a = equipo(1);
  const e = N.crearEstado();
  for (const ev of await a.leer(0)) N.aplicar(e, ev);
  const antes = filas.length;
  servidor.control.perderRespuesta = 'arken_pay_agregar_evento';
  const n = '900373115';
  await emitir(a, e, 'cliente.registrado', { id: 'c' + n, tipoDocumento: 'NIT', documento: n, dv: N.digitoVerificacion(n), razonSocial: 'Cliente ' + n, plazoDias: 30 }, 'u_admin');
  assert.equal(filas.length, antes + 1);
});

test('sin internet: se consulta lo guardado en el equipo y no se puede registrar', async () => {
  servidor.control.caido = true;
  try {
    const a = equipo(1);
    const l = await a.leer(0);
    assert.equal(l.length, filas.length);
    assert.match(l.sinConexion, /Sin conexión/);
    const e = N.reconstruir(l);
    const ev = await N.sellarEvento(e, { tipo: 'prueba', datos: {}, usuario: 'u_admin' });
    await assert.rejects(a.agregar(ev), (x) => !!x.incierto && /NO lo repita/.test(x.message));
  } finally {
    servidor.control.caido = false;
  }
});

test('la copia del equipo no coincide con la base: se descarta y se baja de nuevo', async () => {
  const carpeta = join(dir, 'equipo1');
  const cache = readdirSync(carpeta).find((x) => x.startsWith('cache-nube-'));
  const lineas = readFileSync(join(carpeta, cache), 'utf8').trim().split('\n');
  const ult = JSON.parse(lineas.pop());
  writeFileSync(join(carpeta, cache), [...lineas, JSON.stringify({ ...ult, hash: 'f'.repeat(64) })].join('\n') + '\n');
  const l = await equipo(1).leer(0);
  assert.equal((await N.verificarCadena(l)).ok, true);
  assert.equal(l.length, filas.length);
});

test('base con el esquema de la 0.2: se reconoce y se sigue registrando', async () => {
  base.version = 1;
  try {
    const a = equipo(1);
    assert.equal((await a.probar()).esquema, 1);
    assert.equal(await a.ingresar('adolfo', 'x'), null);
    const e = N.crearEstado();
    const n = '900156265';
    await emitir(a, e, 'cliente.registrado', { id: 'c' + n, tipoDocumento: 'NIT', documento: n, dv: N.digitoVerificacion(n), razonSocial: 'Cliente ' + n, plazoDias: 30 }, 'u_admin');
    assert.equal(a.esquemaViejo(), true);
  } finally {
    base.version = 2;
  }
});

test.after(() => {
  servidor.cerrar();
  rmSync(dir, { recursive: true, force: true });
});
