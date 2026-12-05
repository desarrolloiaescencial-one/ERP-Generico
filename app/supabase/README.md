# Base de datos (Supabase)

Dos archivos idempotentes (leer [`../SUPABASE-REGLAS.md`](../SUPABASE-REGLAS.md) primero):

- **[`erp_schema.sql`](erp_schema.sql)**: sistema de notas de venta, catálogo, stock y usuarios. Todo lleva el prefijo `erp_`, más la tabla maestra `proyectos`.
- **[`tienda_schema.sql`](tienda_schema.sql)**: tienda pública (prefijo `tienda_`). Es aditivo: no toca nada de `erp_*`. Se aplica **después**, y se vuelve a aplicar cada vez que se aplica `erp_schema.sql`.

| Bloque de `erp_schema.sql` | Qué hace |
|---|---|
| 0 | Tabla maestra `proyectos` |
| 1 | Tipos y tablas `erp_*`, índices, `updated_at` automático |
| 2 | Funciones: miembro/rol, **registrar venta**, **anular venta**, **guardar producto**, **alta de personas**, vista del catálogo público |
| 3 | Storage: bucket `erp_productos` |
| 4 | Permisos por rol (RLS) y privilegios mínimos |
| 5 | Ajustes base (nombre del negocio, tipo de cambio de ejemplo, etc.) |
| 6 | Registro del proyecto en `proyectos` |
| Final | Secciones fechadas: comisiones, contraseña = CI, descuentos, transferencias con comprobante (bucket privado `erp_comprobantes`), venta por unidad |

## Cómo funciona la seguridad
- **Nada de lo delicado se escribe con INSERT/UPDATE directos.** Ventas, anulaciones y cambios de catálogo pasan por funciones que revisan quién es quién.
- **Solo leen los miembros** (perfil activo creado por la administración). Un usuario de Auth sin perfil no ve nada. No hay alta automática de perfiles.
- Cada vendedor ve solo sus ventas; administración y encargadas de tienda y de ventas ven todas.
- `anon` no tiene permisos sobre las tablas: el público solo lee las vistas públicas (sin stock ni costos; el precio, solo si la administración lo activa).
- El CI de cada persona (su contraseña inicial) está en `erp_perfiles_ci`: solo la superadmin lo lee y nadie lo escribe directo.
- La clave de la app es la pública (`anon` / *publishable*). La `service_role` y la contraseña de Postgres **nunca** van en la app ni en el repo.

## Puesta en marcha (proyecto nuevo de Supabase)
1. **Crear el proyecto** en [supabase.com](https://supabase.com) (región cercana a los usuarios, p. ej. São Paulo `sa-east-1`). Guardar la contraseña de la base en un lugar seguro.
2. **Claves** (git ignora ambos archivos; los dos van en `app/`):
   - `.env.local` (la app): `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` (clave *publishable*). Plantilla: `.env.example`.
   - `.env.servidor.local` (solo para configurar desde tu máquina): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (clave *secret*), `DATABASE_URL` (Project Settings → Database → Connection string → **Session pooler**, puerto 5432, contraseña codificada para URL), `SUPABASE_ACCESS_TOKEN` (opcional) y `PG_CA_FILE=supabase/prod-ca-2021.crt`.
3. **Esquema del sistema** (desde `app/`):
   - `node --env-file=.env.servidor.local scripts/aplicar-schema.mjs --inspeccionar` (solo lectura)
   - `node --env-file=.env.servidor.local scripts/aplicar-schema.mjs --dry` (prueba y deshace)
   - `node --env-file=.env.servidor.local scripts/aplicar-schema.mjs` (aplica)
   - `node --env-file=.env.servidor.local scripts/verificar-schema.mjs` (verifica, solo lectura)
   - Alternativa sin Node: SQL Editor → pegar `erp_schema.sql` **completo** → Run.
4. **Esquema de la tienda** (desde `app/`): `node --env-file=.env.servidor.local scripts/aplicar-tienda.mjs` (prueba y revierte) → lo mismo con `--aplicar`. Valida el TLS con el certificado raíz público de Supabase: agregar `PG_CA_FILE=supabase/prod-ca-2021.crt` a `.env.servidor.local`.
5. **Login**: registro libre apagado y confirmación de correo apagada (Authentication → Sign In / Providers).
6. **Primer superadmin** (una sola vez, en el SQL Editor): `select erp_crear_usuario_interno('<usuario>', '<Nombre>', 'superadmin', '<contraseña>');`. El resto del equipo lo da de alta la superadmin desde la pantalla **Usuarios** de la app.
7. **Ingreso**: cada persona entra con su **usuario** (solo el nombre, ej. `alex`) y su **contraseña**. Supabase Auth usa un correo interno `<usuario>@usuarios.erp.internal` (no recibe correos); la app lo arma sola.
8. **Contraseña = CI**: la contraseña de cada persona es su número de CI, **solo los dígitos** (mínimo 6). El alta de la pantalla **Usuarios** lo pide y lo aplica; «Restablecer → Volver a su CI» lo vuelve a dejar así. La superadmin puede usar otra contraseña propia.
9. **Nombre del negocio**: se cambia desde **Ajustes** en la app (queda en `erp_config.negocio`).
10. **Netlify**: cargar solo `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` en las variables del sitio. Nunca la clave secreta.

## Probar sin tocar la nube
- **Pruebas automáticas** (sin Docker): `npm test` (desde `app/`) aplica los esquemas (dos veces) sobre un Postgres real en memoria y comprueba permisos, ventas, anulaciones, catálogo, Storage, alta de usuarios y la sincronización completa de la app.
- **Demostración local** (sin Supabase): `npm run demo` → tienda en `http://localhost:4300` y sistema en `/admin`, con usuarios y productos de ejemplo.
- **Datos de demostración en la base real** (para mostrar el sistema): `node --env-file=.env.servidor.local scripts/cargar-demo.mjs` (prueba y revierte) → con `--aplicar` carga equipo de prueba (contraseña = CI inventado), 12 productos con imagen ilustrativa, stock, 11 ventas y locales/horarios de la tienda. No carga datos bancarios ni teléfonos. Ids fijos: se puede correr de nuevo sin duplicar. `--sin-ventas` carga todo menos las ventas; `--quitar-ventas --aplicar` borra TODAS las ventas y sus movimientos de stock (para limpiar después de cada demostración). **Antes de usar el sistema de verdad**: `--borrar --aplicar` (borra ventas y productos de prueba avisando a los celulares, y da de baja al equipo de prueba).

## Cosas a saber
- El número de nota (`NV-AM-0001`) lo arma cada dispositivo para vender sin internet. Si la misma persona vende desde dos dispositivos sin conexión a la vez, podrían repetirse números (la venta es válida y no se rechaza). Para revisarlo: `select numero, count(*) from erp_ventas group by numero having count(*) > 1;`
- Las iniciales de cada persona son únicas (forman el número de nota).
- Descuentos: solo admin, `enc_tienda` y `enc_ventas` descuentan (al vender o después, con `erp_descontar_venta`). `erp_ventas.total_cent` ya es lo cobrado (subtotal − `descuento_cent`). Queda quién y cuándo en `descuento_por`/`descuento_por_nombre`/`descuento_en`. La comisión no cambia: es fija por unidad.
- Transferencias: los comprobantes van al bucket **privado** `erp_comprobantes` (`<venta_id>/<archivo>`), se ven con enlace firmado y solo los toca quien ve la venta.
- Al reemplazar fotos de un producto, las anteriores quedan en Storage sin usar (no afecta el funcionamiento).
- Quitar un color de un producto lo marca `eliminado` (no se borra): el stock y las ventas históricas lo siguen necesitando.
- **Venta por unidad**: el precio del producto (`erp_productos.precio_usd_cent`) es el de una unidad; cada ítem va con `unidad = 'unidad'` y cantidad entera (lo exige `erp_registrar_venta`). La comisión es un monto fijo en USD por unidad vendida: `erp_config.comision_unidad_usd_cent` (de fábrica 10 = US$ 0,10), editable en **Ajustes → Comisiones**. Una base creada cuando se vendía por docena se actualiza sola al aplicar el esquema (renombra `precio_docena_usd_cent` y borra las vistas públicas, que se recrean: hay que aplicar después `tienda_schema.sql`).
- Un cambio de esquema se sube **antes** de publicar la versión de la app que lo usa.
