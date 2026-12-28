// ARKEN PAY · supabase/esquema.sql en un PostgreSQL de verdad, usado por el programa de verdad: el
// guardián y el almacén de la nube hablan con un servidor que imita a Supabase y ejecuta cada llamada
// en la base con el rol «authenticated». Si el equipo no tiene PostgreSQL, se omite y lo dice.
// Uso: node --test pruebas/esquema.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { abrirServidor } from './servidor-nube.mjs';

const require = createRequire(import.meta.url);
const N = require('../nucleo/arken-pay-nucleo.js');
const { crearGuardian } = require('../nucleo/arken-pay-guardian.js');
const { crearNube } = require('../electron/almacen.cjs');
const RAIZ = new URL('..', import.meta.url).pathname;

const bin = () => {
  const d = '/usr/lib/postgresql';
  if (!existsSync(d)) return null;
  const v = readdirSync(d).filter((x) => Number(x) >= 14).sort((a, b) => b - a)[0];
  return v && existsSync(`${d}/${v}/bin/initdb`) ? `${d}/${v}/bin` : null;
};
const BIN = bin();
const omitir = BIN ? false : 'este equipo no tiene PostgreSQL';

let dir, servidor, psql;
const opc = {};
if (BIN) {
  dir = mkdtempSync(join(tmpdir(), 'arken-pay-pg-'));
  chmodSync(dir, 0o755);
  mkdirSync(join(dir, 'pg'));
  // PostgreSQL no corre como root
  if (process.getuid() === 0) {
    opc.uid = Number(execFileSync('id', ['-u', 'postgres']));
    opc.gid = Number(execFileSync('id', ['-g', 'postgres']));
    chownSync(join(dir, 'pg'), opc.uid, opc.gid);
  }
  const pg = join(dir, 'pg');
  const correr = (cmd, args) => execFileSync(join(BIN, cmd), args, { ...opc, cwd: pg, stdio: ['ignore', 'ignore', 'pipe'] });
  correr('initdb', ['-D', join(pg, 'd'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--locale=C']);
  correr('pg_ctl', ['-D', join(pg, 'd'), '-o', `-k ${pg} -c listen_addresses=''`, '-l', join(pg, 'log'), '-w', 'start']);
  process.on('exit', () => {
    try {
      correr('pg_ctl', ['-D', join(pg, 'd'), '-m', 'immediate', 'stop']);
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  });
  psql = (sql, db = 'a') => {
    try {
      return execFileSync(join(BIN, 'psql'), ['-h', pg, '-U', 'postgres', '-d', db, '-XqAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose'], { input: sql, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).toString();
    } catch (e) {
      const t = String(e.stderr);
      const m = t.match(/ERROR:\s+(\w{5}):\s+([^\n]*)/) || [];
      throw Object.assign(new Error(m[2] || t), { code: m[1], status: m[1] === '42883' ? 404 : 400 });
    }
  };
  psql('create database a', 'postgres');
  psql(`create role anon; create role authenticated;
    create schema auth; grant usage on schema auth, public to anon, authenticated;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    -- Supabase da permisos a todo lo nuevo de «public»: esquema.sql debe quitarlos
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;`);
}
const lit = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' ? String(v) : `'${(typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/'/g, "''")}'`);
const COMO = `set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';\n`;
const TIPOS = { p_datos: '::jsonb', p_eventos: '::jsonb', p_seq: '::bigint' };
const base = {
  eventos: ({ op, n, desc, limite }) => JSON.parse(psql(`${COMO} select coalesce(json_agg(x), '[]') from (select seq,id,tipo,fecha,usuario,datos,hash_previo,hash from public.arken_pay_eventos where seq ${op === 'eq' ? '=' : '>'} ${n} order by seq ${desc ? 'desc' : 'asc'} limit ${limite}) x;`)),
  rpc: (fn, p) => {
    const args = Object.entries(p).map(([k, v]) => `${k} => ${lit(v)}${TIPOS[k] || '::text'}`).join(', ');
    const s = psql(`${COMO} select to_json(public.${fn}(${args}));`).trim();
    return s ? JSON.parse(s) : null;
  },
  guardarDocumento: (d) => void psql(`${COMO} insert into public.arken_pay_documentos (hash, nombre, contenido) values (${lit(d.hash)}, ${lit(d.nombre)}, ${lit(d.contenido)});`),
  leerDocumento: (h) => psql(`${COMO} select contenido from public.arken_pay_documentos where hash = ${lit(h)};`).trim(),
};
const ESQUEMA = readFileSync(join(RAIZ, 'supabase/esquema.sql'), 'utf8');
if (BIN) {
  psql(ESQUEMA);
  servidor = await abrirServidor(dir, base);
}
let n = 0;
const equipo = () => {
  const almacen = crearNube({ url: servidor.url, claveAnonima: 'anon', correo: 'pay@arken.co', clave: 'clave-nube', carpeta: join(dir, 'equipo' + ++n) });
  return Object.assign(crearGuardian({ N, almacen }), { almacen });
};
const cliente = (x) => ({ tipo: 'cliente.registrado', datos: { id: 'c' + x, tipoDocumento: 'NIT', documento: x, dv: N.digitoVerificacion(x), razonSocial: 'Cliente ' + x } });
const cuantos = () => Number(psql('select count(*) from public.arken_pay_eventos;'));
const ADMIN = { usuario: 'adolfo', clave: 'ArkenPay2026' };
let codigo;

test('los roles de la base son los mismos del programa', { skip: omitir }, () => {
  for (const [tipo, roles] of Object.entries(N.PERMISOS)) assert.deepEqual(JSON.parse(psql(`select to_json(public.arken_pay_roles('${tipo}'));`)), roles, tipo);
  assert.equal(psql(`select public.arken_pay_roles('otra.cosa') is null;`).trim(), 't');
});

test('primer uso, ingreso y usuarios con su rol', { skip: omitir }, async () => {
  const g = equipo();
  ({ codigo } = await g.instalar({ instalacion: 'Nube', nombre: 'Adolfo', ...ADMIN }));
  await g.ingresar(ADMIN);
  await g.emitir({ tipo: 'usuario.creado', datos: { id: 'u_ana', usuario: 'ana', nombre: 'Ana', roles: ['facturacion'], clave: 'Temporal2026' } });
  await g.emitir({ tipo: 'usuario.creado', datos: { id: 'u_leo', usuario: 'leo', nombre: 'Leo', roles: ['consulta'], clave: 'Temporal2026' } });
  const a = equipo();
  await a.ingresar({ usuario: 'ana', clave: 'Temporal2026' });
  await a.emitir({ tipo: 'usuario.clave_cambiada', datos: { clave: 'AnaPropia2026' } });
  await a.emitir(cliente('900123456'));
  assert.equal((await a.verificar()).ok, true);
});

test('un programa modificado no puede saltarse a la base: rol, nombre de otro, sin sesión', { skip: omitir }, async () => {
  const a = equipo();
  await a.ingresar({ usuario: 'ana', clave: 'AnaPropia2026' });
  const e = N.reconstruir(await a.todos());
  const antes = cuantos();
  const intento = async (tipo, datos, usuario) => a.almacen.agregar(await N.sellarEvento(e, { tipo, datos, usuario }));
  await assert.rejects(intento('usuario.creado', { id: 'u_x', usuario: 'xxx', roles: ['administrador'], claveHash: 'pbkdf2$1$00$00' }, 'u_ana'), { codigo: 'permiso' });
  await assert.rejects(intento('periodo.cerrado', { periodo: '2026-01' }, 'u_ana'), { codigo: 'permiso' });
  await assert.rejects(intento('cliente.registrado', cliente('860034313').datos, Object.values(e.usuarios)[0].id), /a nombre de otra persona/);
  await a.almacen.salir();
  await assert.rejects(intento('cliente.registrado', cliente('860034313').datos, 'u_ana'), { codigo: 'ingreso' });
  assert.throws(() => psql(`${COMO} insert into public.arken_pay_eventos (seq,id,tipo,fecha,usuario,datos,hash_previo,hash) values (99,'x','x','x','x','{}','','${'0'.repeat(64)}');`), /permission denied/);
  assert.throws(() => psql(`${COMO} select * from public.arken_pay_usuarios;`), /permission denied/);
  assert.throws(() => psql(`${COMO} select public.arken_pay_reflejar_usuario('usuario.creado','{}','');`), /permission denied/);
  assert.throws(() => psql(`update public.arken_pay_eventos set usuario='x' where seq=1;`), /no admite cambios/);
  assert.equal(cuantos(), antes);
});

test('una versión vieja del programa ya no escribe', { skip: omitir }, () => {
  assert.throws(() => base.rpc('arken_pay_agregar_evento', { p_seq: 1, p_id: 'x', p_tipo: 'cliente.registrado', p_fecha: 'x', p_usuario: 'u', p_datos: {}, p_hash_previo: '', p_hash: '0'.repeat(64) }), /ARKEN_PAY_VERSION/);
});

test('intentos fallidos: la base frena, sin importar desde qué equipo', { skip: omitir }, async () => {
  const malos = [equipo(), equipo()];
  for (let i = 0; i < 5; i++) await assert.rejects(malos[i % 2].ingresar({ usuario: 'leo', clave: 'mala' }), { codigo: 'clave' });
  await assert.rejects(equipo().ingresar({ usuario: 'leo', clave: 'Temporal2026' }), { codigo: 'espera' });
  await equipo().ingresar(ADMIN);
});

test('contraseña nueva o usuario inactivo: se cierran sus sesiones abiertas', { skip: omitir }, async () => {
  const a = equipo();
  await a.ingresar({ usuario: 'ana', clave: 'AnaPropia2026' });
  const g = equipo();
  await g.ingresar(ADMIN);
  await g.emitir({ tipo: 'usuario.actualizado', datos: { id: 'u_ana', activo: false } });
  await assert.rejects(a.emitir(cliente('860034313')), { codigo: 'ingreso' });
  await assert.rejects(equipo().ingresar({ usuario: 'ana', clave: 'AnaPropia2026' }), { codigo: 'clave' });
  await g.emitir({ tipo: 'usuario.actualizado', datos: { id: 'u_ana', activo: true } });
});

test('recuperar la contraseña del administrador: la base revisa el código', { skip: omitir }, async () => {
  const g = equipo();
  await g.estadoPublico();
  const e = N.reconstruir(await g.todos());
  const id = Object.values(e.usuarios)[0].id;
  const falso = await N.sellarEvento(e, { tipo: 'usuario.clave_recuperada', datos: { id, claveHash: await N.derivarClave('Intruso2026'), recuperacionHash: await N.derivarClave('X') }, usuario: '' });
  await assert.rejects(g.almacen.agregar(falso, { codigo: 'ADIVINADO' }), /código de recuperación no es válido/);
  await g.recuperar({ usuario: 'adolfo', codigo, clave: 'Recuperada2026' });
  await g.ingresar({ usuario: 'adolfo', clave: 'Recuperada2026' });
  ADMIN.clave = 'Recuperada2026';
});

test('dos equipos registran a la vez: nada se pierde', { skip: omitir }, async () => {
  const [a, b] = [equipo(), equipo()];
  await a.ingresar(ADMIN);
  await b.ingresar(ADMIN);
  const antes = cuantos();
  await Promise.all(['860034313', '830077655', '800197268', '890903938'].map((x, i) => (i % 2 ? a : b).emitir(cliente(x))));
  assert.equal(cuantos(), antes + 4);
  assert.equal((await equipo().ingresar(ADMIN)).nombre, 'Adolfo');
});

test('ejecutar esquema.sql otra vez no cambia nada; restaurar solo en una base vacía', { skip: omitir }, async () => {
  const antes = cuantos();
  psql(ESQUEMA);
  assert.equal(cuantos(), antes);
  const g = equipo();
  await g.ingresar(ADMIN);
  const todos = await g.todos();
  await assert.rejects(g.almacen.importar(todos), /ya tiene datos/);
  // De «Solo este equipo» a la nube: base nueva y vacía
  psql(`truncate public.arken_pay_sesiones, public.arken_pay_usuarios cascade; drop trigger arken_pay_sin_vaciar on public.arken_pay_eventos; truncate public.arken_pay_eventos;`);
  const h = equipo();
  await h.restaurar(todos);
  await h.ingresar(ADMIN);
  assert.equal((await h.verificar()).eventos, antes);
});

test('base de la 0.2 con datos: se actualiza y sus usuarios siguen entrando', { skip: omitir }, async () => {
  psql(`truncate public.arken_pay_sesiones, public.arken_pay_usuarios cascade; truncate public.arken_pay_eventos;`);
  const viejos = readFileSync(join(RAIZ, 'pruebas/fixtures/bitacora-0.2.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  for (const e of viejos) psql(`set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001'; insert into public.arken_pay_eventos (seq,id,tipo,fecha,usuario,datos,hash_previo,hash) values (${e.seq},${lit(e.id)},${lit(e.tipo)},${lit(e.fecha)},${lit(e.usuario)},${lit(e.datos)},${lit(e.hashPrevio)},${lit(e.hash)});`);
  psql(ESQUEMA);
  const enBase = JSON.parse(psql(`select json_object_agg(usuario, clave_hash) from public.arken_pay_usuarios;`));
  const e = N.reconstruirTolerante(viejos);
  assert.deepEqual(enBase, Object.fromEntries(Object.values(e.usuarios).map((u) => [u.usuario, u.claveHash])));
});

test.after(() => servidor && servidor.cerrar());
