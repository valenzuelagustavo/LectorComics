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
- Un RAR no tiene índice: hay que saltar de página en página. Se arranca desde 16 lugares a la vez, y
  mientras tanto ya se puede leer desde el principio. El índice queda guardado en el navegador.
- Cada página se baja sola y se descomprime como un RAR de un único archivo (`node-unrar-js`, en un worker).
- Los filtros usan el mismo shader y los mismos nombres de ajustes que el programa de Windows
  (`src/filters`). Se guardan por comic, en el navegador.

## Límites

- RAR sólido, 7z, con contraseña o en varias partes: avisa y no abre.
- Armar el índice de 678 páginas usa unos 740 pedidos. Google cobra 200 unidades de cupo por descarga y da
  1.000.000 por minuto por proyecto: unos 6 comics así *nuevos* por minuto entre todos los usuarios.
  Con mucha gente conviene compartir los índices ya armados.
