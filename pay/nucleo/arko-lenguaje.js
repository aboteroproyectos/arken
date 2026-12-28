/* ARKEN PAY · ARKO, el «oído»
 *
 * Convierte lo que el usuario escribe en datos: números dichos con palabras, valores en pesos,
 * fechas, períodos, facturas, clientes y proyectos nombrados a medias o con errores de digitación.
 * Todo corre en el equipo: no usa internet ni modelos de inteligencia artificial.
 * Funciones puras: no tocan la pantalla ni los datos.
 */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(require('./arken-pay-nucleo.js'));
  else raiz.ArkoLenguaje = fabrica(raiz.ArkenPayNucleo);
})(typeof self !== 'undefined' ? self : this, function (N) {
  'use strict';

  /** Minúsculas, sin tildes ni comillas, con un solo espacio. */
  const norma = (s) =>
    String(s ?? '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[“”«»"'¿?¡!]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  /* ═══════════ Números ═══════════ */
  const UNIDADES = {
    cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
    once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
    veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
    veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
    setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400,
    quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
  };
  const ESCALA = { mil: 1e3, millon: 1e6, millones: 1e6, palo: 1e6, palos: 1e6 };

  /** Número escrito con cifras: 1.250.000 · 1,250,000 · 2,5 · $32.000. Los que empiezan por 0 o son muy
   *  largos (referencias, cuentas) no se tocan. */
  function cifra(t) {
    let s = String(t).replace(/^\$/, '');
    if (!/^\d[\d.,]*$/.test(s)) return null;
    s = s.replace(/[.,]+$/, '');
    if (/^0\d/.test(s) || /^\d{13,}$/.test(s)) return null;
    const puntos = (s.match(/\./g) || []).length;
    const comas = (s.match(/,/g) || []).length;
    if (puntos && comas) {
      const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
      s = s.split(dec === '.' ? ',' : '.').join('').replace(dec, '.');
    } else if (puntos || comas) {
      const sep = puntos ? '.' : ',';
      if (puntos + comas > 1 || s.split(sep).pop().length === 3) s = s.split(sep).join('');
      else s = s.replace(sep, '.');
    }
    const v = Number(s);
    return Number.isFinite(v) ? v : null;
  }

  /** «dos millones trescientos mil» → 2300000 · «2,5 millones» → 2500000 · «millón y medio» → 1500000 */
  function numerosATexto(texto) {
    const tk = norma(texto)
      .replace(/\$\s+(?=\d)/g, '$')
      .replace(/(\d)(m|mm|millones|mil|k)\b/g, (x, a, b) => a + ' ' + ({ m: 'millones', mm: 'millones', k: 'mil' }[b] || b))
      .replace(/([^\d\s])([,;:.])(?=\s|$)/g, '$1 $2')
      .replace(/(\d)([,;:.])(?=\s|$)/g, '$1 $2')
      .split(' ')
      .filter(Boolean);
    const out = [];
    let i = 0;
    while (i < tk.length) {
      const t0 = tk[i];
      const solo = /^(un|uno|una)$/.test(t0);
      const arranca = cifra(t0) !== null || (UNIDADES[t0] !== undefined && !(solo && !ESCALA[tk[i + 1]])) || t0 === 'mil' || (/^millon$/.test(t0) && tk[i + 1] === 'y');
      if (!arranca) {
        out.push(t0);
        i++;
        continue;
      }
      let total = 0,
        acc = 0,
        chico = 0,
        escala = 1,
        j = i,
        vistos = 0;
      const pesos = t0.startsWith('$') ? '$' : '';
      while (j < tk.length) {
        const t = tk[j];
        const sig = tk[j + 1];
        if (t === 'y' && vistos && UNIDADES[sig] !== undefined && UNIDADES[sig] < 10 && chico >= 20 && chico % 10 === 0) {
          j++;
          continue;
        }
        if (t === 'y' && vistos && /^medi[oa]$/.test(sig || '')) {
          if (escala >= 1e6) total += 5e5;
          else if (escala >= 1e3) acc += 500;
          else chico += 0.5;
          j += 2;
          continue;
        }
        const previa = tk[j - 1];
        const trasEscala = j > i && ESCALA[previa];
        const c = cifra(t);
        if (c !== null) {
          if (vistos && !trasEscala) break; // dos cifras seguidas son dos números
          if (trasEscala && (c >= escala || t.startsWith('$'))) break;
          chico += c;
          escala = 1;
        } else if (UNIDADES[t] !== undefined) {
          const v = UNIDADES[t];
          if (vistos && !trasEscala && !(v < chico && (chico % 100 === 0 || (chico >= 20 && chico % 10 === 0 && v < 10)))) break;
          chico += v;
          escala = 1;
        } else if (t === 'mil') {
          acc += (chico || 1) * 1000;
          chico = 0;
          escala = 1e3;
        } else if (ESCALA[t] === 1e6) {
          total += (acc + chico || 1) * 1e6;
          acc = 0;
          chico = 0;
          escala = 1e6;
        } else break;
        vistos++;
        j++;
      }
      out.push(pesos + String(Math.round((total + acc + chico) * 100) / 100));
      i = j;
    }
    return out.join(' ').replace(/ ([,;:.])(?= |$)/g, '$1');
  }
  /** Pesos (con decimales) a centavos enteros. */
  const aCent = (pesos) => Math.round(pesos * 100);

  /* ═══════════ Fechas y períodos ═══════════ */
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const DIAS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const RE_MES = '(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)';
  const nMes = (m) => (m === 'setiembre' ? 9 : MESES.indexOf(m) + 1);
  const p2 = (n) => String(n).padStart(2, '0');
  const iso = (a, m, d) => {
    const s = `${a}-${p2(m)}-${p2(d)}`;
    return N.esFecha(s) ? s : null;
  };
  const diaSemana = (f) => new Date(f + 'T00:00:00Z').getUTCDay();
  const finMes = (a, m) => new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);

  /** Busca una fecha. futuro: las fechas sin año se leen hacia adelante (vencimientos). Devuelve {iso, txt}. */
  function fecha(texto, hoy, futuro) {
    const t = norma(texto);
    const [A, M] = hoy.split('-').map(Number);
    let m;
    const r = (f, txt) => (f ? { iso: f, txt } : null);
    if ((m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t))) return r(iso(+m[1], +m[2], +m[3]), m[0]);
    if ((m = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/.exec(t))) return r(iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]), m[0]);
    if ((m = new RegExp(`\\b(\\d{1,2}|primero)\\s*(?:de\\s+)?${RE_MES}(?:\\s+(?:de |del )?(\\d{4}))?\\b`).exec(t))) {
      const d = m[1] === 'primero' ? 1 : +m[1];
      let a = m[3] ? +m[3] : A;
      const f = iso(a, nMes(m[2]), d);
      if (!f) return null;
      if (!m[3] && futuro && f < hoy) a++;
      if (!m[3] && !futuro && N.diasEntre(hoy, f) > 31) a--;
      return r(iso(a, nMes(m[2]), d), m[0]);
    }
    if ((m = /\b(?:el|del|dia|fecha)\s+(\d{1,2})\/(\d{1,2})\b/.exec(t))) return r(iso(A, +m[2], +m[1]), m[0]);
    if ((m = /\b(antier|anteayer|antes de ayer)\b/.exec(t))) return r(N.sumarDias(hoy, -2), m[0]);
    if ((m = /\bayer\b/.exec(t))) return r(N.sumarDias(hoy, -1), m[0]);
    if ((m = /\bhoy\b/.exec(t))) return r(hoy, m[0]);
    if ((m = /\bpasado manana\b/.exec(t))) return r(N.sumarDias(hoy, 2), m[0]);
    if ((m = /\bmanana\b/.exec(t))) return r(N.sumarDias(hoy, 1), m[0]);
    if ((m = /\bhace (\d+) dias?\b/.exec(t))) return r(N.sumarDias(hoy, -m[1]), m[0]);
    if ((m = /\b(?:en|dentro de) (\d+) dias?\b/.exec(t))) return r(N.sumarDias(hoy, +m[1]), m[0]);
    if ((m = /\b(?:en|dentro de) (\d+|un|una|dos|tres) (mes|meses|ano|anos)\b/.exec(t))) {
      const n = ({ un: 1, una: 1, dos: 2, tres: 3 }[m[1]] || +m[1]) * (m[2].startsWith('a') ? 12 : 1);
      const x = new Date(Date.UTC(A, M - 1 + n, 1));
      const [a, k] = [x.getUTCFullYear(), x.getUTCMonth() + 1];
      return r(iso(a, k, Math.min(+hoy.slice(8), +finMes(a, k).slice(8))), m[0]);
    }
    if ((m = /\b(?:fin|final) de mes\b/.exec(t))) return r(finMes(A, M), m[0]);
    if ((m = /\b(?:el |este |pasado )?(domingo|lunes|martes|miercoles|jueves|viernes|sabado)( pasado)?\b/.exec(t))) {
      const k = DIAS.indexOf(m[1]);
      const h = diaSemana(hoy);
      if (futuro) return r(N.sumarDias(hoy, (k - h + 7) % 7 || 7), m[0]);
      return r(N.sumarDias(hoy, -((h - k + 7) % 7 || (m[2] ? 7 : 0))), m[0]);
    }
    if ((m = /\bel (?:dia )?(\d{1,2})\b(?!\s*(?:%|por|\/|-|\d))/.exec(t))) {
      let f = iso(A, M, +m[1]);
      if (f && !futuro && f > hoy) f = M === 1 ? iso(A - 1, 12, +m[1]) : iso(A, M - 1, +m[1]);
      if (f && futuro && f < hoy) f = M === 12 ? iso(A + 1, 1, +m[1]) : iso(A, M + 1, +m[1]);
      return r(f, m[0]);
    }
    return null;
  }

  /** Una fecha bien escrita que no existe («31 de febrero», «45/13/2026»), o null. */
  function fechaInvalida(texto, hoy) {
    const t = norma(texto);
    let m;
    if ((m = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(t))) return iso(+m[1], +m[2], +m[3]) ? null : m[0];
    if ((m = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/.exec(t) || /\b(\d{1,2})-(\d{1,2})-(20\d{2})\b/.exec(t))) return iso(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]) ? null : m[0];
    if ((m = new RegExp(`\\b(\\d{1,2})\\s*(?:de\\s+)?${RE_MES}(?:\\s+(?:de |del )?(\\d{4}))?\\b`).exec(t))) return iso(m[3] ? +m[3] : nMes(m[2]) === 2 && +m[1] === 29 ? 2028 : +hoy.slice(0, 4), nMes(m[2]), +m[1]) ? null : m[0];
    return null;
  }

  /** Busca un período: {desde, hasta, nombre, txt} o null. */
  function periodo(texto, hoy, adelante) {
    const t = norma(texto);
    const [A, M] = hoy.split('-').map(Number);
    const mes = (a, m, txt) => ({ desde: iso(a, m, 1), hasta: finMes(a, m), nombre: `${MESES[m - 1]} de ${a}`, txt });
    const anio = (a, txt) => ({ desde: `${a}-01-01`, hasta: `${a}-12-31`, nombre: `${a}`, txt });
    let m;
    if ((m = /\b(?:del?|desde(?: el)?|entre(?: el)?)\s+(.{1,30}?)\s+(?:al?|hasta(?: el)?|y(?: el)?)\s+(.{3,30})$/.exec(t)) || (m = /\b(?:del?|desde(?: el)?|entre(?: el)?)\s+(\S+(?: de \w+(?: de \d{4})?)?)\s+(?:al?|hasta(?: el)?|y(?: el)?)\s+(\S+(?: de \w+(?: de \d{4})?)?)/.exec(t))) {
      const b = fecha(/^\d{1,2}\b/.test(m[2]) && !/[a-z/-]/.test(m[2].slice(0, 6)) ? 'el ' + m[2] : m[2], hoy);
      let a = null;
      if (b) {
        const suelto = /^(?:el )?(\d{1,2}|primero)$/.exec(m[1]);
        if (suelto) a = { iso: b.iso.slice(0, 8) + p2(suelto[1] === 'primero' ? 1 : suelto[1]) };
        else a = fecha(m[1], hoy);
      }
      if (a && b && N.esFecha(a.iso)) {
        let [d, h] = [a.iso, b.iso];
        if (d > h) d = iso(+d.slice(0, 4) - 1, +d.slice(5, 7), +d.slice(8)) || d;
        if (d <= h) return { desde: d, hasta: h, nombre: `del ${bonita(d)} al ${bonita(h)}`, txt: m[0] };
      }
      const ma = new RegExp(`^${RE_MES}$`).exec(m[1]);
      const mb = new RegExp(`^${RE_MES}(?: (?:de |del )?(\\d{4}))?`).exec(m[2]);
      if (ma && mb) {
        const y = mb[2] ? +mb[2] : nMes(mb[1]) > M ? A - 1 : A;
        const y0 = nMes(ma[1]) > nMes(mb[1]) ? y - 1 : y;
        return { desde: iso(y0, nMes(ma[1]), 1), hasta: finMes(y, nMes(mb[1])), nombre: `${ma[1]} a ${mb[1]} de ${y}`, txt: m[0] };
      }
    }
    if ((m = /\b(?:este mes|mes actual|del mes|en lo (?:que va|corrido) del mes)\b/.exec(t)) && !/mes pasado|mes anterior/.test(t)) return { ...mes(A, M, m[0]), nombre: 'este mes' };
    if ((m = /\b(?:el )?(?:mes pasado|mes anterior|pasado mes)\b/.exec(t))) return M === 1 ? mes(A - 1, 12, m[0]) : mes(A, M - 1, m[0]);
    if ((m = /\b(?:la )?semana pasada\b/.exec(t))) {
      const l = N.sumarDias(hoy, -((diaSemana(hoy) + 6) % 7) - 7);
      return { desde: l, hasta: N.sumarDias(l, 6), nombre: 'la semana pasada', txt: m[0] };
    }
    if ((m = /\besta semana|semana actual\b/.exec(t))) {
      const l = N.sumarDias(hoy, -((diaSemana(hoy) + 6) % 7));
      return { desde: l, hasta: N.sumarDias(l, 6), nombre: 'esta semana', txt: m[0] };
    }
    if ((m = /\bultim[oa]s (\d+) (dias|semanas|meses)\b/.exec(t))) {
      const n = +m[1];
      let d;
      if (m[2] === 'meses') {
        const x = new Date(Date.UTC(A, M - 1 - n, 1));
        d = iso(x.getUTCFullYear(), x.getUTCMonth() + 1, Math.min(+hoy.slice(8), +finMes(x.getUTCFullYear(), x.getUTCMonth() + 1).slice(8)));
      } else d = N.sumarDias(hoy, -n * (m[2] === 'semanas' ? 7 : 1));
      return { desde: N.sumarDias(d, 1), hasta: hoy, nombre: `los últimos ${n} ${m[2] === 'dias' ? 'días' : m[2]}`, txt: m[0] };
    }
    if ((m = /\b(primer|segundo|tercer|cuarto|ultimo|este) (trimestre|semestre|bimestre)(?: (?:de |del )?(\d{4}))?\b/.exec(t))) {
      const largo = { bimestre: 2, trimestre: 3, semestre: 6 }[m[2]];
      const a = m[3] ? +m[3] : A;
      let k = { primer: 0, segundo: 1, tercer: 2, cuarto: 3 }[m[1]];
      if (k === undefined) k = Math.floor((M - 1) / largo);
      if ((k + 1) * largo <= 12) return { desde: iso(a, k * largo + 1, 1), hasta: finMes(a, (k + 1) * largo), nombre: `${m[1] === 'este' ? 'este' : 'el ' + m[1]} ${m[2]} de ${a}`, txt: m[0] };
    }
    if ((m = /\b(?:el )?(?:ano pasado|ano anterior)\b/.exec(t))) return anio(A - 1, m[0]);
    if ((m = new RegExp(`(?:^|\\b(?:de|en|durante|a|mes de|y|para)\\s+)${RE_MES}(?:\\s+(?:de |del )?(\\d{4}))?\\b`).exec(t)) && !/\d\s*(?:de\s+)?$/.test(t.slice(0, m.index + m[0].indexOf(m[1])))) {
      const k = nMes(m[1]);
      return mes(m[2] ? +m[2] : adelante ? (k < M ? A + 1 : A) : k > M ? A - 1 : A, k, m[0]);
    }
    if ((m = /\b(?:este ano|ano actual|del ano|en lo (?:que va|corrido) del ano|ano corrido)\b/.exec(t))) return { ...anio(A, m[0]), nombre: `este año (${A})` };
    if ((m = /\b(?:en|de|del|durante|ano|y) (20\d{2})\b/.exec(t))) return anio(+m[1], m[0]);
    if ((m = /\b(hoy|ayer|antier|anteayer)\b/.exec(t))) {
      const f = fecha(m[1], hoy).iso;
      return { desde: f, hasta: f, nombre: m[1], txt: m[0] };
    }
    return null;
  }
  const MES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const bonita = (f) => (f ? `${Number(f.slice(8))} ${MES_CORTO[Number(f.slice(5, 7)) - 1]} ${f.slice(0, 4)}` : '—');

  /* ═══════════ Parecido entre palabras ═══════════ */
  function distancia(a, b) {
    if (a === b) return 0;
    const n = b.length;
    let ant2 = null;
    let ant = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const act = [i];
      for (let j = 1; j <= n; j++) {
        act[j] = Math.min(ant[j] + 1, act[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        // letras cambiadas de lugar («fatcura») cuentan como un solo error
        if (ant2 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) act[j] = Math.min(act[j], ant2[j - 2] + 1);
      }
      ant2 = ant;
      ant = act;
    }
    return ant[n];
  }
  function parecido(a, b) {
    if (a === b) return 1;
    if (/\d/.test(a) || /\d/.test(b)) return 0;
    const corto = Math.min(a.length, b.length);
    if (corto >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.9;
    if (corto < 4) return 0;
    const r = 1 - distancia(a, b) / Math.max(a.length, b.length);
    return r >= 0.74 ? r : 0;
  }
  const VACIAS = new Set('de del la el los las para con por y a en al un una o que se lo su mi e'.split(' '));
  const GENERICAS = new Set('sas sa s ltda limitada cia compania y de del la el los las e hijos hermanos hnos constructora construcciones ingenieria ingenieros inversiones grupo colombia colombiana sociedad empresa servicios consorcio union temporal obra proyecto etapa torre edificio conjunto diseno estudios interventoria contrato fase bogota'.split(' '));
  const palabras = (s) => norma(s).replace(/[^a-z0-9ñ]+/g, ' ').split(' ').filter(Boolean);
  const compacta = (s) => norma(s).replace(/[^a-z0-9]/g, '');

  /**
   * Busca en una frase las entidades (clientes, proyectos) de una lista por la parte de su nombre que
   * aparece. Devuelve [{x, s}] de mejor a peor. claves(x) → textos que la identifican exactamente.
   */
  function entidades(frase, lista, nombre, claves, ignorar) {
    const ft = palabras(frase);
    const ftUtil = ft.filter((w) => !ignorar || !ignorar.has(w));
    const plano = ' ' + ft.join(' ') + ' ';
    const out = [];
    for (const x of lista) {
      const cs = (claves ? claves(x) : []).filter(Boolean);
      const porClave = cs.some((c) => {
        const k = palabras(c).join(' ');
        const kc = compacta(c);
        return k.length >= 2 && (plano.includes(' ' + k + ' ') || (/\d/.test(kc) && kc.length >= 3 && ft.includes(kc)));
      });
      if (porClave) {
        out.push({ x, s: 1.2, clave: true });
        continue;
      }
      const nt = palabras(nombre(x)).filter((w) => !VACIAS.has(w));
      if (nt.length && plano.includes(' ' + palabras(nombre(x)).join(' ') + ' ')) {
        out.push({ x, s: 1.1 + nt.length / 100 });
        continue;
      }
      let propias = nt.filter((w) => !GENERICAS.has(w) && w.length >= 3);
      const soloGenericas = !propias.length;
      if (soloGenericas) propias = nt;
      let suma = 0;
      let fuertes = 0;
      for (const w of propias) {
        let mejor = 0;
        for (const q of ftUtil) mejor = Math.max(mejor, parecido(q, w));
        suma += mejor;
        if (mejor >= 0.74 && w.length >= 3) fuertes++;
      }
      if (!fuertes || (soloGenericas && fuertes < propias.length)) continue;
      // las palabras genéricas («constructora») solo desempatan
      const gen = nt.filter((w) => GENERICAS.has(w) && ft.includes(w)).length;
      out.push({ x, s: Math.min(1, (suma / propias.length) * 0.7 + Math.min(3, fuertes) * 0.1 + gen * 0.04) });
    }
    return out.sort((a, b) => b.s - a.s);
  }
  /** El primero, si es claro; si hay varios parecidos, null. */
  function claro(c) {
    if (!c.length) return null;
    if (c.length === 1 || c[0].s - c[1].s >= 0.12) return c[0].x;
    return null;
  }

  return { norma, cifra, numerosATexto, aCent, fecha, fechaInvalida, periodo, bonita, distancia, parecido, palabras, compacta, entidades, claro, MESES, RE_MES, nMes, finMes, VACIAS };
});
