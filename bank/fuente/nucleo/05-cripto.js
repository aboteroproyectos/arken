/* ══════════════════════════════════════════════════════════════════════════
   CRIPTO — WebCrypto nativo, sin librerías, como en ARKEN ANALYTICA.
   · Contraseñas de usuario: PBKDF2-SHA-256.
   · Huellas SHA-256 en hexadecimal: cada documento cargado se guarda por su
     huella, así un mismo archivo nunca se guarda dos veces.
   · Datos de los clientes cifrados con AES-GCM; la llave va envuelta por usuario.
   ══════════════════════════════════════════════════════════════════════════ */
const Cripto = (function(){
  const ITER_CONTRASENA = 310000;
  const enc = new TextEncoder(), dec = new TextDecoder();

  function aB64(buf){
    // Se reconoce el ArrayBuffer por su etiqueta y no con instanceof, que falla
    // entre contextos (un Worker, o Node en las pruebas).
    const esBuffer = Object.prototype.toString.call(buf) === '[object ArrayBuffer]';
    const b = new Uint8Array(esBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function deB64(s){ const t = atob(s); const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; }
  function hex(buf){ return Array.from(new Uint8Array(buf)).map(x => x.toString(16).padStart(2,'0')).join(''); }
  function azar(n){ return crypto.getRandomValues(new Uint8Array(n)); }

  async function sha256(datos){
    const b = typeof datos === 'string' ? enc.encode(datos) : datos;
    return hex(await crypto.subtle.digest('SHA-256', b));
  }

  /* ── Contraseñas ── */
  async function hashContrasena(clave, salB64, iter){
    const sal = salB64 ? deB64(salB64) : azar(16);
    const it = iter || ITER_CONTRASENA;
    const base = await crypto.subtle.importKey('raw', enc.encode(String(clave)), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name:'PBKDF2', hash:'SHA-256', salt:sal, iterations:it }, base, 256);
    return { hash:aB64(bits), sal:aB64(sal), iter:it };
  }
  async function verificarContrasena(clave, registro){
    if (!registro || !registro.hash) return false;
    const r = await hashContrasena(clave, registro.sal, registro.iter);
    // Comparación de longitud fija: no corta en el primer carácter distinto.
    let d = r.hash.length ^ registro.hash.length;
    for (let i = 0; i < Math.min(r.hash.length, registro.hash.length); i++) d |= r.hash.charCodeAt(i) ^ registro.hash.charCodeAt(i);
    return d === 0;
  }

  /* ── Cifrado de los datos (AES-GCM de 256 bits) ──
     Una sola llave de datos por equipo. Nunca se guarda tal cual: cada usuario
     guarda su copia «envuelta» con una llave derivada de su contraseña (PBKDF2
     con una sal distinta de la del hash). Sin una contraseña válida, lo guardado
     en el navegador es ilegible. */
  async function nuevaLlave(){ return crypto.subtle.generateKey({ name:'AES-GCM', length:256 }, true, ['encrypt', 'decrypt']); }
  async function llaveDeClave(clave, sal, iter){
    const base = await crypto.subtle.importKey('raw', enc.encode(String(clave)), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name:'PBKDF2', hash:'SHA-256', salt:sal, iterations:iter }, base, { name:'AES-GCM', length:256 }, false, ['encrypt', 'decrypt']);
  }
  async function envolverLlave(llave, clave){
    const sal = azar(16), iv = azar(12);
    const kek = await llaveDeClave(clave, sal, ITER_CONTRASENA);
    const cruda = await crypto.subtle.exportKey('raw', llave);
    const d = await crypto.subtle.encrypt({ name:'AES-GCM', iv }, kek, cruda);
    return { d:aB64(d), iv:aB64(iv), sal:aB64(sal), iter:ITER_CONTRASENA };
  }
  async function abrirLlave(envuelta, clave){
    const kek = await llaveDeClave(clave, deB64(envuelta.sal), envuelta.iter || ITER_CONTRASENA);
    let cruda;
    try { cruda = await crypto.subtle.decrypt({ name:'AES-GCM', iv:deB64(envuelta.iv) }, kek, deB64(envuelta.d)); }
    catch(e){ throw new Error('La contraseña no abre la llave de los datos de este usuario.'); }
    return crypto.subtle.importKey('raw', cruda, { name:'AES-GCM' }, true, ['encrypt', 'decrypt']);
  }
  async function cifrar(llave, bytes){
    const iv = azar(12);
    return { iv:aB64(iv), datos:await crypto.subtle.encrypt({ name:'AES-GCM', iv }, llave, bytes) };
  }
  async function descifrar(llave, ivB64, datos){
    try { return await crypto.subtle.decrypt({ name:'AES-GCM', iv:deB64(ivB64) }, llave, datos); }
    catch(e){ throw new Error('Un dato cifrado no se pudo abrir: la llave no corresponde o el dato está alterado.'); }
  }
  async function cifrarJSON(llave, obj){ const r = await cifrar(llave, enc.encode(JSON.stringify(obj))); return { iv:r.iv, d:aB64(r.datos) }; }
  async function descifrarJSON(llave, c){ return JSON.parse(dec.decode(await descifrar(llave, c.iv, deB64(c.d)))); }

  return { sha256, hashContrasena, verificarContrasena, aB64, deB64, nuevaLlave, envolverLlave, abrirLlave, cifrar, descifrar, cifrarJSON, descifrarJSON };
})();
