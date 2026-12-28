/* ══════════════════════════════════════════════════════════════════════════
   RESPALDO COMPLETO EN ZIP, igual al de la familia ARKEN: manifiesto con
   huellas, un JSON por almacén y los documentos de los clientes por su huella.
   La restauración muestra antes qué trae y qué reemplaza, verifica cada
   huella y nunca escribe en silencio.
   Versión 2: los datos de los clientes y sus archivos viajan CIFRADOS, tal
   como están en el equipo; para restaurarlos hace falta la contraseña de un
   administrador del respaldo. La versión 1 (sin cifrar) se sigue aceptando.
   ══════════════════════════════════════════════════════════════════════════ */
const Respaldo = (function(){
  const FORMATO = 'ARKEN-BANK-RESPALDO';
  const LIMITES = { entradas:200000, totalMB:8192 };

  async function generar(op){
    if (!window.JSZip) throw new Error('No se pudo cargar JSZip dentro del programa.');
    const zip = new window.JSZip();
    const manifiesto = { formato:FORMATO, version:2, cifrado:true, programa:'ARKEN BANK ' + VERSION_PROGRAMA, esquema:Almacen.VERSION,
      generado:new Date().toISOString(), usuario:Sesion.usuario ? Sesion.usuario.usuario : '', almacenes:{}, archivos:[] };
    for (const n of Almacen.ALMACENES){
      const lista = await Almacen.crudos(n);
      const texto = JSON.stringify(lista);
      zip.file('datos/' + n + '.json', texto);
      manifiesto.almacenes[n] = { registros:lista.length, sha256:await Cripto.sha256(texto) };
    }
    const usados = new Set((S.documentos||[]).map(d => d.sha256));
    for (const sha of usados){
      const r = await Almacen.crudo('archivos', sha); if (!r) continue;
      if (r.iv){
        zip.file('archivos/' + sha, r.datos);
        manifiesto.archivos.push({ sha256:sha, peso:r.peso, tipo:r.tipo || '', iv:r.iv, huella:await Cripto.sha256(new Uint8Array(r.datos)) });
      } else {
        zip.file('archivos/' + sha, r.blob);
        manifiesto.archivos.push({ sha256:sha, peso:r.blob.size, tipo:r.blob.type || '' });
      }
    }
    zip.file('manifiesto.json', JSON.stringify(manifiesto, null, 2));
    const blob = await zip.generateAsync({ type:'blob', compression:'DEFLATE', compressionOptions:{ level:6 } });
    if (!(op && op.copiaDiaria)) await Auditoria.registrar('exportar', 'respaldo', manifiesto.archivos.length + ' archivo(s)');
    return { blob, nombre:'ARKEN_BANK_respaldo_' + Util.selloArchivo(Date.now(), true) + '.zip', manifiesto };
  }

  /** Ruta segura dentro de un ZIP: sin «..», sin rutas absolutas ni unidades. */
  function rutaSegura(r){ return !(/(^|[\\/])\.\.([\\/]|$)/.test(r) || /^[\\/]/.test(r) || /^[a-zA-Z]:/.test(r)); }

  async function leer(file){
    if (!window.JSZip) throw new Error('No se pudo cargar JSZip dentro del programa.');
    let zip;
    try { zip = await window.JSZip.loadAsync(file); } catch(e){ throw new Error('El archivo no es un ZIP legible.'); }
    const nombres = Object.keys(zip.files);
    if (nombres.length > LIMITES.entradas) throw new Error('El ZIP tiene demasiados archivos para ser un respaldo.');
    let total = 0;
    for (const n of nombres){
      if (!rutaSegura(n)) throw new Error('El ZIP trae una ruta no permitida («' + n + '»). No se restaura.');
      total += (zip.files[n]._data && zip.files[n]._data.uncompressedSize) || 0;
    }
    if (total > LIMITES.totalMB * 1048576) throw new Error('El ZIP descomprimido superaría ' + LIMITES.totalMB + ' MB. No se restaura.');
    const fm = zip.file('manifiesto.json');
    if (!fm) throw new Error('El ZIP no trae manifiesto.json: no es un respaldo de ARKEN BANK.');
    const man = JSON.parse(await fm.async('string'));
    if (man.formato !== FORMATO) throw new Error('El ZIP no es un respaldo de ARKEN BANK (formato «' + man.formato + '»).');
    if ([1, 2].indexOf(man.version) < 0 || Number(man.esquema) > Almacen.VERSION) throw new Error('El respaldo es de una versión más nueva del programa. Actualice ARKEN BANK.');
    const datos = {}, problemas = [];
    for (const n of Object.keys(man.almacenes || {})){
      if (Almacen.ALMACENES.indexOf(n) < 0) continue;
      const f = zip.file('datos/' + n + '.json');
      if (!f){ problemas.push('Falta datos/' + n + '.json.'); continue; }
      const texto = await f.async('string');
      if (await Cripto.sha256(texto) !== man.almacenes[n].sha256) problemas.push('La huella de datos/' + n + '.json no coincide con el manifiesto.');
      datos[n] = JSON.parse(texto);
    }
    const archivos = [];
    for (const a of (man.archivos || [])){
      const f = zip.file('archivos/' + a.sha256);
      if (!f){ problemas.push('Falta el archivo ' + a.sha256.slice(0, 12) + '….'); continue; }
      if (a.iv){
        const datos = await f.async('arraybuffer');
        if (await Cripto.sha256(new Uint8Array(datos)) !== a.huella) problemas.push('El archivo ' + a.sha256.slice(0, 12) + '… está alterado.');
        archivos.push({ sha256:a.sha256, iv:a.iv, datos, peso:a.peso, tipo:a.tipo || '' });
      } else {
        const blob = await f.async('blob');
        if (await Cripto.sha256(await blob.arrayBuffer()) !== a.sha256) problemas.push('El archivo ' + a.sha256.slice(0, 12) + '… está alterado.');
        archivos.push({ sha256:a.sha256, blob, peso:blob.size, tipo:a.tipo || blob.type || '' });
      }
    }
    return { manifiesto:man, datos, archivos, problemas };
  }

  /** Flujo completo con vista previa y confirmación. */
  async function restaurar(file, alTerminar){
    const r = await leer(file);
    /* Un respaldo sin administrador activo dejaría el programa sin nadie que pueda administrarlo. */
    if (!(r.datos.usuarios || []).some(u => u.activo !== false && (u.roles || []).indexOf('administrador') >= 0 && u.clave))
      r.problemas.push('El respaldo no trae ningún usuario administrador activo: después de restaurar nadie podría administrar el programa.');
    const cifrado = Almacen.CIFRADOS.some(n => (r.datos[n] || []).some(x => x._cif)) || r.archivos.some(a => a.iv);
    let llaveR = null;
    if (cifrado && !r.problemas.length){
      /* Para abrir un respaldo cifrado hace falta la contraseña de un administrador DEL RESPALDO. */
      const v = await UI.pedir({ titulo:'Respaldo cifrado', eyebrow:'Contraseña del respaldo', ancho:'', textoAceptar:'Abrir el respaldo',
        antes:'<p class="small">Los datos de este respaldo están cifrados. Escriba el usuario y la contraseña que tenía un administrador cuando se hizo el respaldo.</p>',
        campos:[{ k:'usuario', lab:'Usuario', c2:true }, { k:'clave', lab:'Contraseña', tipo:'password', c2:true }] });
      if (!v) return false;
      const ub = (r.datos.usuarios || []).find(x => Util.normaliza(x.usuario) === Util.normaliza(v.usuario));
      if (!ub || (ub.roles || []).indexOf('administrador') < 0 || !ub.llave || !(await Cripto.verificarContrasena(v.clave, ub.clave)))
        throw new Error('Ese usuario y contraseña no son de un administrador del respaldo.');
      llaveR = await Cripto.abrirLlave(ub.llave, v.clave);
      /* Con la llave se comprueba que lo cifrado abre y que cada archivo es el que dice ser. */
      for (const n of Almacen.CIFRADOS){ const x = (r.datos[n] || []).find(y => y._cif); if (x) await Cripto.descifrarJSON(llaveR, x._cif); }
      for (const a of r.archivos.filter(y => y.iv)){
        if (await Cripto.sha256(new Uint8Array(await Cripto.descifrar(llaveR, a.iv, a.datos))) !== a.sha256) r.problemas.push('El archivo ' + a.sha256.slice(0, 12) + '… no corresponde a su huella.');
      }
    }
    const filas = Almacen.ALMACENES.filter(n => n !== 'unicos').map(n =>
      '<tr><td>' + esc(n) + '</td><td class="n">' + (S[n]||[]).length + '</td><td class="n">' + ((r.datos[n]||[]).length) + '</td></tr>').join('');
    const cuerpo = (r.problemas.length ? '<div class="nota bad"><b>El respaldo tiene problemas y no se puede restaurar:</b><ul>' +
        r.problemas.map(p => '<li>' + esc(p) + '</li>').join('') + '</ul></div>' : '') +
      '<p>Respaldo generado el <b>' + esc(Util.fmtSello(r.manifiesto.generado)) + '</b> por <b>' + esc(r.manifiesto.usuario || '—') + '</b> con ' + esc(r.manifiesto.programa) + '.</p>' +
      '<div class="nota warn">Restaurar <b>reemplaza todos los datos de este equipo</b> por los del respaldo: clientes, documentos, conceptos, bancos, usuarios, auditoría y archivos. Lo que hoy existe y no está en el respaldo se pierde. Descargue antes un respaldo de lo actual si lo necesita.</div>' +
      '<div class="tw"><table class="t"><thead><tr><th>Almacén</th><th class="n">Hoy en este equipo</th><th class="n">En el respaldo</th></tr></thead><tbody>' + filas +
      '<tr><td>archivos</td><td class="n">—</td><td class="n">' + r.archivos.length + '</td></tr></tbody></table></div>';
    if (r.problemas.length){ UI.aviso('Revisión del respaldo', cuerpo, 'wide'); return false; }
    const ok = await UI.confirmar({ titulo:'Restaurar respaldo', eyebrow:'Acción irreversible', ancho:'wide', cuerpo,
      palabra:'REEMPLAZAR', textoAceptar:'Reemplazar todos los datos', claseAceptar:'danger' });
    if (!ok) return false;
    /* La auditoría de este equipo no se pierde: se une a la del respaldo (sin repetir registros),
       con la llave del respaldo, junto con el registro de esta restauración. */
    const propio = async a => llaveR ? { id:a.id, _cif:await Cripto.cifrarJSON(llaveR, a) } : a;
    const aud = new Map((r.datos.auditoria || []).map(a => [a.id, a]));
    for (const a of (S.auditoria || [])) if (!aud.has(a.id)) aud.set(a.id, await propio(a));
    const reg = { id:Util.uid('au'), fecha:new Date().toISOString(), usuario:Sesion.usuario ? Sesion.usuario.usuario : '(sistema)', accion:'restaurar', objeto:'respaldo',
      detalle:'Respaldo del ' + Util.fmtSello(r.manifiesto.generado) + ' (' + (llaveR ? 'cifrado' : 'versión 1, sin cifrar') + ')', clienteId:null };
    aud.set(reg.id, await propio(reg));
    r.datos.auditoria = Array.from(aud.values());
    await Almacen.reemplazarTodo(r.datos, r.archivos);
    if (alTerminar) alTerminar();
    return true;
  }
  return { generar, leer, restaurar, rutaSegura };
})();
