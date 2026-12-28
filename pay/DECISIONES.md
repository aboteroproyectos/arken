# ARKEN PAY · decisiones

Cada decisión con su porqué. Las normas citadas son las vigentes al 28 de diciembre de 2026; el contador debe revisar cada año los parámetros (UVT, tarifas y bases), que están en **Configuración** y no en el código.

## 1. Alcance: registrar, no emitir

ARKEN PAY no transmite a la DIAN. La factura electrónica la expide el proveedor tecnológico (Res. DIAN 000165 de 2023, Anexo técnico 1.9). Duplicar esa función obligaría a habilitarse como facturador o proveedor ante la DIAN, y el riesgo de emitir dos veces la misma venta sería alto. ARKEN PAY toma lo que el proveedor ya emitió: el XML (AttachedDocument, que trae la factura y la respuesta de validación de la DIAN) o los datos a mano.

## 2. Nada se borra: bitácora de eventos encadenada

Todo cambio es un evento (`factura.registrada`, `recaudo.registrado`, `nota.registrada`…) que se agrega al final de una bitácora; el estado se reconstruye aplicando los eventos en orden. Cada evento lleva el hash SHA-256 del anterior, así que alterar o quitar uno rompe la cadena y se detecta (Bitácora › Verificar integridad).

- Es lo que exige la contabilidad: los documentos soporte se conservan (art. 46 Ley 962 de 2005; art. 632 E.T.), una factura solo se corrige con nota crédito o débito referida a su CUFE, y los registros no se tachan ni se borran. Un registro mal digitado se **anula** (`factura.registro_anulado`): sale de las cuentas, sigue visible y libera el número y el CUFE para registrarlo bien.
- **Reglas nuevas, datos viejos intactos.** Desde la versión 0.3 cada evento lleva `esquema: 2` y se valida con las reglas estrictas (orden del RADIAN, empresa del pago, fechas, doble control). Los eventos anteriores se leen con las reglas con que se registraron. Por eso todos los equipos deben actualizarse a la vez.
- Da auditoría completa: quién hizo qué y cuándo.
- En la nube, la tabla tiene disparadores que impiden `UPDATE`, `DELETE` y `TRUNCATE`, y solo se escribe con la función `arken_pay_agregar_evento`.

## 3. Varios usuarios sin perder registros

Dos personas pueden registrar al mismo tiempo. La función de la base toma un candado, comprueba que el evento sea el número siguiente y que enlace con el hash del último; si otro escribió primero, responde `ARKEN_PAY_CONFLICTO` y la app relee y reintenta, validando otra vez las reglas sobre el estado actualizado. Así no se puede, por ejemplo, aplicar dos pagos que juntos superen el saldo de una factura.

La conexión a la nube es una sola cuenta de Supabase por empresa; los usuarios, roles y contraseñas de ARKEN PAY viven en la propia bitácora (PBKDF2-SHA256, 210.000 iteraciones). En la app de escritorio, el inicio de sesión, los permisos y las reglas los aplica el proceso principal (`arken-pay-guardian.js`), no la pantalla: la interfaz solo puede pedir. **Límite conocido de la fase 1:** alguien con la contraseña de la conexión y conocimientos técnicos podría escribir en la base por fuera de la app. La base comprueba el orden y el encadenamiento, y cada equipo aparta y avisa los registros que no cumplen las reglas o que cambiaron después de leídos, pero la base no los rechaza. La fase 2 puede mover la validación a una función del servidor (Supabase Edge Function) que ejecute el mismo núcleo.

## 4. Dinero en centavos enteros

Todos los valores se guardan como enteros en centavos y las tarifas en partes por millón; los redondeos usan aritmética entera (mitad hacia arriba). Las retenciones se redondean al peso, como en los formularios de la DIAN. Ningún cálculo usa decimales de punto flotante.

## 5. Impuestos y retenciones

| Concepto | Regla | Fuente |
|---|---|---|
| IVA | Por ítem: 19 %, 5 %, exento o excluido. En contratos de construcción con AIU, la base del IVA es la utilidad (Decreto 1372 de 1992, art. 3, compilado en el DUR 1625 de 2016); se digita en «Base IVA» del ítem. | E.T. arts. 420, 468, 468-1 |
| Retención en la fuente | Según el concepto del proyecto o de la empresa, si el cliente es agente de retención y la base llega al mínimo en UVT. Se usa la tarifa y la base que regían **en la fecha de la factura**: con el Decreto 572, 2 UVT en servicios y 10 UVT en compras y construcción; sin él, 4 y 27 UVT. El decreto rige desde el 1-jun-2025, estuvo suspendido del 8-may al 30-jun-2026 y rige otra vez desde el 1-jul-2026. Servicios en general: 4 % (declarante) y 6 % (no declarante). | Decreto 572 de 2025; DUR 1625 de 2016; Concepto DIAN 17683 de 2026 |
| Régimen simple | A la empresa en régimen simple no se le calcula retención en la fuente ni ReteICA; el ReteIVA sí. | E.T. arts. 911 y 437-2 num. 9 |
| ReteIVA | 15 % del IVA, si el cliente es agente retenedor de IVA. La tarifa se puede cambiar desde una fecha. | E.T. art. 437-1 |
| ReteICA | Tarifa de la actividad (CIIU) en el municipio, en por mil, si el cliente es agente retenedor de ICA. Manda el municipio del proyecto, con la tarifa y base registradas en Configuración para esa fecha; la tarifa general de la empresa solo se usa en su propio municipio. | Acuerdos municipales |
| UVT | 2025: $49.799 (Res. DIAN 000193 de 2024). 2026: $52.374 (Res. DIAN 000238 de 2025). | E.T. art. 868 |

Las retenciones que se calculan al registrar la factura son **esperadas**; las que cuentan son las que el cliente realmente practica, registradas con el pago. Cada retención queda pendiente hasta recibir su certificado, porque sin él no se puede descontar en la declaración (art. 381 E.T.).

## 6. Saldos y estados

Saldo = total + notas débito − notas crédito − pagos − retenciones − anticipos aplicados. La **retención de garantía** de un proyecto se descuenta del saldo exigible y se cuenta en cartera desde su fecha de liberación; una factura cuyo saldo es solo la garantía aparece como «Solo garantía pendiente». Una nota crédito con concepto 2 anula la factura: se reversan sus retenciones, el anticipo amortizado vuelve a estar disponible y lo pagado queda como saldo a favor. Los eventos se registran en el orden que exige el RADIAN y la aceptación tácita, solo 3 días hábiles después del recibo. Los eventos RADIAN (030 acuse, 031 reclamo, 032 recibo, 033 aceptación expresa, 034 aceptación tácita) se registran porque la aceptación convierte la factura en título valor (Ley 1231 de 2008; Decreto 1154 de 2020).

## 7. Control interno

- Roles separados: quien registra facturas no registra pagos, y el administrador no registra ninguno de los dos.
- Roles incompatibles en una sola persona exigen una excepción escrita por el administrador.
- Doble control: quien registró una factura o un pago no puede aprobar su anulación, reclasificación o reversión.
- Pago repetido: mismo cliente, valor, fecha y cuenta no entra sin confirmarlo o sin una referencia distinta.
- Empresas separadas: un pago solo cubre facturas de la empresa que lo recibió.
- Bloqueo a los 15 minutos sin uso y al bloquear Windows.
- Períodos cerrados: con un mes cerrado no se registran ni reversan movimientos con fecha de ese mes.
- Control de numeración: compara lo registrado con el rango de cada resolución y muestra los números que faltan.

## 8. Recuperación de la contraseña

El administrador recibe un código de recuperación de unos 124 bits al crear la instalación; la bitácora guarda solo su huella PBKDF2. Con él restablece su contraseña (evento `usuario.clave_recuperada`), y el código se reemplaza por uno nuevo en el mismo evento. El programa verifica el código antes de escribir (ver §3). En «Solo este equipo» se puede además archivar la bitácora y empezar de cero: es equivalente a renombrar el archivo a mano, así que no abre un acceso nuevo, y no se pierde nada.

## 9. Datos personales

Los contactos de los clientes son datos personales (Ley 1581 de 2012). La ficha del cliente tiene la casilla de autorización; la base en la nube solo la leen los usuarios autenticados del proyecto y el registro público de cuentas queda desactivado (paso 3 de la guía).

## 10. Tecnología

La misma de ARKEN PRECIOS: Electron, con la interfaz aislada (`contextIsolation`, `sandbox`, sin Node en la página, política de seguridad de contenido) y un puente mínimo (`window.arkenPay`). La contraseña de la conexión se cifra con el sistema operativo (`safeStorage`, DPAPI en Windows). El núcleo no tiene dependencias y se prueba solo, en la interfaz y en la app de escritorio.

## 11. ARKO, el asistente

- **Sin internet ni IA.** Entiende con reglas, vocabulario y búsqueda aproximada escritos en el programa (`nucleo/arko*.js`). No hay modelo, ni descarga, ni consulta a terceros. Lo que no entiende lo dice y ofrece opciones; no inventa cifras. Si en la frase hay un nombre o una palabra que no conoce, pregunta antes de contestar, para no dar el total general como si fuera la respuesta.
- **Nunca registra sin confirmación.** Reúne los datos, los aplica sobre una copia del estado para que el núcleo los valide, muestra el resumen y espera el «sí».
- **No es otra puerta de entrada.** Emite los mismos eventos que las pantallas, por el mismo camino y con los permisos del usuario. Cada evento lleva `via: 'arko'` y la bitácora muestra «vía ARKO».
- **Fuera de su alcance:** usuarios, roles y contraseñas, y cualquier forma de borrar.
- **Sin micrófono.** El reconocimiento de voz de Chromium envía el audio a un servicio en internet, lo que contradice el primer punto.
- **Mismo personaje de ARKEN CONTROL.** Comparte la imagen y los principios, pero el motor es propio de ARKEN PAY.

## 12. Copias y restauración

La copia se hace sola al registrar (máximo una cada 10 minutos) y al cerrar, e incluye los soportes. Restaurar tiene dos pasos: primero se revisa la cadena de la copia y se muestra qué trae; solo entonces se confirma. La bitácora que había queda archivada, no se borra.

## 13. Lo que falta decidir fuera del programa

- **Firma del instalador:** sin un certificado de firma de código, Windows muestra el aviso de SmartScreen.
- **Actualización automática:** exige publicar las versiones en un lugar que los equipos puedan consultar.
- **UVT 2027:** al 28 de diciembre de 2026 la DIAN solo publicó el proyecto de resolución ($55.673). No se carga hasta que sea definitiva; el Tablero lo recuerda con un botón para registrarla.
