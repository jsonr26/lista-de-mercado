# Lista de mercado

App web instalable (PWA) para hacer el mercado: lista mensual por semanas, planificador de mes, sustitución de ítems, historial de precios, tiendas por ubicación y escáner de códigos de barras. Funciona sin conexión.

**Este repositorio solo contiene el código.** Tu plan, tus listas, precios y compras no están aquí: viven en tu teléfono .

## Instalar en iPhone
1. Abre la dirección de la app en **Safari**.
2. Compartir → **Añadir a pantalla de inicio**.
3. Abre la app desde el ícono (así la cámara y la ubicación funcionan bien y los datos no se borran).

## Primer uso
1. Pestaña **Plan** → *Importar plan (.json)* con tu archivo de plan (esquema `mercado-plan-v1`: semanas con combinaciones, `proteins`, y opcionalmente `recipes` con cantidades por receta).
2. Ajusta el hogar (personas y pesos), elige el mes y semanas, y pulsa **Generar lista del mes**.
3. También puedes importar una lista ya hecha con *Importar lista mensual (.json)*.

## Actualizar la app
`git push` a `main` y GitHub Pages publica solo. En el teléfono aparece "Hay una nueva versión → Actualizar".
Al cambiar archivos sube la versión en `sw.js` (`VERSION`) y `js/app.js` (`APP_VERSION`), y agrega los archivos nuevos a `SHELL` en `sw.js`.

## Dónde se guardan los datos
Solo en el teléfono (IndexedDB de la app instalada). No hay sincronización en la nube.

## Copias de seguridad
*Ajustes → Exportar archivo* (se guarda en Archivos de iPhone: iCloud, Drive u OneDrive). Opcional: copia a un repo **privado** de GitHub con token *fine-grained* de permiso *Contents*.

## Escáner
Usa [ZXing](https://github.com/zxing-js/library) (copiado en `lib/`) y consulta Open Food Facts; si no encuentra el código, escribes el nombre una vez y queda guardado.
