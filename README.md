# Lista de mercado

App web instalable (PWA) para hacer el mercado: lista mensual por semanas, planificador de mes, sustitución de ítems, historial de precios, tiendas por ubicación y escáner de códigos de barras. Funciona sin conexión.

**Este repositorio solo contiene el código.** Tu plan, tus listas, precios y compras no están aquí: viven en tu teléfono y, si lo conectas, en tu OneDrive.

## Instalar en iPhone
1. Abre la dirección de la app en **Safari**.
2. Compartir → **Añadir a pantalla de inicio**.
3. Abre la app desde el ícono (así la cámara y la ubicación funcionan bien y los datos no se borran).

## Primer uso
1. Pestaña **Plan** → *Importar plan (.json)* con tu archivo de plan (esquema `mercado-plan-v1`).
2. Ajusta el hogar (personas y pesos), elige el mes y semanas, y pulsa **Generar lista del mes**.
3. También puedes importar una lista ya hecha con *Importar lista mensual (.json)*.

## Actualizar la app
`git push` a `main` y GitHub Pages publica solo. En el teléfono aparece "Hay una nueva versión → Actualizar".
Al cambiar archivos sube la versión en `sw.js` (`VERSION`) y `js/app.js` (`APP_VERSION`), y agrega los archivos nuevos a `SHELL` en `sw.js`.

## Guardar datos en OneDrive (automático)
La app guarda un único archivo `mercado.json` en la carpeta privada de la app dentro de tu OneDrive (Apps). Para conectarlo:
1. Entra a <https://entra.microsoft.com> → *Identidad → Registros de aplicaciones → Nuevo registro*.
2. Nombre: `Lista de mercado`. Tipos de cuenta: *cuentas de cualquier directorio y cuentas personales de Microsoft* (o solo personales).
3. URI de redirección: plataforma **Aplicación de página única (SPA)** y la dirección exacta de la app, por ejemplo `https://jsonr26.github.io/lista-de-mercado/`.
4. Registrar. Copia el **Id. de aplicación (cliente)**.
5. En la app: *Ajustes → OneDrive* → pega el ID, elige el tipo de cuenta → *Conectar OneDrive* → acepta el permiso (solo accede a su carpeta, `Files.ReadWrite.AppFolder`).

Notas: el inicio de sesión de una web app dura unas 24 h; si pasa más tiempo, la app pide *Reconectar* con un toque. Si ya usas otro teléfono, al abrir la app te ofrece cargar la copia más reciente.

## Otras copias de seguridad
*Ajustes → Exportar archivo* (se guarda en Archivos de iPhone: iCloud, Drive u OneDrive). Opcional: copia a un repo **privado** de GitHub con token *fine-grained* de permiso *Contents*.

## Escáner
Usa [ZXing](https://github.com/zxing-js/library) (copiado en `lib/`) y consulta Open Food Facts; si no encuentra el código, escribes el nombre una vez y queda guardado.
