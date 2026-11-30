# ARKEN CONTROL

Sistema integral para el control de obra, empaquetado como app para **Android, iOS, Windows y macOS**.

Las cuatro apps usan el mismo programa: [`programa/ARKEN_CONTROL.html`](programa/ARKEN_CONTROL.html). Solo cambia lo que el programa hace distinto dentro de una app: guardado, descargas, impresión y enlaces. Todo funciona sin internet.

> **¿Quiere todas las apps en el PC en un solo programa?** [ARKEN OBRA](obra/README.md) junta ARKEN CONTROL, ARKEN PRECIOS y ARKEN ANALYTICA (y ARKEN BANK cuando esté lista) con una pantalla de inicio y un solo instalador de Windows.

## Descargar las apps

Cada cambio en `main` compila las apps en GitHub Actions:

1. Abra la pestaña **Actions** y elija la última ejecución de «Compilar ARKEN CONTROL» con marca verde.
2. Al final de la página, en **Artifacts**, descargue la de su plataforma (hay que haber iniciado sesión en GitHub).

Cuando se publica una versión con etiqueta (por ejemplo `v1.0.0`), los instaladores también quedan en **Releases**, sin necesidad de iniciar sesión.

| Plataforma | Archivo | Cómo se instala |
|---|---|---|
| Android | `ARKEN-CONTROL-x.y.z-Android.apk` | Ábralo en el teléfono y permita «Instalar apps desconocidas» cuando lo pida. |
| Windows | `ARKEN-CONTROL-x.y.z-Windows.exe` | Ejecútelo. La primera vez, SmartScreen avisa porque la app no está firmada: «Más información» › «Ejecutar de todas formas». |
| macOS | `ARKEN-CONTROL-x.y.z-macOS.dmg` | Arrastre la app a Aplicaciones. La primera vez macOS la bloquea: autorícela en Configuración del Sistema › Privacidad y seguridad › «Abrir igualmente». Sirve para Mac con Apple Silicon e Intel. |
| iOS | `ARKEN-CONTROL-x.y.z-iOS-sin-firma.ipa` | Debe firmarse antes de instalarse. Vea [iPhone y iPad](#iphone-y-ipad). |

Las versiones nuevas se instalan encima de las anteriores y conservan los datos.

## Primer uso: cargar los datos de la empresa

La app arranca vacía, con datos de demostración y el usuario `admin` / `arken`, que obliga a cambiar la contraseña.

Para cargar la información real, use **Restaurar respaldo** en la pantalla de ingreso o **Administración › Datos › Importar respaldo**. Sirven dos tipos de archivo:

- un respaldo `.json` exportado desde ARKEN CONTROL;
- el `ARKEN_CONTROL.html` que usa hoy, con los datos embebidos.

En el celular, pase primero el archivo al teléfono (por ejemplo, por Google Drive, WhatsApp o correo) y luego elíjalo al restaurar.

## Cómo se guardan los datos

- Cada cambio se guarda solo, en el equipo. El botón de la barra superior («Guardar copia») ya no es necesario para guardar: crea un `ARKEN_CONTROL.html` con todos los datos, que se abre en cualquier navegador o se restaura en otro equipo.
- La app guarda además una **copia interna** en un archivo del equipo. Si el sistema llegara a borrar el almacenamiento interno de la app, al abrirla se recupera desde esa copia.
- En Windows y macOS queda también una **copia por día de los últimos 10 días**. Se abren desde **Ayuda › Abrir la carpeta de copias diarias** o desde **Administración › Datos**.
- **Datos entre equipos:** el computador y los celulares pueden compartir los datos solos, cifrados, con **Firebase** (recomendado, desde la 18.2) o con el servicio de Google Drive (Apps Script). Se activa en **Administración › Datos entre equipos**; los pasos de Firebase y las reglas de seguridad están en [`firebase/`](firebase/LEAME.md). Sin activarlo, cada equipo guarda sus propios datos y se pasan con un respaldo.

## Diferencias con el navegador

| En el navegador | En la app |
|---|---|
| Descargar un PDF, Excel o respaldo | **Celular:** los PDF y las imágenes se abren en un visor con «Compartir»; los demás archivos van al menú Compartir (Drive, WhatsApp, correo, Archivos). **Computador:** se guardan donde usted elija. |
| Imprimir | **Celular:** se muestra el PDF del documento; se imprime desde Compartir (en iPhone y iPad, «Imprimir»). **Computador:** el cuadro de impresión de siempre. |
| Vistas previas en ventana nueva | **Celular:** se muestran dentro de la app. **Computador:** en una ventana aparte. |
| Correo y WhatsApp | Se abren en la app de correo y en WhatsApp. |
| «Enlazar el archivo» para guardar sobre el HTML | No hace falta: la app guarda sola. |

La barra de totales se reacomoda en pantallas angostas, porque en el HTML quedaba escondida bajo la barra superior.

## Actualizar el programa

1. Consiga la versión nueva **sin datos**: el bloque `arken-datos` del archivo debe decir `null`. Si la genera Claude, pídale que le quite los datos.
2. En github.com abra la carpeta `programa`, pulse «Add file» › «Upload files» y arrastre el archivo. Debe llamarse exactamente `ARKEN_CONTROL.html` y quedar dentro de `programa/`, no en la raíz del repositorio.
3. Deje marcado «Commit directly to the main branch» y pulse «Commit changes». GitHub Actions compila y prueba las cuatro apps; el resultado se ve en la pestaña «Actions».

> **Importante: este repositorio es público.** Nunca suba un `ARKEN_CONTROL.html` que tenga datos de la empresa. La compilación falla si lo detecta, pero para entonces el archivo ya quedó publicado. Si la versión nueva la genera Claude, pídale que le quite los datos antes de subirla.

Para publicar una versión con instaladores descargables sin iniciar sesión, cree una etiqueta `vX.Y.Z` (por ejemplo `v1.0.1`). Cambie también `"version"` en `package.json`.

## Firma de Android

El APK se firma siempre con la misma clave. Si la firma cambiara, Android obligaría a desinstalar la app, y con ella se borrarían los datos del teléfono.

- La clave está cifrada en [`android/firma/arken.jks.enc`](android/firma/arken.jks.enc).
- Su contraseña va en el secreto **`ARKEN_FIRMA_CLAVE`**: *Settings › Secrets and variables › Actions › New repository secret*. Sin ese secreto, Android se compila para verificarlo, pero no se entrega el APK.
- Guarde esa contraseña también en un lugar seguro, fuera de GitHub. GitHub no deja volver a leer un secreto.

## iPhone y iPad

### Lo recomendado: la app web (PC, iPhone y Android, sin tienda ni firma)

1. Abra **https://aboteroproyectos.github.io/arken/**. En el iPhone, con **Safari**: **Compartir › Agregar a pantalla de inicio**. En Android, con Chrome: **⋮ › Agregar a pantalla principal**. En el PC, con Chrome o Edge: el ícono **Instalar** de la barra de dirección.
2. Abra ARKEN CONTROL desde el ícono nuevo. Funciona a pantalla completa y **sin internet**.
3. Para traer los datos de la empresa, en la pantalla de ingreso use **☁ Unir este equipo** con el código de «Vincular otro equipo» (Firebase), o **Restaurar respaldo**.

**Se actualiza sola.** Cada vez que cambia `programa/ARKEN_CONTROL.html` en `main`, el flujo «Publicar ARKEN CONTROL para iPhone» lo publica. La próxima vez que la app abra con internet descarga la versión nueva; si estaba en uso, muestra un aviso «Actualizar». Los datos del equipo se conservan.

No borre los datos de Safari o Chrome para ese sitio: eso borra también los datos de la app.

Para probarla en un computador: `npm run iphone && node pruebas/iphone.mjs`.

### Otras vías (app nativa)

Apple no permite instalar apps sin firma. Hay tres caminos:

- **Cuenta de Apple Developer** (de pago, anual): permite instalar por TestFlight o publicar en el App Store. Con la cuenta se agrega la firma a la compilación.
- **Un Mac con Xcode:** abra `ios/App/App.xcodeproj`, elija su equipo en «Signing & Capabilities» e instale la app en su propio iPhone. Con un Apple ID gratuito la instalación deja de abrir a los 7 días.
- **El `.ipa` sin firma** que genera la compilación puede firmarse con herramientas de terceros y un Apple ID. Tiene el mismo límite de 7 días.

## Logo

El logo que trae el programa mide 160 × 160 px y los íconos se generan ampliándolo. Para íconos nítidos, guarde el logo en alta resolución (1024 px o más, fondo transparente) como `recursos/logo-original.png` y ejecute `npm run iconos`.

## Estructura

```
programa/ARKEN_CONTROL.html   El programa, sin datos
app/                          Capa de la app: guardado, descargas, visor, impresión, enlaces
herramientas/                 Genera www/ (lo que empaquetan las apps), verifica que no haya datos, íconos
electron/                     App de Windows y macOS
android/  ios/                Proyectos nativos (Capacitor)
recursos/                     Logo, íconos y pantallas de inicio
pruebas/                      Pruebas automáticas (Chromium y app de escritorio)
.github/workflows/            Compilación de las cuatro apps
```

## Para desarrollar

Requisitos: Node.js 22. Para Android se necesita Android Studio, y para iOS, un Mac con Xcode.

```bash
npm ci
npm run preparar           # genera www/ desde programa/ARKEN_CONTROL.html
npm run prueba             # prueba de humo en Chromium
npm run escritorio         # abre la app de escritorio
npm run android            # prepara el proyecto de Android (luego: npx cap open android)
npm run ios                # prepara el proyecto de iOS (luego: npx cap open ios)
npm run dist:windows       # instalador de Windows (en Windows)
npm run dist:mac           # instalador de macOS (en un Mac)
```
