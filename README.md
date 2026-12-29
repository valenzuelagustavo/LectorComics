# Lector de comics web (prueba)

Se pega un link público de Google Drive y se lee el CBR o CBZ sin bajarlo entero.

- **Abrir:** doble clic en `abrir-prueba.cmd`, o `npm run dev` y entrar a http://localhost:5180
- **Publicar:** cada cambio en `main` se publica solo en https://valenzuelagustavo.github.io/LectorComics/
  Es una página estática (`npm run build` la deja en `dist`), así que sirve cualquier otro alojamiento.
- **Pruebas:** `npm test` (usa WinRAR y 7-Zip). Con `CBR_REAL=<ruta>` prueba además un archivo propio.
- **Medir sin Drive:** `node pruebas/drive-simulado.mjs <carpeta>` y `npm run dev` con
  `VITE_DRIVE_API=http://localhost:5181/drive/v3/files`.

## Clave de API

Drive sólo entrega archivos públicos a una página web si el pedido lleva una clave de API. Se carga en
«Clave de Google» (queda en ese navegador) o se incluye al publicar con el secreto de Actions
`VITE_GOOGLE_API_KEY`; en la PC, con esa variable en `.env.local`.
Una clave publicada la puede ver cualquiera: hay que limitarla a la API de Drive y a
`https://valenzuelagustavo.github.io/*` (sin la subcarpeta: el navegador sólo le manda a Google el dominio).

## Cómo funciona

- `ByteSource` es «leer del byte A al B». Drive es una implementación; otra nube sería otra.
- Un RAR no tiene índice: hay que saltar de página en página, con un pedido por página. Se hace de a uno,
  mientras se lee, y queda guardado en el navegador. No conviene paralelizarlo: Google lo bloquea como
  tráfico automático (pasó con 16 pedidos a la vez, después de repetir varias veces la prueba).
- Cada página se baja sola y se descomprime como un RAR de un único archivo (`node-unrar-js`, en un worker).
- Los filtros usan el mismo shader y los mismos nombres de ajustes que el programa de Windows
  (`src/filters`). Se guardan por comic, en el navegador.
- Marcadores y notas (`src/marks`) quedan en el navegador, una clave de `localStorage` por comic. Llevan id
  único y fecha UTC, como en Windows, para poder unirlos. «Copia completa» e «Importar copia» los pasan a otro
  dispositivo; un borrado no viaja en la copia.

## Límites

- RAR sólido, 7z, con contraseña o en varias partes: avisa y no abre.
- Armar el índice de 678 páginas usa unos 680 pedidos y tarda unos minutos; hasta entonces sólo se puede
  saltar a las páginas ya encontradas. Un comic común, de 30 páginas, tarda unos 10 segundos.
