-- ═══════════════════════════════════════════════════════════════════════
-- ERP — Notas de venta y catálogo · Esquema Supabase
-- Identificador (prefijo de todo lo que crea este archivo): erp
-- Instancia: proyecto de Supabase propio del negocio (ver supabase/README.md y SUPABASE-REGLAS.md).
--
-- ARCHIVO ÚNICO — regla fija de la skill `supabase-automatizacion-skill`:
--   · TODO cambio de base (tablas, columnas, políticas, índices) se agrega DIRECTO en este
--     archivo, como sección nueva al final, con comentario de fecha.
--   · NUNCA se crea un migration_*.sql aparte. NUNCA se toca la estructura desde el dashboard.
--   · Es siempre seguro correrlo ENTERO de punta a punta, las veces que haga falta
--     (todo usa IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS / ON CONFLICT).
--   · Solo agrega objetos con prefijo `erp_` (más la tabla maestra `proyectos`): no toca nada de
--     los otros proyectos que viven en la misma instancia.
--
-- Ejecutar en: Supabase Dashboard → SQL Editor → New query → pegar TODO el archivo → Run.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
-- BLOQUE 0 · TABLA MAESTRA `proyectos` (idéntica en el archivo de todos los proyectos)
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists proyectos (
  id            uuid primary key default gen_random_uuid(),
  identificador text not null unique,
  nombre        text not null,
  descripcion   text not null default '',
  tablas        jsonb not null default '[]'::jsonb,
  link_github   text not null default '',
  link_web      text not null default '',
  estado        text not null default 'en_desarrollo',
  fecha_alta    timestamptz not null default now(),
  actualizado   timestamptz not null default now()
);

comment on table  proyectos is 'Registro central de los proyectos hospedados en esta instancia de Supabase. Cada identificador es el prefijo de las tablas de ese proyecto.';
comment on column proyectos.identificador is 'Slug corto en minusculas. Prefija TODAS las tablas y buckets del proyecto.';
comment on column proyectos.tablas is 'Array JSON con los nombres reales de las tablas y buckets del proyecto. Se actualiza al cerrar cada hito.';

create index if not exists idx_proyectos_identificador on proyectos(identificador);
create index if not exists idx_proyectos_estado        on proyectos(estado);

create or replace function set_actualizado()
returns trigger language plpgsql as $$
begin
  new.actualizado = now();
  return new;
end;
$$;

drop trigger if exists trg_proyectos_actualizado on proyectos;
create trigger trg_proyectos_actualizado
  before update on proyectos
  for each row execute function set_actualizado();

alter table proyectos enable row level security;


-- ═══════════════════════════════════════════════════════════════════════
-- BLOQUE 1 · TIPOS Y TABLAS DE ERP (todo con prefijo `erp_`)
-- ═══════════════════════════════════════════════════════════════════════

do $$
begin
  if not exists (select 1 from pg_type where typname = 'erp_rol_usuario') then
    create type erp_rol_usuario as enum ('admin', 'vendedor', 'enc_tienda', 'enc_ventas', 'enc_deposito', 'superadmin');
  end if;
  if not exists (select 1 from pg_type where typname = 'erp_moneda') then
    create type erp_moneda as enum ('usd', 'ars', 'bs');
  end if;
  if not exists (select 1 from pg_type where typname = 'erp_metodo_pago') then
    create type erp_metodo_pago as enum ('efectivo', 'transferencia');
  end if;
  if not exists (select 1 from pg_type where typname = 'erp_tipo_movimiento') then
    create type erp_tipo_movimiento as enum ('entrada', 'salida', 'venta', 'anulacion', 'ajuste', 'saldo');
  end if;
  if not exists (select 1 from pg_type where typname = 'erp_estado_venta') then
    create type erp_estado_venta as enum ('activa', 'anulada');
  end if;
  if not exists (select 1 from pg_type where typname = 'erp_unidad_venta') then
    create type erp_unidad_venta as enum ('docena', 'unidad');
  end if;
end $$;

-- Valores agregados después (bases ya creadas): superadmin (gestión de usuarios y limpieza) y saldo (resumen de historial).
alter type erp_rol_usuario add value if not exists 'superadmin';
alter type erp_tipo_movimiento add value if not exists 'saldo';

-- `updated_at` lo pone el servidor: la app descarga "lo cambiado desde la última vez" con ese campo.
create or replace function erp_tocar_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

-- Personas del sistema. El id es el del usuario de Supabase Auth. SOLO existe perfil si la administración lo creó
-- (erp_configurar_usuario): un usuario de Auth sin perfil (registro suelto u otro proyecto en la misma instancia) NO entra.
create table if not exists erp_perfiles (
  id uuid primary key references auth.users (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  -- Únicas: forman el número de nota (NV-<iniciales>-0001). Si dos personas compartieran iniciales, sus números se pisarían.
  iniciales text not null unique check (length(iniciales) between 1 and 4),
  rol erp_rol_usuario not null,
  telefono text,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);
-- Cada colaborador ingresa con su nombre de usuario (solo el nombre, ej. "alex"). Supabase Auth necesita un correo:
-- se usa uno interno derivado del usuario (ver erp_email_de_usuario). Único entre los perfiles que lo tienen.
alter table erp_perfiles add column if not exists usuario text;
-- Bases de la versión anterior (ingreso con CI): el CI pasa a ser el usuario y la columna se quita.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'erp_perfiles' and column_name = 'ci') then
    execute 'update erp_perfiles set usuario = lower(ci) where usuario is null and ci is not null';
    execute 'drop index if exists erp_perfiles_ci_uq';
    execute 'alter table erp_perfiles drop column ci';
  end if;
end $$;
create unique index if not exists erp_perfiles_usuario_uq on erp_perfiles (usuario) where usuario is not null;

create table if not exists erp_categorias (
  id uuid primary key,
  nombre text not null unique check (length(trim(nombre)) > 0),
  orden integer not null default 0,
  updated_at timestamptz not null default clock_timestamp()
);

create table if not exists erp_productos (
  id uuid primary key,
  codigo text not null unique check (length(trim(codigo)) > 0),
  nombre text not null check (length(trim(nombre)) > 0),
  categoria_id uuid references erp_categorias (id),
  descripcion text not null default '',
  precio_usd_cent integer not null check (precio_usd_cent >= 0),
  nuevo boolean not null default false,
  activo boolean not null default true,
  creado_en timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);

-- Precio de UNA unidad en centavos de USD. En una base creada cuando se vendía por docena la columna se llamaba
-- precio_docena_usd_cent: se renombra una sola vez. Las vistas que la exponían se vuelven a crear más abajo
-- (erp_catalogo_publico) y en tienda_schema.sql (tienda_catalogo_publico), que hay que volver a aplicar después.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'erp_productos' and column_name = 'precio_docena_usd_cent') then
    drop view if exists tienda_catalogo_publico;
    drop view if exists erp_catalogo_publico;
    alter table erp_productos rename column precio_docena_usd_cent to precio_usd_cent;
  end if;
end $$;

-- Unidades de medida (2026-12-07; el resto del cambio está en "CAMBIOS POSTERIORES"). Van acá porque la vista
-- erp_catalogo_publico (bloque 2) las lee. El stock y las ventas se cuentan SIEMPRE en la unidad base ("unidad",
-- equivalencia 1, enteros); las demás valen N unidades (docena = 12, caja = 24): vender 2 docenas descuenta 24.
-- La unidad base no se edita ni se borra. Borrar = `eliminado` (los dispositivos se enteran).
create table if not exists erp_unidades_medida (
  id uuid primary key,
  nombre text not null check (length(trim(nombre)) > 0),
  equivalencia integer not null check (equivalencia >= 1),
  eliminado boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);
create unique index if not exists erp_unidades_medida_nombre_uq on erp_unidades_medida (lower(nombre)) where not eliminado;
insert into erp_unidades_medida (id, nombre, equivalencia) values ('00000000-0000-4000-8000-000000000001', 'unidad', 1)
on conflict (id) do update set nombre = 'unidad', equivalencia = 1, eliminado = false;

-- Presentaciones EXTRA de un producto (docena, caja…). La unidad suelta siempre se vende, al precio del producto
-- (precio_usd_cent): no se guarda acá. precio_usd_cent de la presentación: null = calculado (equivalencia × precio por
-- unidad del producto; si cambia el precio por unidad, cambia solo); un número = precio propio de la presentación, fijo.
create table if not exists erp_producto_presentaciones (
  id uuid primary key,
  producto_id uuid not null references erp_productos (id) on delete cascade,
  unidad_medida_id uuid not null references erp_unidades_medida (id),
  precio_usd_cent integer check (precio_usd_cent >= 0),
  orden integer not null default 0,
  updated_at timestamptz not null default clock_timestamp(),
  unique (producto_id, unidad_medida_id)
);

-- Un color nunca se borra de verdad (el stock y las ventas apuntan a él): se marca `eliminado`.
create table if not exists erp_producto_colores (
  id uuid primary key,
  producto_id uuid not null references erp_productos (id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  hex text not null default '#cccccc',
  orden integer not null default 0,
  eliminado boolean not null default false,
  updated_at timestamptz not null default clock_timestamp()
);

-- `ruta`: dirección pública de la foto en el bucket erp_productos (o una ruta dentro del bucket).
create table if not exists erp_producto_fotos (
  id uuid primary key,
  producto_id uuid not null references erp_productos (id) on delete cascade,
  orden integer not null default 0,
  ruta text not null,
  updated_at timestamptz not null default clock_timestamp()
);

-- Las ventas se anulan; solo se borran con la limpieza del superadmin (erp_borrar_ventas). El número lo arma cada dispositivo (NV-<iniciales>-<correlativo>) para poder vender sin internet.
create table if not exists erp_ventas (
  id uuid primary key,
  numero text not null,
  vendedor_id uuid not null references erp_perfiles (id),
  vendedor_nombre text not null default '',
  moneda erp_moneda not null,
  tipo_cambio numeric(14, 4) not null check (tipo_cambio > 0),
  metodo_pago erp_metodo_pago not null,
  cliente_nombre text not null default '',
  cliente_telefono text not null default '',
  cliente_email text not null default '',
  cliente_direccion text not null default '',
  metodo_entrega text check (metodo_entrega in ('personal', 'tienda', 'domicilio', 'envio')),
  retira_nombre text not null default '',
  total_cent bigint not null check (total_cent >= 0),
  estado erp_estado_venta not null default 'activa',
  anulada_en timestamptz,
  anulacion_motivo text,
  creada_en timestamptz not null,
  updated_at timestamptz not null default clock_timestamp()
);

-- Datos del cliente y entrega agregados después: en una base ya creada se suman sin tocar lo existente.
alter table erp_ventas add column if not exists cliente_email text not null default '';
alter table erp_ventas add column if not exists cliente_direccion text not null default '';
alter table erp_ventas add column if not exists metodo_entrega text check (metodo_entrega in ('personal', 'tienda', 'domicilio', 'envio'));
alter table erp_ventas add column if not exists retira_nombre text not null default '';

-- Copia de código, nombre y color al momento de la venta: la nota no cambia si el producto se edita después.
create table if not exists erp_venta_items (
  id uuid primary key,
  venta_id uuid not null references erp_ventas (id) on delete cascade,
  producto_id uuid not null references erp_productos (id),
  color_id uuid not null references erp_producto_colores (id),
  codigo text not null,
  nombre text not null,
  color_nombre text not null,
  cantidad numeric(8, 1) not null check (cantidad > 0 and cantidad = trunc(cantidad)),
  unidad erp_unidad_venta not null default 'unidad',
  unidades integer not null check (unidades > 0),
  precio_cent bigint not null check (precio_cent >= 0),
  subtotal_cent bigint not null check (subtotal_cent >= 0)
);

-- En una base ya creada la cantidad pasa de entero a numérico (compatibilidad con bases viejas; se vende por unidad entera).
alter table erp_venta_items alter column cantidad type numeric(8, 1);

-- El stock no es un número guardado: es la suma de movimientos (dos dispositivos que venden lo mismo se suman bien).
create table if not exists erp_movimientos_stock (
  id uuid primary key,
  producto_id uuid not null references erp_productos (id),
  color_id uuid not null references erp_producto_colores (id),
  tipo erp_tipo_movimiento not null,
  delta integer not null check (delta <> 0),
  motivo text not null default '',
  usuario_id uuid references erp_perfiles (id),
  venta_id uuid references erp_ventas (id),
  creado_en timestamptz not null,
  updated_at timestamptz not null default clock_timestamp()
);

create table if not exists erp_config (
  clave text primary key,
  valor jsonb not null,
  updated_at timestamptz not null default clock_timestamp()
);

-- Índices
create index if not exists idx_erp_productos_updated on erp_productos (updated_at);
create index if not exists idx_erp_colores_producto on erp_producto_colores (producto_id);
create index if not exists idx_erp_fotos_producto on erp_producto_fotos (producto_id);
create index if not exists idx_erp_ventas_vendedor_fecha on erp_ventas (vendedor_id, creada_en desc);
create index if not exists idx_erp_ventas_updated on erp_ventas (updated_at);
create index if not exists idx_erp_ventas_numero on erp_ventas (numero);
create index if not exists idx_erp_items_venta on erp_venta_items (venta_id);
create index if not exists idx_erp_mov_producto on erp_movimientos_stock (producto_id);
create index if not exists idx_erp_mov_color on erp_movimientos_stock (color_id);
create index if not exists idx_erp_mov_updated on erp_movimientos_stock (updated_at);
create index if not exists idx_erp_mov_venta on erp_movimientos_stock (venta_id);

-- updated_at automático
drop trigger if exists trg_erp_perfiles_upd on erp_perfiles;
create trigger trg_erp_perfiles_upd before update on erp_perfiles for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_categorias_upd on erp_categorias;
create trigger trg_erp_categorias_upd before update on erp_categorias for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_productos_upd on erp_productos;
create trigger trg_erp_productos_upd before update on erp_productos for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_colores_upd on erp_producto_colores;
create trigger trg_erp_colores_upd before update on erp_producto_colores for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_fotos_upd on erp_producto_fotos;
create trigger trg_erp_fotos_upd before update on erp_producto_fotos for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_ventas_upd on erp_ventas;
create trigger trg_erp_ventas_upd before update on erp_ventas for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_mov_upd on erp_movimientos_stock;
create trigger trg_erp_mov_upd before update on erp_movimientos_stock for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_config_upd on erp_config;
create trigger trg_erp_config_upd before update on erp_config for each row execute function erp_tocar_updated_at();

-- Cambiar colores o fotos "toca" al producto, para que la descarga incremental lo incluya.
create or replace function erp_tocar_producto() returns trigger language plpgsql as $$
begin
  update erp_productos set updated_at = clock_timestamp() where id = coalesce(new.producto_id, old.producto_id);
  return coalesce(new, old);
end $$;
drop trigger if exists trg_erp_colores_toca on erp_producto_colores;
create trigger trg_erp_colores_toca after insert or update or delete on erp_producto_colores for each row execute function erp_tocar_producto();
drop trigger if exists trg_erp_fotos_toca on erp_producto_fotos;
create trigger trg_erp_fotos_toca after insert or update or delete on erp_producto_fotos for each row execute function erp_tocar_producto();


-- ═══════════════════════════════════════════════════════════════════════
-- BLOQUE 2 · FUNCIONES (rol del usuario, ventas, anulaciones, productos, alta de personas, catálogo público)
-- ═══════════════════════════════════════════════════════════════════════

-- ¿La persona que consulta es parte del equipo? Un usuario de Auth sin perfil activo no ve nada.
create or replace function erp_es_miembro() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from erp_perfiles where id = auth.uid() and activo)
$$;

create or replace function erp_rol_actual() returns erp_rol_usuario
language sql stable security definer set search_path = public as $$
  select rol from erp_perfiles where id = auth.uid() and activo
$$;

create or replace function erp_es_rol(variadic roles erp_rol_usuario[]) returns boolean
language sql stable security definer set search_path = public as $$
  -- El superadmin puede todo lo que puede la administración, más lo suyo (usuarios, limpieza).
  select coalesce(erp_rol_actual() = any (roles) or (erp_rol_actual() = 'superadmin' and 'admin' = any (roles)), false)
$$;

-- Alta/edición de una persona del equipo. La ejecuta quien administra el proyecto desde el SQL Editor (o un script con la clave
-- de servicio). NADIE desde la app puede llamarla. NO hay trigger automático sobre auth.users: así ningún
-- usuario de Auth creado por otra vía se convierte solo en vendedor.
create or replace function erp_configurar_usuario(
  p_email text,
  p_rol erp_rol_usuario,
  p_nombre text,
  p_iniciales text,
  p_telefono text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    raise exception 'No existe un usuario con el correo %. Crealo primero en Authentication → Users.', p_email using errcode = '02000';
  end if;

  insert into erp_perfiles (id, nombre, iniciales, rol, telefono, activo)
  values (v_id, trim(p_nombre), upper(trim(p_iniciales)), p_rol, nullif(trim(coalesce(p_telefono, '')), ''), true)
  on conflict (id) do update
    set nombre = excluded.nombre, iniciales = excluded.iniciales, rol = excluded.rol,
        telefono = coalesce(excluded.telefono, erp_perfiles.telefono), activo = true;
  return v_id;
end $$;

-- ── Gestión de usuarios (desde la app, SOLO el superadmin) ─────────────────────────────────────────────────────
-- Supabase Auth identifica por correo; el colaborador usa su nombre de usuario (ej. "alex").
-- Correo interno = "<usuario>@usuarios.erp.internal" (dominio reservado, no recibe correos). La app arma el mismo correo.
-- plpgsql: los cuerpos se validan al ejecutar (en las pruebas locales no existe el esquema completo de Auth).
-- Versión anterior (ingreso con CI): sus funciones se quitan; las de alta/edición cambian el nombre de un parámetro,
-- y Postgres no deja renombrarlo con "create or replace": se borran y se vuelven a crear (los permisos se dan más abajo).
drop function if exists erp_email_de_ci(text);
drop function if exists erp_validar_ci(text);
drop function if exists erp_crear_usuario_interno(text, text, erp_rol_usuario, text, text);
drop function if exists erp_crear_usuario(text, text, erp_rol_usuario, text, text);
drop function if exists erp_editar_usuario(uuid, text, text, erp_rol_usuario, text, boolean);

-- Usuario normalizado: minúsculas, sin espacios ni acentos ("María" → "maria").
create or replace function erp_normalizar_usuario(p_usuario text) returns text
language sql immutable as $$
  select translate(lower(regexp_replace(coalesce(p_usuario, ''), '\s', '', 'g')), 'áéíóúüñàèìòù', 'aeiouunaeiou')
$$;

create or replace function erp_email_de_usuario(p_usuario text) returns text
language sql immutable as $$
  select erp_normalizar_usuario(p_usuario) || '@usuarios.erp.internal'
$$;

create or replace function erp_validar_usuario(p_usuario text) returns text
language plpgsql immutable as $$
declare v text := erp_normalizar_usuario(p_usuario);
begin
  if v !~ '^[a-z0-9._-]{3,30}$' then
    raise exception 'El usuario lleva entre 3 y 30 letras o números (sin espacios ni acentos). Ej.: alex' using errcode = '22023';
  end if;
  return v;
end $$;

-- Iniciales únicas (forman el número de nota): si ya existen, se agrega un número (AM, AM2, AM3…).
create or replace function erp_iniciales_libres(p_nombre text, p_excepto uuid default null) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_base text;
  v text;
  n int := 2;
begin
  select upper(string_agg(left(w, 1), '')) into v_base
    from (select w from regexp_split_to_table(trim(p_nombre), '\s+') w where w <> '' limit 2) x;
  v_base := coalesce(nullif(v_base, ''), 'X');
  v := v_base;
  while exists (select 1 from erp_perfiles where iniciales = v and id is distinct from p_excepto) loop
    v := left(v_base, 3) || n;
    n := n + 1;
  end loop;
  return v;
end $$;

-- Alta interna (sin control de permisos): la usan erp_crear_usuario y la puesta en marcha (primer superadmin, desde el SQL Editor).
create or replace function erp_crear_usuario_interno(p_usuario text, p_nombre text, p_rol erp_rol_usuario, p_clave text, p_telefono text default null)
returns uuid
language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_usuario text := erp_validar_usuario(p_usuario);
  v_email text := erp_email_de_usuario(v_usuario);
  v_id uuid := gen_random_uuid();
begin
  if length(trim(coalesce(p_nombre, ''))) = 0 then
    raise exception 'Ingresá el nombre' using errcode = '22023';
  end if;
  if length(coalesce(p_clave, '')) < 6 then
    raise exception 'La contraseña debe tener al menos 6 caracteres' using errcode = '22023';
  end if;
  if exists (select 1 from erp_perfiles where usuario = v_usuario) or exists (select 1 from auth.users where lower(email) = v_email) then
    raise exception 'El usuario “%” ya existe. Elegí otro.', v_usuario using errcode = '23505';
  end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                          confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
          crypt(p_clave, gen_salt('bf')), now(),
          '{"provider":"email","providers":["email"]}', jsonb_build_object('nombre', trim(p_nombre)), now(), now(),
          '', '', '', '');
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (v_id::text, v_id, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());

  insert into erp_perfiles (id, nombre, iniciales, rol, telefono, activo, usuario)
  values (v_id, trim(p_nombre), erp_iniciales_libres(p_nombre), p_rol, nullif(trim(coalesce(p_telefono, '')), ''), true, v_usuario);
  return v_id;
end $$;

create or replace function erp_crear_usuario(p_usuario text, p_nombre text, p_rol erp_rol_usuario, p_clave text, p_telefono text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  return erp_crear_usuario_interno(p_usuario, p_nombre, p_rol, p_clave, p_telefono);
end $$;

-- Editar datos, usuario, rol y estado. Nunca queda el sistema sin un superadmin activo; nadie se da de baja a sí mismo.
create or replace function erp_editar_usuario(p_id uuid, p_usuario text, p_nombre text, p_rol erp_rol_usuario, p_telefono text, p_activo boolean)
returns void
language plpgsql security definer set search_path = public, auth as $$
declare
  v_usuario text := erp_validar_usuario(p_usuario);
  v_actual erp_perfiles;
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  select * into v_actual from erp_perfiles where id = p_id;
  if not found then
    raise exception 'Ese usuario ya no existe' using errcode = '02000';
  end if;
  if length(trim(coalesce(p_nombre, ''))) = 0 then
    raise exception 'Ingresá el nombre' using errcode = '22023';
  end if;
  if p_id = auth.uid() and not p_activo then
    raise exception 'No podés darte de baja a vos mismo/a' using errcode = '22023';
  end if;
  if v_actual.rol = 'superadmin' and v_actual.activo and (p_rol <> 'superadmin' or not p_activo)
     and not exists (select 1 from erp_perfiles where rol = 'superadmin' and activo and id <> p_id) then
    raise exception 'Tiene que quedar al menos un superadmin activo' using errcode = '22023';
  end if;
  if exists (select 1 from erp_perfiles where usuario = v_usuario and id <> p_id) then
    raise exception 'El usuario “%” ya existe. Elegí otro.', v_usuario using errcode = '23505';
  end if;

  update erp_perfiles
     set nombre = trim(p_nombre), rol = p_rol, telefono = nullif(trim(coalesce(p_telefono, '')), ''), activo = p_activo, usuario = v_usuario,
         iniciales = case when trim(p_nombre) = v_actual.nombre then iniciales else erp_iniciales_libres(p_nombre, p_id) end
   where id = p_id;
  if v_actual.usuario is distinct from v_usuario then
    update auth.users set email = erp_email_de_usuario(v_usuario), updated_at = now() where id = p_id;
    update auth.identities set identity_data = identity_data || jsonb_build_object('email', erp_email_de_usuario(v_usuario)), updated_at = now()
     where user_id = p_id and provider = 'email';
  end if;
end $$;

create or replace function erp_cambiar_clave(p_id uuid, p_clave text) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  if length(coalesce(p_clave, '')) < 6 then
    raise exception 'La contraseña debe tener al menos 6 caracteres' using errcode = '22023';
  end if;
  update auth.users set encrypted_password = crypt(p_clave, gen_salt('bf')), updated_at = now() where id = p_id;
  if not found then
    raise exception 'Ese usuario ya no existe' using errcode = '02000';
  end if;
end $$;

-- Registrar una venta. La app la manda desde el dispositivo (a veces horas después de hacerla, por la mala conexión):
--  · idempotente (reenviar la misma venta no la duplica) · todo o nada (venta + ítems + descuento de stock)
--  · el servidor revisa permiso, titularidad y que el total coincida con los ítems.
-- p = { id, numero, vendedor_id, vendedor_nombre, moneda, tipo_cambio, metodo_pago, cliente_nombre, cliente_telefono, cliente_email, cliente_direccion, metodo_entrega, retira_nombre,
--       total_cent, creada_en, items: [ { id, producto_id, color_id, codigo, nombre, color_nombre, cantidad, unidad, unidades,
--       precio_cent, subtotal_cent } ], movimientos: [ { id, producto_id, color_id, delta, motivo, creado_en } ] }
create or replace function erp_registrar_venta(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_vendedor uuid := (p ->> 'vendedor_id')::uuid;
  v_calculado bigint;
  v_item jsonb;
  v_mov jsonb;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '28000';
  end if;
  if not erp_es_rol('admin', 'vendedor', 'enc_tienda', 'enc_ventas') then
    raise exception 'Tu rol no puede registrar ventas' using errcode = '42501';
  end if;
  if v_vendedor <> auth.uid() and not erp_es_rol('admin') then
    raise exception 'La venta debe quedar a nombre de quien la registra' using errcode = '42501';
  end if;
  if exists (select 1 from erp_ventas where id = v_id) then
    return v_id;
  end if;
  if coalesce(jsonb_array_length(p -> 'items'), 0) = 0 then
    raise exception 'La venta no tiene productos' using errcode = '22023';
  end if;

  select coalesce(sum(round((i ->> 'cantidad')::numeric * (i ->> 'precio_cent')::bigint)), 0)
    into v_calculado from jsonb_array_elements(p -> 'items') i;
  if v_calculado <> (p ->> 'total_cent')::bigint then
    raise exception 'El total (%) no coincide con la suma de los productos (%)', p ->> 'total_cent', v_calculado using errcode = '22023';
  end if;

  insert into erp_ventas (id, numero, vendedor_id, vendedor_nombre, moneda, tipo_cambio, metodo_pago, cliente_nombre, cliente_telefono,
                           cliente_email, cliente_direccion, metodo_entrega, retira_nombre, total_cent, creada_en)
  values (v_id, p ->> 'numero', v_vendedor, coalesce(p ->> 'vendedor_nombre', ''), (p ->> 'moneda')::erp_moneda, (p ->> 'tipo_cambio')::numeric,
          (p ->> 'metodo_pago')::erp_metodo_pago, coalesce(p ->> 'cliente_nombre', ''), coalesce(p ->> 'cliente_telefono', ''),
          coalesce(p ->> 'cliente_email', ''), coalesce(p ->> 'cliente_direccion', ''), nullif(p ->> 'metodo_entrega', ''), coalesce(p ->> 'retira_nombre', ''),
          (p ->> 'total_cent')::bigint, (p ->> 'creada_en')::timestamptz);

  -- Un dispositivo sin señal pudo vender un producto que mientras tanto se eliminó: el ítem queda con la copia
  -- (código, nombre, color) y sin vínculo, y no se descuenta stock de algo que ya no existe.
  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    insert into erp_venta_items (id, venta_id, producto_id, color_id, codigo, nombre, color_nombre, cantidad, unidad, unidades, precio_cent, subtotal_cent)
    values ((v_item ->> 'id')::uuid, v_id,
            (select id from erp_productos where id = (v_item ->> 'producto_id')::uuid),
            (select id from erp_producto_colores where id = (v_item ->> 'color_id')::uuid), v_item ->> 'codigo', v_item ->> 'nombre',
            v_item ->> 'color_nombre', (v_item ->> 'cantidad')::numeric, (v_item ->> 'unidad')::erp_unidad_venta, (v_item ->> 'unidades')::int,
            (v_item ->> 'precio_cent')::bigint, (v_item ->> 'subtotal_cent')::bigint);
  end loop;

  -- Los movimientos conservan el id que les puso el dispositivo: así, al descargar, no se cuentan dos veces.
  for v_mov in select * from jsonb_array_elements(coalesce(p -> 'movimientos', '[]'::jsonb)) loop
    if (v_mov ->> 'delta')::int >= 0 then
      raise exception 'Un movimiento de venta debe restar stock' using errcode = '22023';
    end if;
    continue when not exists (select 1 from erp_productos where id = (v_mov ->> 'producto_id')::uuid);
    insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, motivo, usuario_id, venta_id, creado_en)
    values ((v_mov ->> 'id')::uuid, (v_mov ->> 'producto_id')::uuid, (select id from erp_producto_colores where id = (v_mov ->> 'color_id')::uuid), 'venta', (v_mov ->> 'delta')::int,
            coalesce(v_mov ->> 'motivo', ''), v_vendedor, v_id, (v_mov ->> 'creado_en')::timestamptz);
  end loop;

  return v_id;
end $$;

-- Anular una venta (administración y encargadas de tienda y de ventas). Idempotente. p = { id, motivo, anulada_en, movimientos: [ {id, producto_id, color_id, delta, motivo, creado_en} ] }
create or replace function erp_anular_venta(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_mov jsonb;
begin
  if not erp_es_rol('admin', 'enc_tienda', 'enc_ventas') then
    raise exception 'Solo la administración o las encargadas de tienda y de ventas pueden anular ventas' using errcode = '42501';
  end if;
  if coalesce(trim(p ->> 'motivo'), '') = '' then
    raise exception 'Falta el motivo de la anulación' using errcode = '22023';
  end if;
  if not exists (select 1 from erp_ventas where id = v_id) then
    raise exception 'La venta no existe' using errcode = '02000';
  end if;
  if (select estado from erp_ventas where id = v_id) = 'anulada' then
    return v_id;
  end if;

  update erp_ventas
     set estado = 'anulada', anulada_en = coalesce((p ->> 'anulada_en')::timestamptz, now()), anulacion_motivo = p ->> 'motivo'
   where id = v_id;

  for v_mov in select * from jsonb_array_elements(coalesce(p -> 'movimientos', '[]'::jsonb)) loop
    if (v_mov ->> 'delta')::int <= 0 then
      raise exception 'Un movimiento de anulación debe sumar stock' using errcode = '22023';
    end if;
    continue when not exists (select 1 from erp_productos where id = (v_mov ->> 'producto_id')::uuid);
    insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, motivo, usuario_id, venta_id, creado_en)
    values ((v_mov ->> 'id')::uuid, (v_mov ->> 'producto_id')::uuid, (select id from erp_producto_colores where id = (v_mov ->> 'color_id')::uuid), 'anulacion', (v_mov ->> 'delta')::int,
            coalesce(v_mov ->> 'motivo', ''), auth.uid(), v_id, (v_mov ->> 'creado_en')::timestamptz)
    on conflict (id) do nothing;
  end loop;
  return v_id;
end $$;

-- Crear o editar un producto con sus colores y fotos (administración y encargada de depósito). Idempotente.
-- Los colores que ya no vienen en la lista se marcan `eliminado` (no se borran). Las fotos se reemplazan por completo.
-- p = { id, codigo, nombre, categoria: { id, nombre, orden }, descripcion, precio_usd_cent, nuevo, activo,
--       colores: [ { id, nombre, hex, orden } ], fotos: [ { id, orden, ruta } ] }
create or replace function erp_guardar_producto(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_cat uuid;
  v_color jsonb;
  v_foto jsonb;
begin
  if not erp_es_rol('admin', 'enc_deposito') then
    raise exception 'Tu rol no puede modificar el catálogo' using errcode = '42501';
  end if;
  -- Un producto eliminado no revive porque un dispositivo sin señal mande una edición vieja.
  if exists (select 1 from erp_limpiezas where tipo = 'productos' and v_id = any (ids)) then
    return v_id;
  end if;
  -- Un producto tiene un solo color (o ninguno); el stock es del producto.
  if jsonb_array_length(coalesce(p -> 'colores', '[]'::jsonb)) > 1 then
    raise exception 'Un producto tiene un solo color' using errcode = '22023';
  end if;

  if p -> 'categoria' is not null and p -> 'categoria' <> 'null'::jsonb then
    insert into erp_categorias (id, nombre, orden)
    values ((p -> 'categoria' ->> 'id')::uuid, p -> 'categoria' ->> 'nombre', coalesce((p -> 'categoria' ->> 'orden')::int, 0))
    on conflict (id) do update set nombre = excluded.nombre, orden = excluded.orden
    returning id into v_cat;
  end if;

  insert into erp_productos (id, codigo, nombre, categoria_id, descripcion, precio_usd_cent, nuevo, activo)
  values (v_id, p ->> 'codigo', p ->> 'nombre', v_cat, coalesce(p ->> 'descripcion', ''), (p ->> 'precio_usd_cent')::int,
          coalesce((p ->> 'nuevo')::boolean, false), coalesce((p ->> 'activo')::boolean, true))
  on conflict (id) do update set codigo = excluded.codigo, nombre = excluded.nombre, categoria_id = excluded.categoria_id,
    descripcion = excluded.descripcion, precio_usd_cent = excluded.precio_usd_cent, nuevo = excluded.nuevo, activo = excluded.activo;

  update erp_producto_colores set eliminado = true
   where producto_id = v_id
     and id not in (select (c ->> 'id')::uuid from jsonb_array_elements(coalesce(p -> 'colores', '[]'::jsonb)) c);
  for v_color in select * from jsonb_array_elements(coalesce(p -> 'colores', '[]'::jsonb)) loop
    insert into erp_producto_colores (id, producto_id, nombre, hex, orden, eliminado)
    values ((v_color ->> 'id')::uuid, v_id, v_color ->> 'nombre', coalesce(v_color ->> 'hex', '#cccccc'), coalesce((v_color ->> 'orden')::int, 0), false)
    on conflict (id) do update set nombre = excluded.nombre, hex = excluded.hex, orden = excluded.orden, eliminado = false;
  end loop;

  delete from erp_producto_fotos where producto_id = v_id;
  for v_foto in select * from jsonb_array_elements(coalesce(p -> 'fotos', '[]'::jsonb)) loop
    insert into erp_producto_fotos (id, producto_id, orden, ruta)
    values ((v_foto ->> 'id')::uuid, v_id, coalesce((v_foto ->> 'orden')::int, 0), v_foto ->> 'ruta');
  end loop;
  return v_id;
end $$;

-- Uso de almacenamiento del plan (para el aviso al superadmin): tamaño de la base y de las fotos del bucket.
-- plpgsql: el cuerpo se valida al ejecutar (en entornos sin el esquema `storage` la creación no falla).
-- Solo el superadmin la ve (es quien recibe el aviso).
create or replace function erp_uso_almacenamiento() returns jsonb
language plpgsql stable security definer set search_path = public, storage as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Sin permiso para ver el almacenamiento' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'datos_bytes', pg_database_size(current_database()),
    'fotos_bytes', coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects where bucket_id = 'erp_productos'), 0)
  );
end $$;

-- Catálogo para clientas (sin login): solo lo que puede verse. Sin stock, sin costos, sin datos internos.
-- El precio sale únicamente si la administración activó "mostrar precios" en la configuración.
create or replace view erp_catalogo_publico as
select
  p.id,
  p.codigo,
  p.nombre,
  c.nombre as categoria,
  p.descripcion,
  p.nuevo,
  case when coalesce((select valor = 'true'::jsonb from erp_config where clave = 'mostrar_precios_publico'), false)
       then p.precio_usd_cent end as precio_usd_cent,
  coalesce((select jsonb_agg(jsonb_build_object('nombre', pc.nombre, 'hex', pc.hex) order by pc.orden)
              from erp_producto_colores pc where pc.producto_id = p.id and not pc.eliminado), '[]'::jsonb) as colores,
  coalesce((select jsonb_agg(f.ruta order by f.orden) from erp_producto_fotos f where f.producto_id = p.id), '[]'::jsonb) as fotos,
  -- Presentaciones extra (la unidad suelta es precio_usd_cent). Precio calculado = equivalencia × precio por unidad.
  coalesce((select jsonb_agg(jsonb_build_object(
                     'unidad', u.nombre,
                     'equivalencia', u.equivalencia,
                     'precio_usd_cent', case when coalesce((select valor = 'true'::jsonb from erp_config where clave = 'mostrar_precios_publico'), false)
                                             then coalesce(pp.precio_usd_cent, u.equivalencia * p.precio_usd_cent) end)
                   order by pp.orden, u.equivalencia)
              from erp_producto_presentaciones pp join erp_unidades_medida u on u.id = pp.unidad_medida_id
             where pp.producto_id = p.id and not u.eliminado), '[]'::jsonb) as presentaciones
from erp_productos p
left join erp_categorias c on c.id = p.categoria_id
where p.activo;


-- ═══════════════════════════════════════════════════════════════════════
-- BLOQUE 3 · STORAGE (bucket con prefijo)
-- Lectura pública (las fotos del catálogo se ven sin login). Suben, reemplazan y borran solo administración y depósito.
-- ═══════════════════════════════════════════════════════════════════════

insert into storage.buckets (id, name, public) values ('erp_productos', 'erp_productos', true)
on conflict (id) do nothing;

drop policy if exists "erp_fotos_ver" on storage.objects;
create policy "erp_fotos_ver" on storage.objects for select using (bucket_id = 'erp_productos');
drop policy if exists "erp_fotos_subir" on storage.objects;
create policy "erp_fotos_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'erp_productos' and erp_es_rol('admin', 'enc_deposito'));
drop policy if exists "erp_fotos_reemplazar" on storage.objects;
create policy "erp_fotos_reemplazar" on storage.objects for update to authenticated
  using (bucket_id = 'erp_productos' and erp_es_rol('admin', 'enc_deposito'));
drop policy if exists "erp_fotos_borrar" on storage.objects;
create policy "erp_fotos_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'erp_productos' and erp_es_rol('admin', 'enc_deposito'));


-- ═══════════════════════════════════════════════════════════════════════
-- BLOQUE 4 · RLS Y PERMISOS
--
-- MODO DE ACCESO: ABIERTO-AUTENTICADO (excepción documentada en SUPABASE-REGLAS.md).
-- La app es un PWA que funciona sin internet y habla directo con Supabase con la sesión de cada persona.
--   · `anon` NO tiene ninguna política sobre estas tablas: la clave pública no abre nada (solo la vista del catálogo público).
--   · Para leer hay que ser MIEMBRO (perfil activo creado por la administración): un usuario de Auth sin perfil
--     no ve nada.
--   · Lo delicado (ventas, anulaciones, catálogo) NO se escribe con INSERT/UPDATE directos, sino con las funciones del bloque 2.
-- Matriz de permisos igual a app/src/lib/permisos.js.
-- ═══════════════════════════════════════════════════════════════════════

alter table erp_perfiles enable row level security;
alter table erp_categorias enable row level security;
alter table erp_productos enable row level security;
alter table erp_producto_colores enable row level security;
alter table erp_producto_fotos enable row level security;
alter table erp_ventas enable row level security;
alter table erp_venta_items enable row level security;
alter table erp_movimientos_stock enable row level security;
alter table erp_config enable row level security;

-- Lectura: el equipo (miembros) ve el catálogo, el stock, los perfiles (nombres) y los ajustes.
drop policy if exists "erp_perfiles_leer" on erp_perfiles;
create policy "erp_perfiles_leer" on erp_perfiles for select to authenticated using (erp_es_miembro());
drop policy if exists "erp_categorias_leer" on erp_categorias;
create policy "erp_categorias_leer" on erp_categorias for select to authenticated using (erp_es_miembro());
drop policy if exists "erp_productos_leer" on erp_productos;
create policy "erp_productos_leer" on erp_productos for select to authenticated using (erp_es_miembro());
drop policy if exists "erp_colores_leer" on erp_producto_colores;
create policy "erp_colores_leer" on erp_producto_colores for select to authenticated using (erp_es_miembro());
drop policy if exists "erp_fotos_leer" on erp_producto_fotos;
create policy "erp_fotos_leer" on erp_producto_fotos for select to authenticated using (erp_es_miembro());
drop policy if exists "erp_stock_leer" on erp_movimientos_stock;
create policy "erp_stock_leer" on erp_movimientos_stock for select to authenticated using (erp_es_miembro());
drop policy if exists "erp_config_leer" on erp_config;
create policy "erp_config_leer" on erp_config for select to authenticated using (erp_es_miembro());

-- Ventas: cada vendedor ve las suyas; administración y encargadas de tienda y de ventas ven todas.
drop policy if exists "erp_ventas_leer" on erp_ventas;
create policy "erp_ventas_leer" on erp_ventas for select to authenticated
  using (erp_es_rol('admin', 'enc_tienda', 'enc_ventas') or (vendedor_id = auth.uid() and erp_es_miembro()));
drop policy if exists "erp_items_leer" on erp_venta_items;
create policy "erp_items_leer" on erp_venta_items for select to authenticated
  using (exists (select 1 from erp_ventas v where v.id = venta_id));

-- Stock: administración y encargada de depósito cargan entradas, salidas y ajustes. Las ventas y anulaciones entran por funciones.
drop policy if exists "erp_stock_insertar" on erp_movimientos_stock;
create policy "erp_stock_insertar" on erp_movimientos_stock for insert to authenticated
  with check (erp_es_rol('admin', 'enc_deposito') and tipo in ('entrada', 'salida', 'ajuste') and usuario_id = auth.uid());

-- Categorías y ajustes (la encargada de depósito también crea categorías al cargar productos; los ajustes, solo administración).
drop policy if exists "erp_categorias_insertar" on erp_categorias;
create policy "erp_categorias_insertar" on erp_categorias for insert to authenticated with check (erp_es_rol('admin', 'enc_deposito'));
drop policy if exists "erp_categorias_editar" on erp_categorias;
create policy "erp_categorias_editar" on erp_categorias for update to authenticated using (erp_es_rol('admin', 'enc_deposito')) with check (erp_es_rol('admin', 'enc_deposito'));
drop policy if exists "erp_config_insertar" on erp_config;
create policy "erp_config_insertar" on erp_config for insert to authenticated with check (erp_es_rol('admin'));
drop policy if exists "erp_config_editar" on erp_config;
create policy "erp_config_editar" on erp_config for update to authenticated using (erp_es_rol('admin')) with check (erp_es_rol('admin'));

-- Perfiles: solo administración los modifica (nombre, teléfono, activo).
drop policy if exists "erp_perfiles_editar" on erp_perfiles;
create policy "erp_perfiles_editar" on erp_perfiles for update to authenticated using (erp_es_rol('admin')) with check (erp_es_rol('admin'));

-- Privilegios mínimos: se quita lo que Supabase da por defecto en `public` y se concede solo lo necesario.
-- Solo se tocan objetos `erp_*`; la `service_role` conserva su acceso por defecto (hace bypass de RLS).
revoke all on table erp_perfiles, erp_categorias, erp_productos, erp_producto_colores, erp_producto_fotos,
  erp_ventas, erp_venta_items, erp_movimientos_stock, erp_config from public, anon, authenticated;
revoke all on table erp_catalogo_publico from public, anon, authenticated;
revoke all on function erp_es_miembro(), erp_rol_actual(), erp_es_rol(erp_rol_usuario[]), erp_registrar_venta(jsonb),
  erp_anular_venta(jsonb), erp_guardar_producto(jsonb), erp_configurar_usuario(text, erp_rol_usuario, text, text, text), erp_uso_almacenamiento(),
  erp_crear_usuario_interno(text, text, erp_rol_usuario, text, text), erp_iniciales_libres(text, uuid),
  erp_crear_usuario(text, text, erp_rol_usuario, text, text), erp_editar_usuario(uuid, text, text, erp_rol_usuario, text, boolean),
  erp_cambiar_clave(uuid, text)
  from public, anon, authenticated;

grant select on erp_perfiles, erp_categorias, erp_productos, erp_producto_colores, erp_producto_fotos,
  erp_ventas, erp_venta_items, erp_movimientos_stock, erp_config to authenticated;
grant insert on erp_movimientos_stock, erp_categorias, erp_config to authenticated;
grant update on erp_categorias, erp_config, erp_perfiles to authenticated;
grant select on erp_catalogo_publico to anon, authenticated;
grant execute on function erp_es_miembro(), erp_rol_actual(), erp_es_rol(erp_rol_usuario[]), erp_registrar_venta(jsonb),
  erp_anular_venta(jsonb), erp_guardar_producto(jsonb), erp_uso_almacenamiento(),
  erp_crear_usuario(text, text, erp_rol_usuario, text, text), erp_editar_usuario(uuid, text, text, erp_rol_usuario, text, boolean),
  erp_cambiar_clave(uuid, text) to authenticated;
-- erp_crear_usuario_interno: sin control de permisos; solo desde el SQL Editor (primer superadmin). Nunca la app.
-- erp_configurar_usuario: solo quien administra el proyecto (SQL Editor / clave de servicio). Nunca la app.


-- ═══════════════════════════════════════════════════════════════════════
-- BLOQUE 5 · DATOS INICIALES (ajustes base)
-- El tipo de cambio es de EJEMPLO: la administración lo reemplaza en Ajustes antes de vender.
-- ═══════════════════════════════════════════════════════════════════════

insert into erp_config (clave, valor) values
  ('negocio', '{"nombre": "Mi Negocio"}'),
  ('tipo_cambio', '{"bs": 6.96, "ars": 1400, "actualizado_en": null, "ejemplo": true}'),
  ('url_catalogo', '""'),
  ('whatsapp_tienda', '""'),
  ('mostrar_precios_publico', 'false'),
  ('stock_bajo_unidades', '24'),
  ('comision_unidad_usd_cent', '10')
on conflict (clave) do nothing;


-- ═══════════════════════════════════════════════════════════════════════
-- BLOQUE 6 · REGISTRO DEL PROYECTO EN LA TABLA MAESTRA (siempre al final)
-- ═══════════════════════════════════════════════════════════════════════

insert into proyectos (identificador, nombre, descripcion, tablas, link_github, link_web, estado)
values (
  'erp',
  'ERP — Notas de venta y catálogo',
  'ERP de notas de venta en USD/ARS/Bs con catálogo por código, inventario y modo sin conexión (PWA).',
  '["erp_perfiles","erp_categorias","erp_productos","erp_producto_colores","erp_producto_fotos","erp_ventas","erp_venta_items","erp_movimientos_stock","erp_config","erp_limpiezas","erp_catalogo_publico (vista)","bucket:erp_productos"]'::jsonb,
  'https://github.com/desarrolloiaescencial-one/ERP-Generico',
  'https://natali-erp.netlify.app',
  'en_desarrollo'
)
on conflict (identificador) do update set
  nombre      = excluded.nombre,
  descripcion = excluded.descripcion,
  tablas      = excluded.tablas,
  link_github = excluded.link_github,
  link_web    = excluded.link_web,
  estado      = excluded.estado;


-- ═══════════════════════════════════════════════════════════════════════
-- CAMBIOS POSTERIORES
-- Todo cambio nuevo va ACÁ ABAJO, como sección con fecha. Nunca en un archivo aparte.
-- ═══════════════════════════════════════════════════════════════════════

-- ── AAAA-MM-DD · <qué cambia y por qué> ──

-- ── 2026-10-10 · Eliminar productos y liberar espacio (borrar notas e historial anteriores a una fecha) ──
-- Nada se borra solo: lo dispara una persona desde la app, con confirmación.
--   · Eliminar productos: administración (uno por uno, o todos los dados de baja). Las notas de venta conservan la copia
--     de código, nombre y color; el ítem queda sin vínculo al producto. Su stock e historial se van con él.
--   · Borrar notas de venta y resumir el historial de stock anteriores a una fecha: solo el superadmin.
--     El stock NUNCA cambia: el historial que se quita se reemplaza por un "saldo" por producto con la misma suma.
-- Cada limpieza queda anotada en erp_limpiezas: los dispositivos la leen al sincronizar y vuelven a bajar lo afectado.

create table if not exists erp_limpiezas (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('productos', 'ventas', 'movimientos')),
  antes_de timestamptz,
  ids uuid[] not null default '{}',
  cantidad integer not null default 0,
  por uuid references erp_perfiles (id) on delete set null,
  creado_en timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);
create index if not exists idx_erp_limpiezas_updated on erp_limpiezas (updated_at);

-- Los ítems de una nota sobreviven al producto (guardan su copia); los movimientos sobreviven a la nota.
alter table erp_venta_items alter column producto_id drop not null;
alter table erp_venta_items alter column color_id drop not null;
alter table erp_venta_items drop constraint if exists erp_venta_items_producto_id_fkey;
alter table erp_venta_items add constraint erp_venta_items_producto_id_fkey foreign key (producto_id) references erp_productos (id) on delete set null;
alter table erp_venta_items drop constraint if exists erp_venta_items_color_id_fkey;
alter table erp_venta_items add constraint erp_venta_items_color_id_fkey foreign key (color_id) references erp_producto_colores (id) on delete set null;
alter table erp_movimientos_stock drop constraint if exists erp_movimientos_stock_venta_id_fkey;
alter table erp_movimientos_stock add constraint erp_movimientos_stock_venta_id_fkey foreign key (venta_id) references erp_ventas (id) on delete set null;

-- Elimina productos con sus colores, fotos, stock e historial. Devuelve las fotos, para que la app las borre del bucket.
-- p = { ids: [uuid] }
create or replace function erp_eliminar_productos(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_fotos jsonb;
begin
  if not erp_es_rol('admin') then
    raise exception 'Solo la administración puede eliminar productos' using errcode = '42501';
  end if;
  select coalesce(array_agg(id), '{}') into v_ids
    from erp_productos where id in (select jsonb_array_elements_text(coalesce(p -> 'ids', '[]'::jsonb))::uuid);
  if cardinality(v_ids) = 0 then
    return jsonb_build_object('cantidad', 0, 'fotos', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(ruta), '[]'::jsonb) into v_fotos from erp_producto_fotos where producto_id = any (v_ids);
  delete from erp_movimientos_stock where producto_id = any (v_ids);
  delete from erp_productos where id = any (v_ids); -- colores y fotos en cascada; los ítems de ventas quedan sin vínculo
  insert into erp_limpiezas (tipo, ids, cantidad, por) values ('productos', v_ids, cardinality(v_ids), auth.uid());
  return jsonb_build_object('cantidad', cardinality(v_ids), 'fotos', v_fotos);
end $$;

-- Todos los productos dados de baja. p = {}
create or replace function erp_eliminar_productos_de_baja(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  return erp_eliminar_productos(jsonb_build_object('ids', (select coalesce(jsonb_agg(id), '[]'::jsonb) from erp_productos where not activo)));
end $$;

-- Notas de venta (con sus ítems, también las anuladas) anteriores a la fecha. El historial de stock queda (sin vínculo a la nota).
-- El número más alto borrado de cada persona se guarda en `numeros_borrados`: la numeración nunca vuelve atrás.
-- p = { antes_de }
create or replace function erp_borrar_ventas(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_antes timestamptz := (p ->> 'antes_de')::timestamptz;
  v_n integer;
  v_numeros jsonb;
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede borrar datos' using errcode = '42501';
  end if;
  if v_antes is null then
    raise exception 'Elegí la fecha' using errcode = '22023';
  end if;

  select coalesce(jsonb_object_agg(prefijo, n), '{}'::jsonb) into v_numeros from (
    select m[1] as prefijo, max(m[2]::int) as n
      from (select regexp_match(numero, '^(.*-)(\d+)$') as m from erp_ventas where creada_en < v_antes) x
     where m is not null group by m[1]
  ) y;
  insert into erp_config (clave, valor) values ('numeros_borrados', v_numeros)
  on conflict (clave) do update set valor = (
    select coalesce(jsonb_object_agg(k, greatest(coalesce((erp_config.valor ->> k)::int, 0), coalesce((v_numeros ->> k)::int, 0))), '{}'::jsonb)
      from (select jsonb_object_keys(erp_config.valor) as k union select jsonb_object_keys(v_numeros)) claves
  );

  update erp_movimientos_stock set venta_id = null where venta_id in (select id from erp_ventas where creada_en < v_antes);
  delete from erp_ventas where creada_en < v_antes; -- ítems en cascada
  get diagnostics v_n = row_count;
  if v_n > 0 then
    insert into erp_limpiezas (tipo, antes_de, cantidad, por) values ('ventas', v_antes, v_n, auth.uid());
  end if;
  return v_n;
end $$;

-- Historial de stock anterior a la fecha: se reemplaza por un saldo por producto con la misma suma. p = { antes_de }
create or replace function erp_resumir_movimientos(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_antes timestamptz := (p ->> 'antes_de')::timestamptz;
  v_n integer;
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede borrar datos' using errcode = '42501';
  end if;
  if v_antes is null then
    raise exception 'Elegí la fecha' using errcode = '22023';
  end if;
  select count(*) into v_n from erp_movimientos_stock where creado_en < v_antes;
  if v_n = 0 then
    return 0;
  end if;

  -- El stock es del producto: un saldo por producto (con su color actual, informativo).
  with borrados as (
    delete from erp_movimientos_stock where creado_en < v_antes returning producto_id, delta
  )
  insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, motivo, creado_en)
  select gen_random_uuid(), producto_id,
         (select c.id from erp_producto_colores c where c.producto_id = t.producto_id and not c.eliminado order by c.orden, c.id limit 1),
         'saldo', s, 'Saldo del historial anterior (resumido)', v_antes - interval '1 millisecond'
    from (select producto_id, sum(delta)::int as s from borrados group by producto_id) t
   where s <> 0;
  insert into erp_limpiezas (tipo, antes_de, cantidad, por) values ('movimientos', v_antes, v_n, auth.uid());
  return v_n;
end $$;

-- Cuánto se borraría (para mostrar antes de confirmar). p = { antes_de? }
create or replace function erp_previsualizar_limpieza(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_antes timestamptz := (p ->> 'antes_de')::timestamptz;
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede borrar datos' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'ventas', case when v_antes is null then 0 else (select count(*) from erp_ventas where creada_en < v_antes) end,
    'movimientos', case when v_antes is null then 0 else (select count(*) from erp_movimientos_stock where creado_en < v_antes) end,
    'productos_baja', (select count(*) from erp_productos where not activo)
  );
end $$;

alter table erp_limpiezas enable row level security;
drop policy if exists "erp_limpiezas_leer" on erp_limpiezas;
create policy "erp_limpiezas_leer" on erp_limpiezas for select to authenticated using (erp_es_miembro());
revoke all on table erp_limpiezas from public, anon, authenticated;
grant select on erp_limpiezas to authenticated;
revoke all on function erp_eliminar_productos(jsonb), erp_eliminar_productos_de_baja(jsonb), erp_borrar_ventas(jsonb),
  erp_resumir_movimientos(jsonb), erp_previsualizar_limpieza(jsonb) from public, anon, authenticated;
grant execute on function erp_eliminar_productos(jsonb), erp_eliminar_productos_de_baja(jsonb), erp_borrar_ventas(jsonb),
  erp_resumir_movimientos(jsonb), erp_previsualizar_limpieza(jsonb) to authenticated;

-- ── 2026-10-10 · Stock por producto (no por color) y un solo color por producto ──
-- El color es un dato del producto (opcional, uno solo, informativo). El stock es la suma de los movimientos del PRODUCTO.
-- Los movimientos y notas viejos conservan su color. El stock se guarda en unidades.
alter table erp_movimientos_stock alter column color_id drop not null;

-- Corrección de datos (se puede correr de nuevo: si ya está corregido, no hace nada).
-- 1) Productos con varios colores: queda el primero (por orden); los demás se marcan eliminados.
update erp_producto_colores c set eliminado = true
 where not c.eliminado
   and exists (select 1 from erp_producto_colores o
                where o.producto_id = c.producto_id and not o.eliminado and (o.orden, o.id) < (c.orden, c.id));

-- ── 2026-10-19 · Comisiones: marcar como pagadas y eliminarlas de la pantalla ──
-- "Eliminar" solo oculta la comisión (comision_oculta): la nota, sus ítems y el stock no se tocan.
alter table erp_ventas add column if not exists comision_pagada boolean not null default false;
alter table erp_ventas add column if not exists comision_pagada_en timestamptz;
alter table erp_ventas add column if not exists comision_oculta boolean not null default false;
alter table erp_ventas add column if not exists comision_oculta_en timestamptz;

-- p = { id | ids, comision_pagada?, comision_oculta? }. Solo admin o superadmin.
create or replace function erp_actualizar_comision_venta(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_pagada boolean := case when p ? 'comision_pagada' then (p ->> 'comision_pagada')::boolean end;
  v_oculta boolean := case when p ? 'comision_oculta' then (p ->> 'comision_oculta')::boolean end;
begin
  if not erp_es_rol('admin') then
    raise exception 'Solo la administración puede gestionar comisiones' using errcode = '42501';
  end if;
  if p ? 'ids' then
    select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(p -> 'ids') as x;
  elsif p ? 'id' then
    v_ids := array[(p ->> 'id')::uuid];
  else
    raise exception 'Falta id o ids de ventas' using errcode = '22023';
  end if;

  update erp_ventas set
    comision_pagada = coalesce(v_pagada, comision_pagada),
    comision_pagada_en = case when v_pagada then coalesce(comision_pagada_en, clock_timestamp()) when not v_pagada then null else comision_pagada_en end,
    comision_oculta = coalesce(v_oculta, comision_oculta),
    comision_oculta_en = case when v_oculta then coalesce(comision_oculta_en, clock_timestamp()) when not v_oculta then null else comision_oculta_en end
  where id = any(v_ids);

  return jsonb_build_object('ok', true, 'afectadas', cardinality(v_ids));
end $$;

revoke all on function erp_actualizar_comision_venta(jsonb) from public, anon, authenticated;
grant execute on function erp_actualizar_comision_venta(jsonb) to authenticated;

-- ── 2026-10-23 · Contraseña = CI: el CI se guarda aparte y solo lo ve la superadmin ──
-- Cada persona ingresa con su usuario y su CI como contraseña.
-- La contraseña vive en Supabase Auth (cifrada). El CI en sí se guarda acá para que la superadmin pueda volver a dejar la
-- contraseña de alguien en su CI sin pedírselo de nuevo. NO va en erp_perfiles: esa tabla la lee todo miembro activo y se
-- descarga a cada celular, y cualquier vendedor vería la clave de la superadmin. Acá: RLS solo superadmin, escritura solo por
-- las dos funciones de abajo, y la app NO sincroniza esta tabla a los dispositivos (se pide al abrir una persona, con conexión).
-- No toca el bloque que borra una columna `ci` vieja de erp_perfiles (es otra tabla).

create table if not exists erp_perfiles_ci (
  perfil_id uuid primary key references erp_perfiles (id) on delete cascade,
  ci text not null check (ci ~ '^[0-9]{6,12}$'),
  updated_at timestamptz not null default clock_timestamp()
);
alter table erp_perfiles_ci enable row level security;
drop policy if exists "erp_perfiles_ci_leer" on erp_perfiles_ci;
create policy "erp_perfiles_ci_leer" on erp_perfiles_ci for select to authenticated using (erp_es_rol('superadmin'));
revoke all on table erp_perfiles_ci from public, anon, authenticated;
grant select on erp_perfiles_ci to authenticated;

-- Guarda (o corrige) el CI de una persona. Solo el superadmin. NO cambia la contraseña: eso lo hace erp_cambiar_clave.
create or replace function erp_guardar_ci(p_id uuid, p_ci text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  if p_ci is null or p_ci !~ '^[0-9]{6,12}$' then
    raise exception 'El CI lleva entre 6 y 12 números, sin puntos ni letras' using errcode = '22023';
  end if;
  if not exists (select 1 from erp_perfiles where id = p_id) then
    raise exception 'Ese usuario ya no existe' using errcode = '02000';
  end if;
  insert into erp_perfiles_ci (perfil_id, ci) values (p_id, p_ci)
  on conflict (perfil_id) do update set ci = excluded.ci, updated_at = clock_timestamp();
end $$;

-- El CI guardado de una persona (null si todavía no se cargó). Solo el superadmin.
create or replace function erp_ver_ci(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  return (select ci from erp_perfiles_ci where perfil_id = p_id);
end $$;

revoke all on function erp_guardar_ci(uuid, text), erp_ver_ci(uuid) from public, anon, authenticated;
grant execute on function erp_guardar_ci(uuid, text), erp_ver_ci(uuid) to authenticated;

-- Registro del proyecto: suma la tabla nueva (el bloque 6 de arriba se vuelve a correr con la lista original en cada aplicación).
update proyectos set tablas = tablas || '["erp_perfiles_ci"]'::jsonb
 where identificador = 'erp' and not (tablas ? 'erp_perfiles_ci');

-- ── 2026-11-06 · Descuentos en la venta: porcentaje o monto fijo sobre el total de la nota ──
-- `total_cent` ya es lo cobrado; lo que sumaban los productos es total_cent + descuento_cent.
-- `descuento_porcentaje` solo en modo 'porcentaje'; en modo 'monto' el importe es `descuento_cent`.
-- La comisión no cambia: es fija por unidad, no depende del precio.
alter table erp_ventas add column if not exists descuento_modo text check (descuento_modo in ('porcentaje', 'monto'));
alter table erp_ventas add column if not exists descuento_porcentaje numeric(5, 2) check (descuento_porcentaje > 0 and descuento_porcentaje <= 100);
alter table erp_ventas add column if not exists descuento_cent bigint not null default 0 check (descuento_cent >= 0);
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'erp_ventas_descuento_coherente') then
    alter table erp_ventas add constraint erp_ventas_descuento_coherente check (
      (descuento_modo is null) = (descuento_cent = 0)
      and (descuento_modo is not distinct from 'porcentaje') = (descuento_porcentaje is not null)
    );
  end if;
end $$;

-- erp_registrar_venta con descuento (misma firma: no crea una sobrecarga). p suma descuento_modo, descuento_porcentaje y descuento_cent, todos opcionales:
-- un equipo con la versión vieja sigue vendiendo como siempre. Exige: total_cent = suma de productos − descuento.
create or replace function erp_registrar_venta(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_vendedor uuid := (p ->> 'vendedor_id')::uuid;
  v_descuento bigint := coalesce((p ->> 'descuento_cent')::bigint, 0);
  v_descuento_modo text := nullif(p ->> 'descuento_modo', '');
  v_descuento_porcentaje numeric := nullif(p ->> 'descuento_porcentaje', '')::numeric;
  v_calculado bigint;
  v_item jsonb;
  v_mov jsonb;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '28000';
  end if;
  if not erp_es_rol('admin', 'vendedor', 'enc_tienda', 'enc_ventas') then
    raise exception 'Tu rol no puede registrar ventas' using errcode = '42501';
  end if;
  if v_vendedor <> auth.uid() and not erp_es_rol('admin') then
    raise exception 'La venta debe quedar a nombre de quien la registra' using errcode = '42501';
  end if;
  if (v_descuento > 0 or v_descuento_modo is not null or v_descuento_porcentaje is not null) and not erp_es_rol('admin', 'enc_tienda', 'enc_ventas') then
    raise exception 'Solo la administración o las encargadas de tienda y de ventas pueden aplicar descuentos' using errcode = '42501';
  end if;
  if exists (select 1 from erp_ventas where id = v_id) then
    return v_id;
  end if;
  if coalesce(jsonb_array_length(p -> 'items'), 0) = 0 then
    raise exception 'La venta no tiene productos' using errcode = '22023';
  end if;

  select coalesce(sum(round((i ->> 'cantidad')::numeric * (i ->> 'precio_cent')::bigint)), 0)
    into v_calculado from jsonb_array_elements(p -> 'items') i;
  if v_descuento < 0 or v_descuento > v_calculado then
    raise exception 'El descuento (%) no puede ser mayor que la suma de los productos (%)', v_descuento, v_calculado using errcode = '22023';
  end if;
  if v_descuento_modo = 'porcentaje' and v_descuento <> round(v_calculado * v_descuento_porcentaje / 100) then
    raise exception 'El descuento (%) no coincide con el % por ciento de %', v_descuento, v_descuento_porcentaje, v_calculado using errcode = '22023';
  end if;
  if v_calculado - v_descuento <> (p ->> 'total_cent')::bigint then
    raise exception 'El total (%) no coincide con la suma de los productos (%) menos el descuento (%)', p ->> 'total_cent', v_calculado, v_descuento using errcode = '22023';
  end if;
  -- Venta por unidad: cantidades enteras y unidades = cantidad.
  if exists (select 1 from jsonb_array_elements(p -> 'items') i
             where coalesce(i ->> 'unidad', '') <> 'unidad'
                or (i ->> 'cantidad')::numeric <> trunc((i ->> 'cantidad')::numeric)
                or (i ->> 'unidades')::numeric is distinct from (i ->> 'cantidad')::numeric) then
    raise exception 'Solo se vende por unidad, en cantidades enteras' using errcode = '22023';
  end if;

  insert into erp_ventas (id, numero, vendedor_id, vendedor_nombre, moneda, tipo_cambio, metodo_pago, cliente_nombre, cliente_telefono,
                           cliente_email, cliente_direccion, metodo_entrega, retira_nombre, total_cent, creada_en,
                           descuento_modo, descuento_porcentaje, descuento_cent)
  values (v_id, p ->> 'numero', v_vendedor, coalesce(p ->> 'vendedor_nombre', ''), (p ->> 'moneda')::erp_moneda, (p ->> 'tipo_cambio')::numeric,
          (p ->> 'metodo_pago')::erp_metodo_pago, coalesce(p ->> 'cliente_nombre', ''), coalesce(p ->> 'cliente_telefono', ''),
          coalesce(p ->> 'cliente_email', ''), coalesce(p ->> 'cliente_direccion', ''), nullif(p ->> 'metodo_entrega', ''), coalesce(p ->> 'retira_nombre', ''),
          (p ->> 'total_cent')::bigint, (p ->> 'creada_en')::timestamptz,
          v_descuento_modo, v_descuento_porcentaje, v_descuento);

  -- Un dispositivo sin señal pudo vender un producto que mientras tanto se eliminó: el ítem queda con la copia
  -- (código, nombre, color) y sin vínculo, y no se descuenta stock de algo que ya no existe.
  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    insert into erp_venta_items (id, venta_id, producto_id, color_id, codigo, nombre, color_nombre, cantidad, unidad, unidades, precio_cent, subtotal_cent)
    values ((v_item ->> 'id')::uuid, v_id,
            (select id from erp_productos where id = (v_item ->> 'producto_id')::uuid),
            (select id from erp_producto_colores where id = (v_item ->> 'color_id')::uuid), v_item ->> 'codigo', v_item ->> 'nombre',
            v_item ->> 'color_nombre', (v_item ->> 'cantidad')::numeric, (v_item ->> 'unidad')::erp_unidad_venta, (v_item ->> 'unidades')::int,
            (v_item ->> 'precio_cent')::bigint, (v_item ->> 'subtotal_cent')::bigint);
  end loop;

  -- Los movimientos conservan el id que les puso el dispositivo: así, al descargar, no se cuentan dos veces.
  for v_mov in select * from jsonb_array_elements(coalesce(p -> 'movimientos', '[]'::jsonb)) loop
    if (v_mov ->> 'delta')::int >= 0 then
      raise exception 'Un movimiento de venta debe restar stock' using errcode = '22023';
    end if;
    continue when not exists (select 1 from erp_productos where id = (v_mov ->> 'producto_id')::uuid);
    insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, motivo, usuario_id, venta_id, creado_en)
    values ((v_mov ->> 'id')::uuid, (v_mov ->> 'producto_id')::uuid, (select id from erp_producto_colores where id = (v_mov ->> 'color_id')::uuid), 'venta', (v_mov ->> 'delta')::int,
            coalesce(v_mov ->> 'motivo', ''), v_vendedor, v_id, (v_mov ->> 'creado_en')::timestamptz);
  end loop;

  return v_id;
end $$;

-- ── 2026-11-06 · Transferencias: completar con comprobante (foto o PDF) o sin él (se lo mostraron en persona) ──
-- Las ventas por transferencia nacen pendientes. Cada vendedora completa las suyas; administración y encargadas, todas.
-- Las que ya existían quedan completadas sin comprobante: la columna entra con default true (rellena las viejas) y después
-- el default pasa a false (las nuevas nacen pendientes). Correrlo de nuevo no cambia nada.
-- `comprobante_ruta`: ruta dentro del bucket PRIVADO erp_comprobantes, siempre `<venta_id>/<archivo>`.
alter table erp_ventas add column if not exists comprobante_completado boolean not null default true;
alter table erp_ventas alter column comprobante_completado set default false;
alter table erp_ventas add column if not exists comprobante_completado_en timestamptz;
alter table erp_ventas add column if not exists comprobante_ruta text;

-- Quién puede tocar los comprobantes de una venta: quien la ve (la vendedora la suya; administración y encargadas, todas).
create or replace function erp_puede_comprobante(p_venta text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from erp_ventas v
     where v.id::text = p_venta
       and (erp_es_rol('admin', 'enc_tienda', 'enc_ventas') or (v.vendedor_id = auth.uid() and erp_es_miembro()))
  )
$$;

-- Privado: los comprobantes tienen datos bancarios. Se ven con un enlace firmado que dura unos minutos.
insert into storage.buckets (id, name, public) values ('erp_comprobantes', 'erp_comprobantes', false)
on conflict (id) do nothing;

-- El superadmin además ve y borra los que quedaron sin venta (después de borrar notas viejas).
drop policy if exists "erp_comprobantes_ver" on storage.objects;
create policy "erp_comprobantes_ver" on storage.objects for select to authenticated
  using (bucket_id = 'erp_comprobantes' and (erp_puede_comprobante(split_part(name, '/', 1)) or erp_es_rol('superadmin')));
drop policy if exists "erp_comprobantes_subir" on storage.objects;
create policy "erp_comprobantes_subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'erp_comprobantes' and erp_puede_comprobante(split_part(name, '/', 1)));
drop policy if exists "erp_comprobantes_reemplazar" on storage.objects;
create policy "erp_comprobantes_reemplazar" on storage.objects for update to authenticated
  using (bucket_id = 'erp_comprobantes' and erp_puede_comprobante(split_part(name, '/', 1)));
drop policy if exists "erp_comprobantes_borrar" on storage.objects;
create policy "erp_comprobantes_borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'erp_comprobantes' and (erp_puede_comprobante(split_part(name, '/', 1)) or erp_es_rol('superadmin')));

-- Completar (con o sin comprobante), cambiar el comprobante o volver a pendientes.
-- p = { id, completado, ruta? }. Volver a pendientes quita el comprobante.
-- Devuelve { ruta_anterior }: el archivo que dejó de usarse, para que la app lo borre del bucket.
create or replace function erp_completar_transferencia(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_completado boolean := coalesce((p ->> 'completado')::boolean, true);
  v_ruta text := nullif(p ->> 'ruta', '');
  v_venta erp_ventas;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '28000';
  end if;
  select * into v_venta from erp_ventas where id = v_id;
  if not found then
    raise exception 'La venta no existe' using errcode = '02000';
  end if;
  if not erp_puede_comprobante(v_id::text) then
    raise exception 'No podés completar esta venta' using errcode = '42501';
  end if;
  if v_venta.metodo_pago <> 'transferencia' then
    raise exception 'La venta no es por transferencia' using errcode = '22023';
  end if;
  if not v_completado then
    v_ruta := null;
  end if;
  if v_ruta is not null and split_part(v_ruta, '/', 1) <> v_id::text then
    raise exception 'El comprobante no corresponde a la venta' using errcode = '22023';
  end if;

  update erp_ventas set
    comprobante_completado = v_completado,
    comprobante_completado_en = case when v_completado then coalesce(comprobante_completado_en, clock_timestamp()) end,
    comprobante_ruta = v_ruta
  where id = v_id;

  return jsonb_build_object('ruta_anterior', case when v_venta.comprobante_ruta is distinct from v_ruta then v_venta.comprobante_ruta end);
end $$;

-- Comprobantes cuya venta ya no existe (borrado de notas viejas). Solo el superadmin; la app los borra del bucket.
create or replace function erp_comprobantes_sin_venta() returns jsonb
language plpgsql stable security definer set search_path = public, storage as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede borrar datos' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(o.name), '[]'::jsonb) from storage.objects o
           where o.bucket_id = 'erp_comprobantes'
             and not exists (select 1 from erp_ventas v where v.id::text = split_part(o.name, '/', 1)));
end $$;

-- El aviso de almacenamiento suma también los comprobantes.
create or replace function erp_uso_almacenamiento() returns jsonb
language plpgsql stable security definer set search_path = public, storage as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Sin permiso para ver el almacenamiento' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'datos_bytes', pg_database_size(current_database()),
    'fotos_bytes', coalesce((select sum((metadata ->> 'size')::bigint) from storage.objects where bucket_id in ('erp_productos', 'erp_comprobantes')), 0)
  );
end $$;

revoke all on function erp_puede_comprobante(text), erp_completar_transferencia(jsonb), erp_comprobantes_sin_venta() from public, anon, authenticated;
grant execute on function erp_puede_comprobante(text), erp_completar_transferencia(jsonb), erp_comprobantes_sin_venta() to authenticated;

update proyectos set tablas = tablas || '["bucket:erp_comprobantes"]'::jsonb
 where identificador = 'erp' and not (tablas ? 'bucket:erp_comprobantes');

-- ── 2026-11-07 · Descuentos: solo encargadas y administración, también sobre una nota ya hecha, y queda quién lo aplicó ──
-- El vendedor ya no descuenta al vender. Encargada de tienda, de ventas y administración pueden poner, cambiar o quitar
-- el descuento de cualquier nota activa (también la de otra persona). Inicio muestra quién y cuándo.
-- `descuento_por`/`descuento_por_nombre`/`descuento_en`: quién aplicó el descuento vigente y cuándo (vacíos si no hay).
alter table erp_ventas add column if not exists descuento_por uuid references erp_perfiles (id) on delete set null;
alter table erp_ventas add column if not exists descuento_por_nombre text not null default '';
alter table erp_ventas add column if not exists descuento_en timestamptz;

-- Los descuentos que ya existían los puso quien vendió, al vender. Correrlo de nuevo no cambia nada.
update erp_ventas set descuento_por = vendedor_id, descuento_por_nombre = vendedor_nombre, descuento_en = creada_en
 where descuento_cent > 0 and descuento_en is null;

-- Al registrar una venta con descuento: solo los roles que pueden descontar, y queda a nombre de quien la registra.
-- Va como trigger para no duplicar erp_registrar_venta; corre dentro de esa función (security definer) con el auth.uid() de quien llama.
create or replace function erp_ventas_autor_descuento() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.descuento_cent > 0 then
    if not erp_es_rol('admin', 'enc_tienda', 'enc_ventas') then
      raise exception 'Solo la administración o las encargadas de tienda y de ventas pueden aplicar descuentos' using errcode = '42501';
    end if;
    new.descuento_por := auth.uid();
    new.descuento_por_nombre := coalesce((select nombre from erp_perfiles where id = auth.uid()), '');
    new.descuento_en := new.creada_en;
  else
    new.descuento_por := null;
    new.descuento_por_nombre := '';
    new.descuento_en := null;
  end if;
  return new;
end $$;
drop trigger if exists erp_ventas_autor_descuento on erp_ventas;
create trigger erp_ventas_autor_descuento before insert on erp_ventas for each row execute function erp_ventas_autor_descuento();

-- Poner, cambiar o quitar el descuento de una nota activa. p = { id, descuento_modo, descuento_porcentaje, descuento_cent, descuento_en }
-- (sin modo y con 0: quita el descuento). Recalcula total_cent sobre lo que suman los productos. Idempotente: reenviar deja lo mismo.
create or replace function erp_descontar_venta(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_modo text := nullif(p ->> 'descuento_modo', '');
  v_porcentaje numeric := nullif(p ->> 'descuento_porcentaje', '')::numeric;
  v_descuento bigint := coalesce((p ->> 'descuento_cent')::bigint, 0);
  v_venta erp_ventas;
  v_subtotal bigint;
begin
  if not erp_es_rol('admin', 'enc_tienda', 'enc_ventas') then
    raise exception 'Solo la administración o las encargadas de tienda y de ventas pueden aplicar descuentos' using errcode = '42501';
  end if;
  select * into v_venta from erp_ventas where id = v_id for update;
  if not found then
    raise exception 'La venta no existe' using errcode = '02000';
  end if;
  if v_venta.estado = 'anulada' then
    raise exception 'La venta está anulada' using errcode = '22023';
  end if;

  v_subtotal := v_venta.total_cent + v_venta.descuento_cent;
  if v_descuento < 0 or v_descuento > v_subtotal then
    raise exception 'El descuento (%) no puede ser mayor que la suma de los productos (%)', v_descuento, v_subtotal using errcode = '22023';
  end if;
  if v_modo = 'porcentaje' and v_descuento <> round(v_subtotal * v_porcentaje / 100) then
    raise exception 'El descuento (%) no coincide con el % por ciento de %', v_descuento, v_porcentaje, v_subtotal using errcode = '22023';
  end if;

  update erp_ventas set
    descuento_modo = v_modo,
    descuento_porcentaje = v_porcentaje,
    descuento_cent = v_descuento,
    total_cent = v_subtotal - v_descuento,
    descuento_por = case when v_descuento > 0 then auth.uid() end,
    descuento_por_nombre = case when v_descuento > 0 then coalesce((select nombre from erp_perfiles where id = auth.uid()), '') else '' end,
    descuento_en = case when v_descuento > 0 then coalesce((p ->> 'descuento_en')::timestamptz, now()) end
  where id = v_id;
  return v_id;
end $$;

revoke all on function erp_ventas_autor_descuento(), erp_descontar_venta(jsonb) from public, anon, authenticated;
grant execute on function erp_descontar_venta(jsonb) to authenticated;

-- ── 2026-12-05 · Venta por unidad (ya no por docena) ──
-- El precio del producto es el de una unidad (precio_usd_cent, ver erp_productos), cada ítem se vende por unidad y en
-- cantidades enteras (lo exige erp_registrar_venta) y la comisión es un monto fijo en USD por unidad (comision_unidad_usd_cent).
alter table erp_venta_items alter column unidad set default 'unidad';
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'erp_venta_items_cantidad_check'
             and pg_get_constraintdef(oid) like '%cantidad * (2)%') then
    alter table erp_venta_items drop constraint erp_venta_items_cantidad_check;
    alter table erp_venta_items add constraint erp_venta_items_cantidad_check check (cantidad > 0 and cantidad = trunc(cantidad));
  end if;
end $$;
delete from erp_config where clave = 'unidades_por_docena';

-- ── 2026-12-07 · Unidades de medida y presentaciones (docena, caja…) por producto ──
-- Las tablas erp_unidades_medida y erp_producto_presentaciones están en el bloque 1 (la vista pública las lee).
-- Cada producto se vende siempre por unidad (su precio_usd_cent) y, además, en las presentaciones que tenga, cada una con
-- precio calculado (equivalencia × precio por unidad) o propio. El stock sigue siendo uno solo, en unidades: vender
-- 2 docenas descuenta 24. Las cantidades son enteras (2 docenas, nunca 1,5).
-- Cada ítem guarda una copia de la presentación (unidad_nombre, equivalencia): la nota no cambia si después se edita la unidad.
-- `unidad` (docena/unidad) es del modelo anterior: queda en 'unidad' y ya no se usa.
alter table erp_venta_items add column if not exists unidad_medida_id uuid references erp_unidades_medida (id) on delete set null;
alter table erp_venta_items add column if not exists unidad_nombre text not null default 'unidad';
alter table erp_venta_items add column if not exists equivalencia integer not null default 1;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'erp_venta_items_presentacion_coherente') then
    alter table erp_venta_items add constraint erp_venta_items_presentacion_coherente
      check (equivalencia >= 1 and unidades = cantidad * equivalencia);
  end if;
end $$;

create index if not exists idx_erp_presentaciones_producto on erp_producto_presentaciones (producto_id);
create index if not exists idx_erp_presentaciones_unidad on erp_producto_presentaciones (unidad_medida_id);
create index if not exists idx_erp_unidades_updated on erp_unidades_medida (updated_at);

drop trigger if exists trg_erp_unidades_upd on erp_unidades_medida;
create trigger trg_erp_unidades_upd before update on erp_unidades_medida for each row execute function erp_tocar_updated_at();
drop trigger if exists trg_erp_presentaciones_upd on erp_producto_presentaciones;
create trigger trg_erp_presentaciones_upd before update on erp_producto_presentaciones for each row execute function erp_tocar_updated_at();
-- Cambiar las presentaciones "toca" al producto (descarga incremental), igual que colores y fotos.
drop trigger if exists trg_erp_presentaciones_toca on erp_producto_presentaciones;
create trigger trg_erp_presentaciones_toca after insert or update or delete on erp_producto_presentaciones for each row execute function erp_tocar_producto();
-- Cambiar una unidad (nombre o equivalencia) "toca" a los productos que la usan: así bajan con el precio calculado nuevo.
create or replace function erp_tocar_productos_de_unidad() returns trigger language plpgsql as $$
begin
  update erp_productos set updated_at = clock_timestamp()
   where id in (select producto_id from erp_producto_presentaciones where unidad_medida_id = new.id);
  return new;
end $$;
drop trigger if exists trg_erp_unidades_toca on erp_unidades_medida;
create trigger trg_erp_unidades_toca after update on erp_unidades_medida for each row execute function erp_tocar_productos_de_unidad();

-- Crear, editar o eliminar una unidad de medida (administración y encargada de depósito). Idempotente.
-- p = { id, nombre, equivalencia, eliminado }. La unidad base no se toca. No se elimina si algún producto la usa.
create or replace function erp_guardar_unidad(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_nombre text := lower(trim(coalesce(p ->> 'nombre', '')));
  v_eliminado boolean := coalesce((p ->> 'eliminado')::boolean, false);
begin
  if not erp_es_rol('admin', 'enc_deposito') then
    raise exception 'Tu rol no puede modificar las unidades de medida' using errcode = '42501';
  end if;
  if v_id = '00000000-0000-4000-8000-000000000001' then
    raise exception 'La unidad base no se puede modificar' using errcode = '22023';
  end if;
  if v_nombre = '' then
    raise exception 'La unidad de medida necesita nombre' using errcode = '22023';
  end if;
  if coalesce((p ->> 'equivalencia')::int, 0) < 2 then
    raise exception 'Una unidad de medida equivale a 2 unidades o más' using errcode = '22023';
  end if;
  if v_eliminado and exists (select 1 from erp_producto_presentaciones where unidad_medida_id = v_id) then
    raise exception 'Hay productos que usan esta unidad: quitala de sus presentaciones antes de eliminarla' using errcode = '23503';
  end if;
  if not v_eliminado and exists (select 1 from erp_unidades_medida where lower(nombre) = v_nombre and not eliminado and id <> v_id) then
    raise exception 'Ya existe una unidad de medida llamada “%”', v_nombre using errcode = '23505';
  end if;

  insert into erp_unidades_medida (id, nombre, equivalencia, eliminado)
  values (v_id, v_nombre, (p ->> 'equivalencia')::int, v_eliminado)
  on conflict (id) do update set nombre = excluded.nombre, equivalencia = excluded.equivalencia, eliminado = excluded.eliminado;
  return v_id;
end $$;

-- erp_guardar_producto con presentaciones (misma firma). p suma, opcional:
--   presentaciones: [ { id, unidad_medida_id, precio_usd_cent (null = calculado), orden } ]
-- Sin la clave `presentaciones` (equipo con la versión anterior) las del producto quedan como están. Con ella se reemplazan.
-- Una unidad que no existe todavía en el servidor (se creó en un celular sin señal y aún no llegó) rechaza el envío: se
-- reintenta y pasa cuando llega la unidad. Una unidad eliminada se cambia por la vigente del mismo nombre, o se descarta.
create or replace function erp_guardar_producto(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_cat uuid;
  v_color jsonb;
  v_foto jsonb;
  v_pres jsonb;
  v_unidad uuid;
begin
  if not erp_es_rol('admin', 'enc_deposito') then
    raise exception 'Tu rol no puede modificar el catálogo' using errcode = '42501';
  end if;
  -- Un producto eliminado no revive porque un dispositivo sin señal mande una edición vieja.
  if exists (select 1 from erp_limpiezas where tipo = 'productos' and v_id = any (ids)) then
    return v_id;
  end if;
  -- Un producto tiene un solo color (o ninguno); el stock es del producto.
  if jsonb_array_length(coalesce(p -> 'colores', '[]'::jsonb)) > 1 then
    raise exception 'Un producto tiene un solo color' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p -> 'presentaciones', '[]'::jsonb)) x
              where not exists (select 1 from erp_unidades_medida u where u.id = (x ->> 'unidad_medida_id')::uuid)) then
    raise exception 'Una unidad de medida del producto todavía no llegó al servidor' using errcode = '23503';
  end if;

  if p -> 'categoria' is not null and p -> 'categoria' <> 'null'::jsonb then
    insert into erp_categorias (id, nombre, orden)
    values ((p -> 'categoria' ->> 'id')::uuid, p -> 'categoria' ->> 'nombre', coalesce((p -> 'categoria' ->> 'orden')::int, 0))
    on conflict (id) do update set nombre = excluded.nombre, orden = excluded.orden
    returning id into v_cat;
  end if;

  insert into erp_productos (id, codigo, nombre, categoria_id, descripcion, precio_usd_cent, nuevo, activo)
  values (v_id, p ->> 'codigo', p ->> 'nombre', v_cat, coalesce(p ->> 'descripcion', ''), (p ->> 'precio_usd_cent')::int,
          coalesce((p ->> 'nuevo')::boolean, false), coalesce((p ->> 'activo')::boolean, true))
  on conflict (id) do update set codigo = excluded.codigo, nombre = excluded.nombre, categoria_id = excluded.categoria_id,
    descripcion = excluded.descripcion, precio_usd_cent = excluded.precio_usd_cent, nuevo = excluded.nuevo, activo = excluded.activo;

  update erp_producto_colores set eliminado = true
   where producto_id = v_id
     and id not in (select (c ->> 'id')::uuid from jsonb_array_elements(coalesce(p -> 'colores', '[]'::jsonb)) c);
  for v_color in select * from jsonb_array_elements(coalesce(p -> 'colores', '[]'::jsonb)) loop
    insert into erp_producto_colores (id, producto_id, nombre, hex, orden, eliminado)
    values ((v_color ->> 'id')::uuid, v_id, v_color ->> 'nombre', coalesce(v_color ->> 'hex', '#cccccc'), coalesce((v_color ->> 'orden')::int, 0), false)
    on conflict (id) do update set nombre = excluded.nombre, hex = excluded.hex, orden = excluded.orden, eliminado = false;
  end loop;

  delete from erp_producto_fotos where producto_id = v_id;
  for v_foto in select * from jsonb_array_elements(coalesce(p -> 'fotos', '[]'::jsonb)) loop
    insert into erp_producto_fotos (id, producto_id, orden, ruta)
    values ((v_foto ->> 'id')::uuid, v_id, coalesce((v_foto ->> 'orden')::int, 0), v_foto ->> 'ruta');
  end loop;

  if p ? 'presentaciones' then
    delete from erp_producto_presentaciones where producto_id = v_id;
    for v_pres in select * from jsonb_array_elements(coalesce(p -> 'presentaciones', '[]'::jsonb)) loop
      select case when not u.eliminado then u.id
                  else (select o.id from erp_unidades_medida o where lower(o.nombre) = lower(u.nombre) and not o.eliminado) end
        into v_unidad
        from erp_unidades_medida u where u.id = (v_pres ->> 'unidad_medida_id')::uuid;
      -- La unidad suelta no es una presentación extra (su precio es el del producto).
      continue when v_unidad is null or v_unidad = '00000000-0000-4000-8000-000000000001';
      insert into erp_producto_presentaciones (id, producto_id, unidad_medida_id, precio_usd_cent, orden)
      values ((v_pres ->> 'id')::uuid, v_id, v_unidad, nullif(v_pres ->> 'precio_usd_cent', '')::int, coalesce((v_pres ->> 'orden')::int, 0))
      -- Dos presentaciones que terminan en la misma unidad (por un reemplazo): queda la primera.
      on conflict do nothing;
    end loop;
  end if;
  return v_id;
end $$;

-- erp_registrar_venta con presentaciones (misma firma). Cada ítem suma, opcionales: unidad_medida_id, unidad_nombre y
-- equivalencia (sin ellos: por unidad, como manda un equipo con la versión anterior). `precio_cent` es el precio de UNA
-- presentación en la moneda de la venta; exige cantidades enteras y unidades = cantidad × equivalencia.
create or replace function erp_registrar_venta(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_vendedor uuid := (p ->> 'vendedor_id')::uuid;
  v_descuento bigint := coalesce((p ->> 'descuento_cent')::bigint, 0);
  v_descuento_modo text := nullif(p ->> 'descuento_modo', '');
  v_descuento_porcentaje numeric := nullif(p ->> 'descuento_porcentaje', '')::numeric;
  v_calculado bigint;
  v_item jsonb;
  v_mov jsonb;
begin
  if auth.uid() is null then
    raise exception 'No autenticado' using errcode = '28000';
  end if;
  if not erp_es_rol('admin', 'vendedor', 'enc_tienda', 'enc_ventas') then
    raise exception 'Tu rol no puede registrar ventas' using errcode = '42501';
  end if;
  if v_vendedor <> auth.uid() and not erp_es_rol('admin') then
    raise exception 'La venta debe quedar a nombre de quien la registra' using errcode = '42501';
  end if;
  if (v_descuento > 0 or v_descuento_modo is not null or v_descuento_porcentaje is not null) and not erp_es_rol('admin', 'enc_tienda', 'enc_ventas') then
    raise exception 'Solo la administración o las encargadas de tienda y de ventas pueden aplicar descuentos' using errcode = '42501';
  end if;
  if exists (select 1 from erp_ventas where id = v_id) then
    return v_id;
  end if;
  if coalesce(jsonb_array_length(p -> 'items'), 0) = 0 then
    raise exception 'La venta no tiene productos' using errcode = '22023';
  end if;

  select coalesce(sum(round((i ->> 'cantidad')::numeric * (i ->> 'precio_cent')::bigint)), 0)
    into v_calculado from jsonb_array_elements(p -> 'items') i;
  if v_descuento < 0 or v_descuento > v_calculado then
    raise exception 'El descuento (%) no puede ser mayor que la suma de los productos (%)', v_descuento, v_calculado using errcode = '22023';
  end if;
  if v_descuento_modo = 'porcentaje' and v_descuento <> round(v_calculado * v_descuento_porcentaje / 100) then
    raise exception 'El descuento (%) no coincide con el % por ciento de %', v_descuento, v_descuento_porcentaje, v_calculado using errcode = '22023';
  end if;
  if v_calculado - v_descuento <> (p ->> 'total_cent')::bigint then
    raise exception 'El total (%) no coincide con la suma de los productos (%) menos el descuento (%)', p ->> 'total_cent', v_calculado, v_descuento using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p -> 'items') i
             where (i ->> 'cantidad')::numeric <> trunc((i ->> 'cantidad')::numeric)
                or coalesce((i ->> 'equivalencia')::numeric, 1) < 1
                or coalesce((i ->> 'equivalencia')::numeric, 1) <> trunc(coalesce((i ->> 'equivalencia')::numeric, 1))
                or (i ->> 'unidades')::numeric is distinct from (i ->> 'cantidad')::numeric * coalesce((i ->> 'equivalencia')::numeric, 1)) then
    raise exception 'Cada producto se vende en cantidades enteras de su presentación' using errcode = '22023';
  end if;

  insert into erp_ventas (id, numero, vendedor_id, vendedor_nombre, moneda, tipo_cambio, metodo_pago, cliente_nombre, cliente_telefono,
                           cliente_email, cliente_direccion, metodo_entrega, retira_nombre, total_cent, creada_en,
                           descuento_modo, descuento_porcentaje, descuento_cent)
  values (v_id, p ->> 'numero', v_vendedor, coalesce(p ->> 'vendedor_nombre', ''), (p ->> 'moneda')::erp_moneda, (p ->> 'tipo_cambio')::numeric,
          (p ->> 'metodo_pago')::erp_metodo_pago, coalesce(p ->> 'cliente_nombre', ''), coalesce(p ->> 'cliente_telefono', ''),
          coalesce(p ->> 'cliente_email', ''), coalesce(p ->> 'cliente_direccion', ''), nullif(p ->> 'metodo_entrega', ''), coalesce(p ->> 'retira_nombre', ''),
          (p ->> 'total_cent')::bigint, (p ->> 'creada_en')::timestamptz,
          v_descuento_modo, v_descuento_porcentaje, v_descuento);

  -- Un dispositivo sin señal pudo vender un producto (o en una unidad) que mientras tanto se eliminó: el ítem queda con la
  -- copia (código, nombre, color, presentación) y sin vínculo, y no se descuenta stock de algo que ya no existe.
  for v_item in select * from jsonb_array_elements(p -> 'items') loop
    insert into erp_venta_items (id, venta_id, producto_id, color_id, codigo, nombre, color_nombre, cantidad, unidad, unidades, precio_cent, subtotal_cent,
                                 unidad_medida_id, unidad_nombre, equivalencia)
    values ((v_item ->> 'id')::uuid, v_id,
            (select id from erp_productos where id = (v_item ->> 'producto_id')::uuid),
            (select id from erp_producto_colores where id = (v_item ->> 'color_id')::uuid), v_item ->> 'codigo', v_item ->> 'nombre',
            v_item ->> 'color_nombre', (v_item ->> 'cantidad')::numeric, 'unidad', (v_item ->> 'unidades')::int,
            (v_item ->> 'precio_cent')::bigint, (v_item ->> 'subtotal_cent')::bigint,
            (select id from erp_unidades_medida where id = nullif(v_item ->> 'unidad_medida_id', '')::uuid),
            coalesce(nullif(trim(v_item ->> 'unidad_nombre'), ''), 'unidad'), coalesce((v_item ->> 'equivalencia')::int, 1));
  end loop;

  -- Los movimientos conservan el id que les puso el dispositivo: así, al descargar, no se cuentan dos veces.
  for v_mov in select * from jsonb_array_elements(coalesce(p -> 'movimientos', '[]'::jsonb)) loop
    if (v_mov ->> 'delta')::int >= 0 then
      raise exception 'Un movimiento de venta debe restar stock' using errcode = '22023';
    end if;
    continue when not exists (select 1 from erp_productos where id = (v_mov ->> 'producto_id')::uuid);
    insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, motivo, usuario_id, venta_id, creado_en)
    values ((v_mov ->> 'id')::uuid, (v_mov ->> 'producto_id')::uuid, (select id from erp_producto_colores where id = (v_mov ->> 'color_id')::uuid), 'venta', (v_mov ->> 'delta')::int,
            coalesce(v_mov ->> 'motivo', ''), v_vendedor, v_id, (v_mov ->> 'creado_en')::timestamptz);
  end loop;

  return v_id;
end $$;

-- El equipo (miembros) lee unidades y presentaciones; se escriben solo con erp_guardar_unidad y erp_guardar_producto.
alter table erp_unidades_medida enable row level security;
alter table erp_producto_presentaciones enable row level security;
drop policy if exists "erp_unidades_leer" on erp_unidades_medida;
create policy "erp_unidades_leer" on erp_unidades_medida for select to authenticated using (erp_es_miembro());
drop policy if exists "erp_presentaciones_leer" on erp_producto_presentaciones;
create policy "erp_presentaciones_leer" on erp_producto_presentaciones for select to authenticated using (erp_es_miembro());
revoke all on table erp_unidades_medida, erp_producto_presentaciones from public, anon, authenticated;
grant select on erp_unidades_medida, erp_producto_presentaciones to authenticated;
revoke all on function erp_guardar_unidad(jsonb), erp_tocar_productos_de_unidad() from public, anon, authenticated;
grant execute on function erp_guardar_unidad(jsonb) to authenticated;

update proyectos set tablas = tablas || '["erp_unidades_medida","erp_producto_presentaciones"]'::jsonb
 where identificador = 'erp' and not (tablas ? 'erp_unidades_medida');

-- ── 2026-12-07 · Contraseña visible para el superadmin ─────────────────────────
-- Pedido de la dueña: ver la contraseña de cada persona para poder entrar con su perfil. Supabase Auth la guarda cifrada
-- (no se puede leer), así que se guarda aparte la que pone el superadmin al crear o restablecer (nadie cambia la suya
-- desde la app). Igual que erp_perfiles_ci: RLS solo superadmin, sin escritura directa y NO viaja a los celulares (se pide
-- con conexión al abrir Usuarios). erp_ver_claves dice además si sigue vigente: si alguien la cambió por fuera de la app,
-- la guardada ya no sirve y la pantalla avisa para restablecerla.
create table if not exists erp_perfiles_clave (
  perfil_id uuid primary key references erp_perfiles (id) on delete cascade,
  clave text not null check (length(clave) between 6 and 200),
  updated_at timestamptz not null default clock_timestamp()
);
alter table erp_perfiles_clave enable row level security;
drop policy if exists "erp_perfiles_clave_leer" on erp_perfiles_clave;
create policy "erp_perfiles_clave_leer" on erp_perfiles_clave for select to authenticated using (erp_es_rol('superadmin'));
revoke all on table erp_perfiles_clave from public, anon, authenticated;
grant select on erp_perfiles_clave to authenticated;

-- Interna (sin permiso para nadie): la llaman erp_crear_usuario y erp_cambiar_clave.
create or replace function erp_guardar_clave_visible(p_id uuid, p_clave text) returns void
language sql security definer set search_path = public as $$
  insert into erp_perfiles_clave (perfil_id, clave) values (p_id, p_clave)
  on conflict (perfil_id) do update set clave = excluded.clave, updated_at = clock_timestamp();
$$;

create or replace function erp_crear_usuario(p_usuario text, p_nombre text, p_rol erp_rol_usuario, p_clave text, p_telefono text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  v_id := erp_crear_usuario_interno(p_usuario, p_nombre, p_rol, p_clave, p_telefono);
  perform erp_guardar_clave_visible(v_id, p_clave);
  return v_id;
end $$;

create or replace function erp_cambiar_clave(p_id uuid, p_clave text) returns void
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  if length(coalesce(p_clave, '')) < 6 then
    raise exception 'La contraseña debe tener al menos 6 caracteres' using errcode = '22023';
  end if;
  update auth.users set encrypted_password = crypt(p_clave, gen_salt('bf')), updated_at = now() where id = p_id;
  if not found then
    raise exception 'Ese usuario ya no existe' using errcode = '02000';
  end if;
  perform erp_guardar_clave_visible(p_id, p_clave);
end $$;

-- Las contraseñas guardadas y si siguen siendo las de Auth: [{ perfil_id, clave, vigente }]. Solo el superadmin.
create or replace function erp_ver_claves() returns jsonb
language plpgsql security definer set search_path = public, extensions, auth as $$
begin
  if not erp_es_rol('superadmin') then
    raise exception 'Solo el superadmin puede gestionar usuarios' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('perfil_id', c.perfil_id, 'clave', c.clave,
                                        'vigente', coalesce(u.encrypted_password = crypt(c.clave, u.encrypted_password), false)))
      from erp_perfiles_clave c join auth.users u on u.id = c.perfil_id), '[]'::jsonb);
end $$;

-- Quien hoy entra con su CI (contraseña = CI guardado) ya tiene su contraseña visible. Solo donde existe Auth con pgcrypto.
do $$
begin
  if to_regprocedure('extensions.crypt(text,text)') is not null
     and exists (select 1 from information_schema.columns where table_schema = 'auth' and table_name = 'users' and column_name = 'encrypted_password') then
    execute $q$
      insert into erp_perfiles_clave (perfil_id, clave)
      select ci.perfil_id, ci.ci from erp_perfiles_ci ci join auth.users u on u.id = ci.perfil_id
       where u.encrypted_password = extensions.crypt(ci.ci, u.encrypted_password)
      on conflict (perfil_id) do nothing $q$;
  end if;
end $$;

revoke all on function erp_guardar_clave_visible(uuid, text), erp_ver_claves() from public, anon, authenticated;
grant execute on function erp_ver_claves() to authenticated;

update proyectos set tablas = tablas || '["erp_perfiles_clave"]'::jsonb
 where identificador = 'erp' and not (tablas ? 'erp_perfiles_clave');
