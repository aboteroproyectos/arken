// ARKEN BANK · pruebas de ARKO, el motor de lenguaje del asistente (fuente/nucleo/60-arko.js).
// Comprueba que entiende lo que la gente escribe —con números en palabras, errores de
// escritura y varias cosas en una frase— sin internet ni inteligencia artificial.
import { nucleo, afirmar, igual, terminar } from './comun.mjs';

const { Arko, Demo, Bancos } = nucleo();
const HOY = '2026-12-27';
const ctx = {
  clientes: Demo.clientes(HOY).map((c) => ({ id: c.id, nombre: c.nombre, documento: c.documento })),
  bancos: Bancos.iniciales(HOY).map((b) => ({ id: b.id, nombre: b.nombre })),
  hoy: HOY
};
const E = (t) => Arko.entender(t, ctx);
const dato = (r, k) => { const d = r.datos.find((x) => x.k === k); return d ? d.valor : undefined; };

console.log('Números');
const num = (t) => Arko.resolverNumeros(Arko.fichas(t)).filter((x) => x.num !== undefined).map((x) => x.num);
igual(num('ciento ochenta millones')[0], 180000000, '«ciento ochenta millones»');
igual(num('4 millones y medio')[0], 4500000, '«4 millones y medio»');
igual(num('8 millones 500 mil')[0], 8500000, '«8 millones 500 mil»');
igual(num('$ 180.000.000')[0], 180000000, '«$ 180.000.000»');
igual(num('1,5 millones')[0], 1500000, '«1,5 millones»');
igual(num('dos mil millones')[0], 2000000000, '«dos mil millones»');
igual(num('treinta y cinco años')[0], 35, '«treinta y cinco»');
igual(num('180 M')[0], 180000000, '«180 M»');
igual(num('un millón doscientos mil')[0], 1200000, '«un millón doscientos mil»');
igual(num('una nota').length, 0, '«una nota» no es un número');

console.log('Intenciones');
const casos = [
  ['hola arko', 'saludo'], ['gracias', 'gracias'], ['¿qué puedes hacer?', 'capacidades'], ['quién eres', 'quien'],
  ['crea un cliente asalariado llamado Juan Pérez', 'crear_cliente'], ['nuevo cliente', 'crear_cliente'], ['tengo un cliente nuevo independiente', 'crear_cliente'],
  ['abre a laura', 'abrir_cliente'], ['abre a Laura Gómez', 'abrir_cliente'], ['ábreme la ficha de carlos mejía', 'ir_modulo'],
  ['el ingreso es de 8 millones y medio', 'registrar_dato'], ['su puntaje es 780', 'registrar_dato'], ['nació el 15 de marzo de 1980', 'registrar_dato'],
  ['quiere leasing habitacional', 'registrar_dato'], ['pide 200 millones a 20 años', 'registrar_dato'],
  ['marca a laura como radicado', 'cambiar_estado'], ['ya lo aprobaron', 'cambiar_estado'], ['pásalo a desistido', 'cambiar_estado'],
  ['anota que llamó el martes', 'agregar_nota'], ['nota: pidió cambiar la fecha', 'agregar_nota'],
  ['¿cuál es la mejor opción para laura?', 'mejor_opcion'], ['en qué banco le prestan', 'mejor_opcion'], ['¿qué banco le conviene?', 'mejor_opcion'],
  ['¿es viable en davivienda?', 'viable_banco'], ['y en bancolombia?', 'viable_banco'],
  ['¿qué documentos le faltan?', 'docs_faltantes'], ['qué le falta a laura', 'docs_faltantes'],
  ['qué documentos pide un hipotecario para independiente', 'docs_requeridos'],
  ['¿qué tengo pendiente hoy?', 'resumen'], ['¿cómo va laura?', 'resumen'],
  ['cuánto sería la cuota de 200 millones a 20 años al 12%', 'simular'], ['simula 150 millones', 'simular'],
  ['¿cuánto le prestan a alguien que gana 6 millones?', 'capacidad'],
  ['emite el concepto', 'emitir_concepto'], ['genera el concepto para davivienda', 'emitir_concepto'],
  ['¿qué tasa tiene davivienda para hipotecario?', 'tasa_banco'], ['¿qué banco tiene la mejor tasa en leasing habitacional?', 'tasa_banco'],
  ['muéstrame los clientes radicados', 'listar_clientes'], ['clientes viables en el fna', 'listar_clientes'], ['clientes con documentos vencidos', 'listar_clientes'],
  ['cuántos clientes tengo', 'contar_clientes'], ['¿cuántos están aprobados?', 'contar_clientes'],
  ['elimina a laura', 'eliminar_cliente'], ['deshaz eso', 'deshacer'], ['¿qué hice hoy?', 'historial'], ['haz un respaldo', 'respaldo'],
  ['cargar la demostración', 'demostracion'], ['ir a documentos', 'ir_modulo'], ['abre el simulador', 'ir_modulo'], ['llévame al tablero', 'ir_modulo'],
  ['¿qué es leasing habitacional?', 'explicar'], ['qué significa DSCR', 'explicar'], ['¿cómo emito un concepto?', 'como_hacer'], ['cómo creo un cliente', 'como_hacer'],
  ['sí', 'confirmar'], ['dale', 'confirmar'], ['no', 'negar'], ['cancela', 'negar'], ['cerrar sesión', 'salir'],
  /* Con errores de escritura */
  ['¿es viable en bancolobia?', 'viable_banco'], ['qué documentos le faltn', 'docs_faltantes'], ['simla 200 millones a 20 años', 'simular'],
  ['el ingrso es de 5 millones', 'registrar_dato'],
  /* Revisión 2026-12 */
  ['el codeudor gana 4 millones', 'registrar_dato'], ['no tiene reportes', 'registrar_dato'], ['tiene 45 años', 'registrar_dato'],
  ['elimina la nota', 'borrar_nota'], ['sube la tasa de davivienda hipotecario a 13%', 'actualizar_tasa'],
  ['¿cuál es el salario mínimo?', 'parametros'], ['imprime el concepto', 'imprimir'], ['exporta los clientes a excel', 'imprimir']
];
for (const [t, esperada] of casos) igual(E(t).intencion, esperada, `«${t}» → ${esperada}`);

console.log('Entidades y datos');
let r = E('ingreso 8.500.000, el inmueble vale 350 millones y pide 250 millones a 20 años');
igual(dato(r, 'ingresoMensual'), 8500000, 'reparte el ingreso');
igual(dato(r, 'valorInmueble'), 350000000, 'reparte el valor del inmueble');
igual(dato(r, 'montoSolicitado'), 250000000, 'reparte el monto');
igual(dato(r, 'plazoAnios'), 20, 'reparte el plazo');
r = E('sueldo de cuatro millones doscientos mil');
igual(dato(r, 'ingresoMensual'), 4200000, 'sueldo en palabras');
r = E('fecha de nacimiento 15/03/1980');
igual(dato(r, 'fechaNacimiento'), '1980-03-15', 'fecha dd/mm/aaaa');
r = E('su teléfono es 3001234567 y su correo ana.ruiz@correo.com');
igual(dato(r, 'telefono'), '3001234567', 'teléfono');
igual(dato(r, 'correo'), 'ana.ruiz@correo.com', 'correo');
r = E('crea un cliente independiente llamado María José Rodríguez, cédula 52.123.456, quiere hipotecario por 200 millones');
igual(r.entidades.tipos[0] && r.entidades.tipos[0].clave, 'independiente', 'tipo de cliente');
igual(dato(r, 'producto'), 'hipotecario', 'crédito');
igual(dato(r, 'documento'), '52.123.456', 'cédula');
igual(Arko.nombreLibre(r.texto), 'María José Rodríguez', 'nombre del cliente nuevo');
igual(Arko.nombreLibre('nueva empresa Constructora Andina SAS'), 'Constructora Andina SAS', 'razón social');
r = E('no tiene reportes negativos');
igual(dato(r, 'reportesNegativos'), false, '«no tiene reportes» = No');
r = E('tiene licencia de construcción');
igual(dato(r, 'licenciaVigente'), true, '«tiene licencia» = Sí');
r = E('es viable en caja social');
igual(r.entidades.bancos[0] && r.entidades.bancos[0].clave, 'bco_cajasocial', 'banco de varias palabras');
r = E('abre a carlos');
igual(r.entidades.clientes[0] && r.entidades.clientes[0].id, 'cli_demo_carlos', 'cliente por su primer nombre');
r = E('busca el 1020304050');
afirmar(!r.entidades.clientes.length || r.entidades.clientes[0].porDocumento, 'un número largo solo es cliente si es su documento');
const doc = ctx.clientes.find((c) => c.documento);
if (doc) { r = E('abre al ' + doc.documento); igual(r.entidades.clientes[0] && r.entidades.clientes[0].id, doc.id, 'cliente por su documento'); }
r = E('cuánto pagaría con 180 millones a 15 años al 11,5 %');
igual(r.entidades.porcentajes[0] && r.entidades.porcentajes[0].v, 11.5, 'tasa con coma decimal');
igual(r.entidades.plazos[0] && r.entidades.plazos[0].v, 15, 'plazo');
r = E('anota que traerá el extracto el lunes');
igual(r.notaTexto, 'traerá el extracto el lunes', 'texto de la nota');
igual((Arko.parecidos('abre a laurra', ctx.clientes)[0] || {}).id, 'cli_demo_laura', '«laurra» sugiere a Laura');
afirmar(!E('el lunes llamó a cargos').entidades.clientes.length, 'una palabra parecida a un nombre no abre a otro cliente');

console.log('Datos de la revisión 2026-12');
r = E('el codeudor gana 4 millones');
igual(dato(r, 'ingresoCodeudor'), 4000000, '«el codeudor gana» va al ingreso del codeudor, no al del titular');
igual(dato(r, 'ingresoMensual'), undefined, 'y no toca el ingreso del titular');
r = E('tiene 45 años');
afirmar(r.datos.some((d) => d.k === 'edad' && d.valor === 45), '«tiene 45 años» es la edad, no el plazo');
igual(dato(r, 'plazoAnios'), undefined, 'y no cambia el plazo');
r = E('nació en 1980');
afirmar(r.datos.some((d) => d.k === 'fechaNacimiento' && d.soloAnio === 1980), '«nació en 1980» se toma como año de nacimiento');
r = E('la cuota inicial es de 80 millones');
igual(dato(r, 'cuotaInicial'), 80000000, 'cuota inicial');
r = E('pide el 70% del valor');
afirmar(r.datos.some((d) => d.k === 'montoSolicitado' && d.pctDelValor === 70), '«pide el 70 %» es un porcentaje del valor del inmueble');

console.log('Ayuda');
const I = Arko.indice([{ id: 'a', titulo: 'Emitir el concepto de viabilidad', texto: 'Abra Análisis y concepto y pulse Emitir concepto.' }, { id: 'b', titulo: 'Crear un usuario', texto: 'En Administración cree el usuario.' }]);
igual((Arko.consultar(I, '¿cómo emito un concepto?')[0] || {}).doc && Arko.consultar(I, '¿cómo emito un concepto?')[0].doc.id, 'a', 'busca en la ayuda con otra conjugación');

terminar('ARKO');
