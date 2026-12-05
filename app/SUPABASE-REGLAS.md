# SUPABASE — Cómo funciona la base de este proyecto

> **LEER ANTES DE TOCAR CUALQUIER COSA DE BASE DE DATOS.** Aplica a personas y a IAs.

---

## Qué tenés que saber en 30 segundos

| | |
|---|---|
| Identificador / prefijo | `erp` |
| Tablas, funciones, vistas y tipos | `erp_*` (sistema de notas) y `tienda_*` (tienda pública) |
| Buckets de Storage | `erp_productos` (fotos, lectura pública) y `erp_comprobantes` (comprobantes de transferencia, privado) |
| Archivos de esquema | `supabase/erp_schema.sql` (primero) y `supabase/tienda_schema.sql` (después) |
| Instancia | Proyecto de Supabase **propio** del negocio. Puesta en marcha: [`supabase/README.md`](supabase/README.md) |

---

## Las 5 reglas que no se rompen

1. **Un solo archivo SQL por módulo. Nunca migrations sueltas.** Todo cambio de base se agrega al **final** de `supabase/erp_schema.sql` (o `tienda_schema.sql`), como sección nueva con fecha.
2. **El archivo se puede correr dos veces sin romper nada** (`create table if not exists`, `create or replace function`, `drop policy if exists` antes de cada `create policy`, `on conflict` en cada `insert`). Las pruebas automáticas lo corren dos veces a propósito.
3. **Nada se toca desde el dashboard de Supabase.** Si un cambio no está en el `.sql`, no existe. La subida es manual (SQL Editor, archivo COMPLETO) o con el runner con transacción.
4. **El prefijo va en TODO.** La única tabla sin prefijo es `proyectos` (registro central): no se borra, no se renombra.
5. **Al terminar un hito se actualiza el registro:** el bloque final `insert into proyectos … on conflict do update` (lista real de tablas, `link_github`, `link_web`, `estado`).

---

## Modo de acceso: ABIERTO-AUTENTICADO endurecido

El sistema es un **PWA que funciona sin internet** y habla directo con Supabase con la sesión de cada persona (no hay servidor intermedio). Por eso:

1. **`anon` no tiene ninguna política ni permiso** sobre las tablas `erp_*`: la clave pública (viaja en el navegador) **no abre nada**, salvo las vistas públicas del catálogo y la tienda (sin stock, sin costos, sin ventas; el precio solo si la administración lo activa).
2. **Solo leen los miembros:** hace falta un perfil activo en `erp_perfiles`, creado por la superadmin (pantalla **Usuarios**, o `erp_crear_usuario_interno` / `erp_configurar_usuario` desde el SQL Editor). Un usuario de Auth sin perfil ve y hace **cero** cosas. **No hay trigger sobre `auth.users`**.
3. **Lo delicado no se escribe con INSERT/UPDATE directos:** ventas, anulaciones, descuentos y catálogo pasan por funciones `erp_*` (`SECURITY DEFINER`) que revisan rol, titularidad y totales.
4. Cada vendedor ve solo sus ventas; administración y encargadas de tienda y de ventas ven todas.
5. La `service_role` jamás va en la app (solo la clave pública, en `.env.local` ignorado por git).

Para pasar a **CERRADO estricto** haría falta un backend intermedio (Edge Functions con `service_role`) y reescribir la sincronización.

---

## Cómo se sube un cambio

1. Editar `supabase/erp_schema.sql` (sección nueva **al final**, con fecha).
2. Correr las pruebas: `npm test` (desde `app/`). Aplican el archivo, dos veces, sobre un Postgres real en memoria y verifican permisos y sincronización.
3. Subir: Supabase → SQL Editor → New query → pegar el archivo **COMPLETO** → Run. O el runner `scripts/aplicar-schema.mjs` (manda el archivo completo en **una transacción** por el Session pooler 5432; con `--dry` hace todo y deshace).
4. La tienda (`tienda_schema.sql`) se aplica con `scripts/aplicar-tienda.mjs`: por defecto prueba y revierte, compara la estructura de `erp_*` antes y después, y solo con `--aplicar` confirma.

---

## Credenciales

**Nunca en el repo.** En la app solo van la URL y la clave pública, en `app/.env.local`. La contraseña de Postgres, la `service_role` y el access token van en `app/.env.servidor.local` (también ignorado por git) y **nunca** en una variable `VITE_*`.

---

## Estado actual de este proyecto

| | |
|---|---|
| Estado | `en_desarrollo` — proyecto Supabase `ERP-GENERICO` (ref `qeixaocnhxnbeywosyus`, us-east-2) |
| Tablas | `erp_perfiles`, `erp_perfiles_ci` (CI de cada persona: solo la superadmin lo lee; no se sincroniza a los celulares), `erp_categorias`, `erp_productos`, `erp_producto_colores`, `erp_producto_fotos`, `erp_ventas`, `erp_venta_items`, `erp_movimientos_stock`, `erp_config`, `erp_limpiezas` · tienda: `tienda_config`, `tienda_oculto` |
| Vistas | `erp_catalogo_publico`, `tienda_catalogo_publico`, `tienda_ajustes_publicos`, `tienda_vendedores_publicos` |
| Funciones principales | `erp_registrar_venta`, `erp_anular_venta`, `erp_descontar_venta`, `erp_completar_transferencia`, `erp_guardar_producto`, `erp_eliminar_productos`, `erp_borrar_ventas`, `erp_previsualizar_limpieza`, `erp_crear_usuario`, `erp_editar_usuario`, `erp_cambiar_clave`, `erp_guardar_ci`, `erp_ver_ci`, `erp_es_miembro`, `erp_es_rol`, `erp_rol_actual` |
| GitHub | https://github.com/desarrolloiaescencial-one/ERP-Generico |
| Web | https://erp-generico.netlify.app (tienda en `/`, sistema en `/admin`) |

*Si algo de acá quedó desactualizado respecto del `.sql`, el `.sql` manda — y hay que corregir este archivo.*
