// ARKEN PAY · pruebas del guardián (quién puede leer y escribir, y qué pasa con datos alterados).
// Uso: node --test pruebas/guardian.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const N = require('../nucleo/arken-pay-nucleo.js');
const { crearGuardian } = require('../nucleo/arken-pay-guardian.js');
const { crearLocal } = require('../electron/almacen.cjs');

const ADMIN = { usuario: 'adolfo', clave: 'ArkenPay2026' };
const crearAncla = () => {
  let v = null;
  return { leer: () => v, guardar: (x) => void (v = x) };
};
async function conInstalacion(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'arken-pay-gua-'));
  try {
    const ancla = crearAncla();
    const abrir = (extra = {}) => crearGuardian({ N, almacen: crearLocal({ carpeta: dir }), ancla, ...extra });
    const g = abrir();
    const { codigo } = await g.instalar({ instalacion: 'Prueba', nombre: 'Adolfo', ...ADMIN });
    await fn({ g, dir, abrir, ancla, codigo, archivo: join(dir, 'eventos.jsonl') });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const cliente = (n = '900123456') => ({ tipo: 'cliente.registrado', datos: { id: 'c' + n, tipoDocumento: 'NIT', documento: n, dv: N.digitoVerificacion(n), razonSocial: 'Cliente ' + n } });

test('sin sesión no se lee, no se escribe y no se abren documentos', () =>
  conInstalacion(async ({ g }) => {
    await assert.rejects(g.leer(0), { codigo: 'ingreso' });
    await assert.rejects(g.emitir(cliente()), { codigo: 'ingreso' });
    await assert.rejects(g.documentos.leer('0'.repeat(64)), { codigo: 'ingreso' });
    assert.deepEqual(Object.keys(await g.estadoPublico()).sort(), ['facturas', 'hayRecuperacion', 'hayUsuarios', 'iniciado', 'modo', 'registros', 'reparado', 'sinConexion']);
    await assert.rejects(g.instalar({ instalacion: 'x', nombre: 'Otro', usuario: 'otro', clave: 'OtroAdmin2026' }), /ya tiene usuarios/);
  }));

test('las huellas de las contraseñas no salen del guardián y nadie las puede poner', () =>
  conInstalacion(async ({ g }) => {
    await g.ingresar(ADMIN);
    await g.emitir({ tipo: 'usuario.creado', datos: { id: 'u_ana', usuario: 'ana', nombre: 'Ana', roles: ['facturacion'], clave: 'Temporal2026', claveHash: 'pbkdf2$1$00$00' } });
    const { eventos } = await g.leer(0);
    const texto = JSON.stringify(eventos);
    assert.ok(!/pbkdf2\$\d/.test(texto) && !texto.includes('Temporal2026'));
    N.reconstruir(eventos); // la pantalla arma su estado con lo que recibe
    const a = await g.ingresar({ usuario: 'ana', clave: 'Temporal2026' });
    assert.equal(a.debeCambiarClave, true);
    await assert.rejects(g.emitir(cliente()), { codigo: 'cambiar_clave' });
    await assert.rejects(g.emitir({ tipo: 'usuario.clave_cambiada', datos: { clave: 'Temporal2026' } }), /distinta/);
    await g.emitir({ tipo: 'usuario.clave_cambiada', datos: { clave: 'AnaPropia2026' } });
    await g.emitir(cliente());
    await assert.rejects(g.emitir({ tipo: 'usuario.clave_cambiada', datos: { clave: 'AnaNueva2026', claveActual: 'no es esta1' } }), /actual no es correcta/);
    await assert.rejects(g.emitir({ tipo: 'periodo.cerrado', datos: { periodo: '2026-01' } }), /no permite/);
    await assert.rejects(g.emitir({ tipo: 'sistema.recuperacion_definida', datos: { recuperacionHash: 'pbkdf2$1$00$00' } }), { codigo: 'permiso' });
  }));

test('cinco contraseñas malas: hay que esperar, aunque la siguiente sea la buena', () =>
  conInstalacion(async ({ abrir }) => {
    let t = Date.now();
    const g = abrir({ ahora: () => t });
    for (let i = 0; i < 5; i++) await assert.rejects(g.ingresar({ usuario: 'adolfo', clave: 'mala' + i }), { codigo: 'clave' });
    await assert.rejects(g.ingresar(ADMIN), { codigo: 'espera' });
    t += 31000;
    assert.equal((await g.ingresar(ADMIN)).nombre, 'Adolfo');
  }));

test('pantalla bloqueada: pide la contraseña de la misma persona', () =>
  conInstalacion(async ({ g }) => {
    await g.ingresar(ADMIN);
    await g.bloquear();
    await assert.rejects(g.leer(0), { codigo: 'bloqueada' });
    await assert.rejects(g.desbloquear({ clave: 'otra' }), { codigo: 'clave' });
    await g.desbloquear({ clave: ADMIN.clave });
    await g.leer(0);
    await g.salir();
    await assert.rejects(g.leer(0), { codigo: 'ingreso' });
  }));

test('código de recuperación: sirve una vez y entrega otro', () =>
  conInstalacion(async ({ g, codigo }) => {
    await assert.rejects(g.recuperar({ usuario: 'adolfo', codigo: 'AAAAA-AAAAA', clave: 'Nueva2026xx' }), { codigo: 'clave' });
    const r = await g.recuperar({ usuario: 'adolfo', codigo: codigo.toLowerCase(), clave: 'Nueva2026xx' });
    assert.notEqual(r.codigo, codigo);
    await assert.rejects(g.recuperar({ usuario: 'adolfo', codigo, clave: 'Otra2026xxx' }), { codigo: 'clave' });
    await assert.rejects(g.ingresar(ADMIN), { codigo: 'clave' });
    await g.ingresar({ usuario: 'adolfo', clave: 'Nueva2026xx' });
  }));

test('un registro cambiado en el archivo se aparta, se señala y no tumba el programa', () =>
  conInstalacion(async ({ g, abrir, archivo }) => {
    await g.ingresar(ADMIN);
    await g.emitir(cliente('900123456'));
    await g.emitir(cliente('860034313'));
    const l = readFileSync(archivo, 'utf8').trim().split('\n');
    l[2] = l[2].replace('Cliente 900123456', 'Cliente falso');
    writeFileSync(archivo, l.join('\n') + '\n');
    const h = abrir();
    await h.ingresar(ADMIN);
    const r = await h.leer(0);
    assert.deepEqual(r.alterados, [3]);
    assert.match(r.apartados[0].motivo, /alterado/);
    assert.equal((await h.verificar()).ok, false);
    await h.emitir(cliente('900373115'));
  }));

test('datos recortados por fuera: el equipo lo recuerda y avisa hasta que un administrador lo acepte', () =>
  conInstalacion(async ({ g, abrir, archivo }) => {
    await g.ingresar(ADMIN);
    await g.emitir(cliente('900123456'));
    writeFileSync(archivo, readFileSync(archivo, 'utf8').trim().split('\n').slice(0, 2).join('\n') + '\n');
    let h = abrir();
    await h.ingresar(ADMIN);
    assert.match((await h.leer(0)).cambioExterno, /faltan 1/);
    h = abrir();
    await h.ingresar(ADMIN);
    assert.match((await h.leer(0)).cambioExterno, /faltan 1/, 'sigue avisando');
    await h.aceptarCambioExterno();
    h = abrir();
    await h.ingresar(ADMIN);
    assert.equal((await h.leer(0)).cambioExterno, '');
  }));

test('dos ventanas sobre los mismos datos escriben a la vez: todo queda y en orden', () =>
  conInstalacion(async ({ dir }) => {
    const almacen = crearLocal({ carpeta: dir });
    const gs = [1, 2, 3].map(() => crearGuardian({ N, almacen }));
    for (const g of gs) await g.ingresar(ADMIN);
    const nits = ['860034313', '900123456', '830077655', '800197268', '890903938', '860002964'];
    await Promise.all(nits.map((n, i) => gs[i % 3].emitir(cliente(n))));
    assert.equal((await gs[0].verificar()).eventos, 8);
    assert.equal(Object.keys(N.reconstruir((await gs[1].leer(0)).eventos).clientes).length, 6);
  }));

test('restaurar exige administrador, revisa la copia y archiva lo que había', () =>
  conInstalacion(async ({ g }) => {
    const copia = await g.todos();
    await assert.rejects(g.restaurar(copia), { codigo: 'ingreso' });
    await g.ingresar(ADMIN);
    await g.emitir(cliente());
    await assert.rejects(g.restaurar([copia[0], { ...copia[1], usuario: 'x' }]), /no pasó la verificación/);
    await g.restaurar(copia);
    await assert.rejects(g.leer(0), { codigo: 'ingreso' });
    await g.ingresar(ADMIN);
    const r = await g.leer(0);
    assert.equal(r.eventos.length, 2);
    assert.equal(r.cambioExterno, '');
  }));

test('una versión más nueva escribió: solo consulta', () =>
  conInstalacion(async ({ dir, abrir, g }) => {
    await g.ingresar(ADMIN);
    const e = N.reconstruir(await g.todos());
    const ev = await N.sellarEvento(e, { tipo: 'cosa.nueva', datos: {}, usuario: '' });
    await crearLocal({ carpeta: dir }).agregar(ev);
    const h = abrir();
    await h.ingresar(ADMIN);
    await assert.rejects(h.emitir(cliente()), { codigo: 'version' });
  }));
