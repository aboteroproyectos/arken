// ARKEN PAY · servidor HTTPS con la misma interfaz que usa ARKEN PAY de Supabase (inicio de sesión y
// REST). Por detrás puede tener una base en memoria (nube.mjs) o un PostgreSQL real con esquema.sql
// (esquema.mjs).
import { createServer } from 'node:https';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export async function abrirServidor(dir, base) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  const control = { perderRespuesta: null, caido: false };
  const servidor = createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, async (req, res) => {
    let cuerpo = '';
    for await (const c of req) cuerpo += c;
    if (control.caido) return req.socket.destroy();
    const json = (st, o) => res.writeHead(st, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    const u = new URL(req.url, 'https://x');
    const q = (k) => u.searchParams.get(k);
    if (req.headers.apikey !== 'anon') return json(401, { message: 'sin apikey' });
    if (u.pathname === '/auth/v1/token') {
      const b = JSON.parse(cuerpo);
      if (q('grant_type') === 'password' && b.password !== 'clave-nube') return json(400, { error_description: 'Invalid login credentials' });
      return json(200, { access_token: 'tok', refresh_token: 'ref', expires_in: 3600 });
    }
    if (req.headers.authorization !== 'Bearer tok') return json(401, { message: 'JWT' });
    try {
      if (u.pathname === '/rest/v1/arken_pay_eventos') {
        const [op, n] = (q('seq') || 'gt.0').split('.');
        return json(200, await base.eventos({ op, n: Number(n), desc: q('order') === 'seq.desc', limite: Number(q('limit') || 1000) }));
      }
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = u.pathname.split('/').pop();
        const r = await base.rpc(fn, JSON.parse(cuerpo || '{}'));
        if (control.perderRespuesta === fn) {
          control.perderRespuesta = null;
          return req.socket.destroy();
        }
        return json(200, r);
      }
      if (u.pathname === '/rest/v1/arken_pay_documentos') {
        if (req.method === 'POST') {
          await base.guardarDocumento(JSON.parse(cuerpo));
          return res.writeHead(201).end();
        }
        const c = await base.leerDocumento((q('hash') || '').slice(3));
        return json(200, c ? [{ contenido: c }] : []);
      }
    } catch (e) {
      return json(e.status || 400, { code: e.code, message: e.message });
    }
    json(404, { message: 'no' });
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return { url: `https://localhost:${servidor.address().port}`, control, cerrar: () => (servidor.closeAllConnections(), servidor.close()) };
}

const error = (message, extra) => Object.assign(new Error(message), extra);

/** Base en memoria con las reglas de orden de esquema.sql. «version» 1 imita la de la 0.2. */
export function baseEnMemoria({ version = 2 } = {}) {
  // jsonb no conserva el orden de las llaves: se invierte para comprobar que la huella no depende de él
  const reordenar = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.keys(o).sort().reverse().map((k) => [k, reordenar(o[k])])) : Array.isArray(o) ? o.map(reordenar) : o);
  const filas = [];
  const docs = new Map();
  const noExiste = (fn) => error(`Could not find the function public.${fn}`, { status: 404, code: 'PGRST202' });
  return {
    filas,
    version,
    eventos: ({ op, n, desc, limite }) => {
      const out = filas.filter((f) => (op === 'eq' ? f.seq === n : f.seq > n));
      return (desc ? out.reverse() : out).slice(0, limite);
    },
    rpc(fn, p) {
      if (fn === 'arken_pay_agregar_evento') {
        if (this.version < 2 && 'p_token' in p) throw noExiste(fn);
        const ult = filas[filas.length - 1];
        if (p.p_seq !== filas.length + 1 || p.p_hash_previo !== (ult ? ult.hash : '')) throw error(`ARKEN_PAY_CONFLICTO: otro usuario registró algo primero (último ${filas.length}).`, { code: '40001' });
        filas.push({ seq: p.p_seq, id: p.p_id, tipo: p.p_tipo, fecha: p.p_fecha, usuario: p.p_usuario, datos: reordenar(p.p_datos), hash_previo: p.p_hash_previo, hash: p.p_hash });
        return p.p_seq;
      }
      if (fn === 'arken_pay_version' && this.version >= 2) return this.version;
      throw noExiste(fn);
    },
    guardarDocumento(b) {
      if (createHash('sha256').update(Buffer.from(b.contenido, 'base64')).digest('hex') !== b.hash) throw error('El documento no corresponde a su hash.');
      if (docs.has(b.hash)) throw error('duplicate key value', { status: 409 });
      docs.set(b.hash, b.contenido);
    },
    leerDocumento: (h) => docs.get(h),
  };
}
