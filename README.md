# sistema-erp

ERP offline-first (PWA) para venta por unidad y por presentación (docena, caja… con unidades de medida configurables; el stock se lleva en unidades): notas de venta A5, catálogo de productos, stock, comisiones, usuarios por rol y tienda pública con pedidos por WhatsApp.

- `app/`: React 19 + Vite + Tailwind v4 + Dexie + Supabase
- Tienda pública en `/`, sistema interno (PWA instalable) en `/admin`

## Entorno local
Desde `app/`: `npm install` (una vez) → `npm run dev`. También `npm test`, `npm run build`, `npm run lint` y `npm run demo` (demostración local completa sin Supabase, en `http://localhost:4300`).

Secretos (`.env.local`, `.env.servidor.local`) fuera del repo; ver `app/.env.example`.

## Puesta en marcha
1. **Supabase**: crear el proyecto y aplicar los esquemas → [`app/supabase/README.md`](app/supabase/README.md). Reglas de la base: [`app/SUPABASE-REGLAS.md`](app/SUPABASE-REGLAS.md).
2. **GitHub**: crear el repo vacío (sin README) y subir:
   ```
   git remote add origin https://github.com/<cuenta>/<repo>.git
   git push -u origin main
   ```
3. **Netlify**: importar el repo (lee `netlify.toml`: base `app`, Node 22) y cargar `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` en las variables del sitio.

## Marca (nombre, colores, logo)
Hoy es neutra («Mi Negocio», azul pizarra, ícono de bolsa). Para personalizarla:
- **Nombre por defecto**: `app/src/lib/marca.js` (lo usan la app, el manifiesto PWA y el `<title>`). En producción también se cambia desde **Ajustes**.
- **Colores**: `app/src/styles/tokens.css` (sistema), `app/src/features/tienda/tienda.css` (tienda pública), `COLOR` en `app/src/lib/excel.js` y `color` en `app/src/lib/marca.js`.
- **Logo**: `app/public/brand/isotipo.svg`, `app/public/favicon.svg` y los íconos PWA de `app/public/icons/`. También se puede subir un logo desde **Ajustes**.
- **Prefijo de la base** (`erp_`): está en los esquemas, los scripts, el código y los tests. Si se cambia, hacerlo en todo el repo de una vez y correr `npm test` antes de aplicar en Supabase.
