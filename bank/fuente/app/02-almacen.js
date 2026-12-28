/* ══════════════════════════════════════════════════════════════════════════
   ALMACÉN — IndexedDB con esquema versionado, más una caché en memoria (S)
   que es la única copia que leen las vistas. Toda escritura pasa por aquí:
   actualiza S, escribe en IndexedDB y avisa a la interfaz.
   Los archivos (PDF e imágenes de los documentos de crédito) van como Blob en un almacén aparte,
   indexados por su huella SHA-256: un mismo archivo no se guarda dos veces.
   Clientes, documentos, conceptos, auditoría y archivos se guardan cifrados
   (AES-GCM) y solo se abren después de ingresar con una contraseña válida.
   ══════════════════════════════════════════════════════════════════════════ */
const S = { empresa:{}, config:{}, parametros:{}, cargado:false };

const Almacen = (function(){
  const NOMBRE = 'arken-bank';
  const VERSION = 1;
  /* [almacén, índices]. */
  const ESQUEMA = [
    ['clientes', []], ['documentos', [['clienteId','clienteId'], ['sha256','sha256']]], ['conceptos', [['clienteId','clienteId']]],
    ['bancos', []], ['usuarios', []], ['auditoria', []], ['unicos', []]
  ];
  const ALMACENES = ESQUEMA.map(x => x[0]);
  /* Migraciones: una función por versión, de la anterior a esa. */
  const MIGRACIONES = {
    1(db){
      ESQUEMA.forEach(([nombre, indices]) => {
        const st = db.createObjectStore(nombre, { keyPath:'id' });
        indices.forEach(([n, k]) => st.createIndex(n, k, { unique:false }));
      });
      db.createObjectStore('archivos', { keyPath:'sha256' });
    }
  };

  /* Lo que identifica o describe a los clientes va cifrado en el disco (AES-GCM).
     Usuarios, bancos y ajustes quedan legibles: se necesitan antes de ingresar. */
  const CIFRADOS = ['clientes', 'documentos', 'conceptos', 'auditoria'];
  const esCifrado = n => CIFRADOS.indexOf(n) >= 0;

  let db = null, enMemoria = false, llave = null;
  const memoria = new Map();
  let alGuardar = () => {};

  function abrirDB(){
    return new Promise((res, rej) => {
      let req;
      try { req = indexedDB.open(NOMBRE, VERSION); } catch(e){ rej(e); return; }
      req.onupgradeneeded = ev => {
        const d = req.result;
        for (let v = (ev.oldVersion || 0) + 1; v <= VERSION; v++) MIGRACIONES[v](d, req.transaction);
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
      req.onblocked = () => rej(new Error('Otra pestaña tiene abierta una versión anterior de ARKEN BANK. Ciérrela y recargue.'));
    });
  }
  function tx(nombre, modo){ return db.transaction(nombre, modo || 'readonly').objectStore(nombre); }
  function prom(req){ return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); }); }

  /* ── Capa cruda: lo que está escrito en el disco, tal cual (cifrado o no). ── */
  const clave = n => n === 'archivos' ? 'sha256' : 'id';
  async function crudos(nombre){
    if (enMemoria) return Array.from(memoria.get(nombre).values());
    return prom(tx(nombre).getAll());
  }
  async function ponerCrudo(nombre, reg){
    if (enMemoria) memoria.get(nombre).set(reg[clave(nombre)], reg);
    else await prom(tx(nombre, 'readwrite').put(reg));
  }
  async function crudo(nombre, id){
    if (enMemoria) return memoria.get(nombre).get(id) || null;
    return (await prom(tx(nombre).get(id))) || null;
  }

  /* ── Cifrado de registros y archivos ── */
  async function cifrarRegistro(reg){ return { id:reg.id, _cif:await Cripto.cifrarJSON(llave, reg) }; }
  async function abrirRegistro(reg){ return reg && reg._cif ? Cripto.descifrarJSON(llave, reg._cif) : reg; }
  async function cifrarArchivo(sha256, blob){
    const c = await Cripto.cifrar(llave, await blob.arrayBuffer());
    return { sha256, iv:c.iv, datos:c.datos, peso:blob.size, tipo:blob.type || '' };
  }

  async function abrir(){
    try { db = await abrirDB(); }
    catch(e){
      RegistroTecnico.anotar('IndexedDB', e);
      enMemoria = true;
      ALMACENES.concat(['archivos']).forEach(n => memoria.set(n, new Map()));
    }
    /* Pedir que el navegador no borre los datos cuando le falte espacio. */
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch(e){}
    await cargarLegibles();
    S.cargado = true;
    return { enMemoria };
  }
  async function cargarLegibles(){
    for (const n of ALMACENES) S[n] = esCifrado(n) ? [] : await crudos(n);
    const unicos = S.unicos || [];
    S.empresa = (unicos.find(x => x.id === 'empresa') || {}).datos || {};
    S.config = (unicos.find(x => x.id === 'config') || {}).datos || {};
    S.parametros = Bancos.migrarParametros((unicos.find(x => x.id === 'parametros') || {}).datos);
  }
  /** Con la llave del usuario que ingresó, abre los datos cifrados y los pasa a la caché.
      Lo que todavía esté sin cifrar (datos de una versión anterior o de un respaldo
      viejo) se cifra en ese momento. */
  async function desbloquear(llaveDatos){
    llave = llaveDatos;
    for (const n of CIFRADOS){
      const lista = [];
      for (const reg of await crudos(n)){
        if (reg._cif) lista.push(await abrirRegistro(reg));
        else { lista.push(reg); await ponerCrudo(n, await cifrarRegistro(reg)); }
      }
      S[n] = lista;
    }
    for (const r of await crudos('archivos')){
      if (r.blob && !r.iv) await ponerCrudo('archivos', await cifrarArchivo(r.sha256, r.blob));
    }
  }
  /** Al salir: se suelta la llave y se vacía de la memoria todo lo cifrado. */
  function bloquear(){ llave = null; CIFRADOS.forEach(n => { S[n] = []; }); }
  function abierto(){ return !!llave; }
  function llaveActual(){ return llave; }
  /** ¿Ya hay datos de clientes en este equipo? (sirve para no crear una llave nueva encima de datos cifrados). */
  async function hayCifrados(){ for (const n of CIFRADOS) if ((await crudos(n)).some(r => r._cif)) return true; return false; }

  async function todos(nombre){ return esCifrado(nombre) ? (S[nombre] || []).map(Util.copia) : crudos(nombre); }
  function enCache(nombre, reg){
    const lista = S[nombre];
    const i = lista.findIndex(x => x.id === reg.id);
    if (i >= 0) lista[i] = reg; else lista.push(reg);
  }
  function exigirLlave(nombre){ if (esCifrado(nombre) && !llave) throw new Error('La sesión está cerrada: ingrese de nuevo para guardar.'); }
  /** Escribe un registro (copia profunda: lo guardado no se altera por
      referencia desde la pantalla) y actualiza la caché. */
  async function poner(nombre, reg){
    if (!reg || !reg.id) throw new Error('Registro sin id en ' + nombre);
    exigirLlave(nombre);
    const copia = Util.copia(reg);
    enCache(nombre, copia);
    await ponerCrudo(nombre, esCifrado(nombre) ? await cifrarRegistro(copia) : Util.copia(copia));
    alGuardar();
    return copia;
  }
  async function borrar(nombre, id){
    S[nombre] = S[nombre].filter(x => x.id !== id);
    if (enMemoria) memoria.get(nombre).delete(id);
    else await prom(tx(nombre, 'readwrite').delete(id));
    alGuardar();
  }
  async function guardarEmpresa(datos){ S.empresa = Util.copia(datos); await poner('unicos', { id:'empresa', datos:S.empresa }); }
  async function guardarConfig(datos){ S.config = Util.copia(datos); await poner('unicos', { id:'config', datos:S.config }); }
  async function guardarParametros(datos){ S.parametros = Bancos.migrarParametros(Util.copia(datos)); await poner('unicos', { id:'parametros', datos:S.parametros }); }

  /* ── Archivos ── */
  async function ponerArchivo(sha256, blob){
    if (!llave) throw new Error('La sesión está cerrada: ingrese de nuevo para guardar.');
    await ponerCrudo('archivos', await cifrarArchivo(sha256, blob));
  }
  async function leerArchivo(sha256){
    const r = await crudo('archivos', sha256);
    if (!r) return null;
    if (r.blob && !r.iv) return r.blob;
    if (!llave) throw new Error('La sesión está cerrada.');
    return new Blob([await Cripto.descifrar(llave, r.iv, r.datos)], { type:r.tipo || '' });
  }
  async function hayArchivo(sha256){
    if (enMemoria) return memoria.get('archivos').has(sha256);
    return !!(await prom(tx('archivos').count(sha256)));
  }
  async function borrarArchivo(sha256){
    if (enMemoria) memoria.get('archivos').delete(sha256);
    else await prom(tx('archivos', 'readwrite').delete(sha256));
  }
  async function listaArchivos(){
    if (enMemoria) return Array.from(memoria.get('archivos').values()).map(r => ({ sha256:r.sha256, peso:r.peso }));
    return prom(tx('archivos').getAllKeys()).then(ks => ks.map(k => ({ sha256:k })));
  }

  /** Reemplaza TODO el contenido (restaurar respaldo). Solo se llama después
      de que el usuario confirmó, con la vista previa a la vista. Recibe los
      registros tal como van al disco (cifrados con la llave del respaldo, o
      legibles si el respaldo es de la versión 1).
      Va en UNA sola transacción sobre todos los almacenes y los archivos: si algo
      falla a mitad (disco lleno, pestaña cerrada), IndexedDB deshace todo y los
      datos de antes quedan intactos. Los archivos se preparan antes de abrir la
      transacción porque una transacción de IndexedDB se cierra sola si espera otra promesa. */
  async function reemplazarTodo(datos, archivos){
    const todosLos = ALMACENES.concat(['archivos']);
    if (enMemoria){
      ALMACENES.forEach(n => { memoria.get(n).clear(); (datos[n] || []).forEach(reg => memoria.get(n).set(reg.id, Util.copia(reg))); });
      memoria.get('archivos').clear(); archivos.forEach(r => memoria.get('archivos').set(r.sha256, r));
    } else {
      await new Promise((res, rej) => {
        const t = db.transaction(todosLos, 'readwrite');
        t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('La restauración se canceló; los datos de antes siguen intactos.'));
        ALMACENES.forEach(n => { const st = t.objectStore(n); st.clear(); (datos[n] || []).forEach(reg => st.put(reg)); });
        const sa = t.objectStore('archivos'); sa.clear(); archivos.forEach(r => sa.put(r));
      });
    }
    /* La llave de la sesión ya no corresponde a lo restaurado: se suelta y hay que ingresar de nuevo. */
    bloquear();
    await cargarLegibles();
  }

  return { ALMACENES, CIFRADOS, VERSION, abrir, todos, crudos, crudo, poner, borrar, guardarEmpresa, guardarConfig, guardarParametros, ponerArchivo, leerArchivo, hayArchivo,
    borrarArchivo, listaArchivos, reemplazarTodo, desbloquear, recargarLegibles:cargarLegibles, bloquear, abierto, llaveActual, hayCifrados,
    enMemoria:() => enMemoria, alGuardar:(fn) => { alGuardar = fn; } };
})();
