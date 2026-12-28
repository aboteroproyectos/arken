// ARKEN PAY · pruebas del almacén local (la carpeta de datos de la app de escritorio).
// Uso: node --test pruebas/almacen.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const fsp = require('node:fs/promises');
const N = require('../nucleo/arken-pay-nucleo.js');
const { crearLocal, escribirCopia, leerCopia } = require('../electron/almacen.cjs');

async function eventos(n) {
  const e = N.crearEstado();
  const out = [];
  for (let i = 0; i < n; i++) {
    const ev = i === 0 ? await N.sellarEvento(e, { tipo: 'sistema.iniciado', datos: { nombre: 'x' }, usuario: '' }) : await N.sellarEvento(e, { tipo: 'prueba', datos: { i }, usuario: '' });
    e.seq = ev.seq;
    e.ultimoHash = ev.hash;
    out.push(ev);
  }
  return out;
}

test('escrituras seguidas: ninguna choca con la copia diaria', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arken-pay-alm-'));
  try {
    const a = crearLocal({ carpeta: dir });
    const evs = await eventos(40);
    // Sin esperar entre una y otra, como al crear el administrador (varios eventos seguidos)
    const r = await Promise.all(evs.map((ev) => a.agregar(ev)));
    assert.ok(r.every((x) => x.ok));
    assert.equal(readFileSync(join(dir, 'eventos.jsonl'), 'utf8').trim().split('\n').length, 40);
    await a.leer(0); // espera que la cola termine (incluida la copia)
    const copias = readdirSync(join(dir, 'copias-diarias')).filter((x) => x !== 'documentos');
    assert.equal(copias.length, 1);
    assert.ok(!copias[0].endsWith('.tmp'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('archivo ocupado por Windows (EBUSY) un momento: se reintenta y guarda', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arken-pay-alm-'));
  const original = fsp.open;
  let fallos = 3;
  fsp.open = async (...args) => {
    if (fallos-- > 0) throw Object.assign(new Error("EBUSY: resource busy or locked, open 'eventos.jsonl'"), { code: 'EBUSY' });
    return original(...args);
  };
  try {
    const a = crearLocal({ carpeta: dir });
    const [ev] = await eventos(1);
    assert.deepEqual(await a.agregar(ev), { ok: true, seq: 1 });
  } finally {
    fsp.open = original;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('archivo ocupado de forma permanente: mensaje claro, sin guardar a medias', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'arken-pay-alm-'));
  const original = fsp.open;
  fsp.open = async () => {
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
  };
  try {
    const a = crearLocal({ carpeta: dir });
    const [ev] = await eventos(1);
    await assert.rejects(a.agregar(ev), /Windows tiene ocupado el archivo de datos/);
    fsp.open = original;
    assert.deepEqual(await a.agregar(ev), { ok: true, seq: 1 }, 'después se puede volver a intentar');
  } finally {
    fsp.open = original;
    rmSync(dir, { recursive: true, force: true });
  }
});

const enCarpeta = async (fn) => {
  const dir = mkdtempSync(join(tmpdir(), 'arken-pay-alm-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('se fue la luz a mitad de un registro: abre, conserva lo bueno y sigue', () =>
  enCarpeta(async (dir) => {
    const evs = await eventos(6);
    const archivo = join(dir, 'eventos.jsonl');
    writeFileSync(archivo, evs.slice(0, 4).map((e) => JSON.stringify(e) + '\n').join('') + JSON.stringify(evs[4]).slice(0, 90));
    const a = crearLocal({ carpeta: dir });
    const l = await a.leer(0);
    assert.equal(l.length, 4);
    assert.match(l.reparado, /a medias/);
    assert.equal(readdirSync(join(dir, 'danados')).length, 1, 'queda guardado cómo estaba');
    assert.deepEqual(await a.agregar(evs[4]), { ok: true, seq: 5 });
    assert.equal((await crearLocal({ carpeta: dir }).leer(0)).length, 5);
  }));

test('daño de la 0.2 (el registro siguiente pegado al que quedó a medias): se rescata', () =>
  enCarpeta(async (dir) => {
    const evs = await eventos(5);
    writeFileSync(join(dir, 'eventos.jsonl'), evs.slice(0, 4).map((e) => JSON.stringify(e) + '\n').join('') + JSON.stringify(evs[4]).slice(0, 60) + JSON.stringify(evs[4]) + '\n');
    const l = await crearLocal({ carpeta: dir }).leer(0);
    assert.equal(l.length, 5);
    assert.equal(l[4].hash, evs[4].hash);
  }));

test('un daño en el medio no se tapa: se detiene y manda a restaurar', () =>
  enCarpeta(async (dir) => {
    const evs = await eventos(4);
    const l = evs.map((e) => JSON.stringify(e));
    l[1] = l[1].slice(0, 50);
    writeFileSync(join(dir, 'eventos.jsonl'), l.join('\n') + '\n');
    await assert.rejects(crearLocal({ carpeta: dir }).leer(0), /dañado en la línea 2.*Restaure/);
  }));

test('copias: diaria con documentos, segunda carpeta, y archivo completo que se restaura', () =>
  enCarpeta(async (dir) => {
    const otra = join(dir, 'usb');
    const casa = join(dir, 'datos');
    const a = crearLocal({ carpeta: casa, segunda: () => otra });
    const doc = Buffer.from('PDF de la factura');
    const hash = createHash('sha256').update(doc).digest('hex');
    const e = N.crearEstado();
    const ev = await N.sellarEvento(e, { tipo: 'sistema.iniciado', datos: { nombre: 'x', adjuntos: [{ hash, nombre: 'f.pdf' }] }, usuario: '' });
    await a.agregar(ev);
    await a.documentos.guardar(hash, doc.toString('base64'), 'f.pdf');
    const est = await a.copiar();
    assert.equal(est.error + est.segunda, '');
    for (const d of [join(casa, 'copias-diarias'), join(otra, 'ARKEN PAY copias')]) assert.ok(existsSync(join(d, 'documentos', hash)), d);

    const archivo = join(dir, 'todo.arkenpay');
    assert.deepEqual(await escribirCopia(archivo, await a.leer(0), a.documentos, '0.3.0'), { eventos: 1, documentos: 1, faltan: 0 });
    const b = crearLocal({ carpeta: join(dir, 'nuevo') });
    const copia = await leerCopia(archivo, (h, c) => b.documentos.guardar(h, c, ''));
    await b.importar(copia.eventos);
    assert.equal((await b.leer(0))[0].hash, ev.hash);
    assert.equal(await b.documentos.leer(hash), doc.toString('base64'));

    writeFileSync(archivo, readFileSync(archivo).subarray(0, 120));
    await assert.rejects(leerCopia(archivo), /dañado o incompleto/);
    // Restaurar sobre datos no los borra: quedan archivados
    const r = await a.importar(copia.eventos);
    assert.ok(existsSync(r.anterior));
  }));
