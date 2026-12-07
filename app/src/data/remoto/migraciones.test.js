// Prueba las migraciones de supabase/migrations contra un Postgres real en memoria (PGlite):
// esquema, permisos por rol (RLS), funciones de venta/anulación/producto y vista pública.
// En Supabase real existen auth.uid(), los roles anon/authenticated y Storage; acá se simulan con un stub mínimo.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const esquema = readFileSync(fileURLToPath(new URL('../../../supabase/erp_schema.sql', import.meta.url)), 'utf8')

const STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean default false);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
`

const U = {
  admin: '00000000-0000-4000-8000-000000000001',
  alex: '00000000-0000-4000-8000-000000000002',
  bruno: '00000000-0000-4000-8000-000000000003',
  monica: '00000000-0000-4000-8000-000000000004',
  paula: '00000000-0000-4000-8000-000000000005',
  julia: '00000000-0000-4000-8000-000000000006',
  intruso: '00000000-0000-4000-8000-000000000007',
}
const CAT = '10000000-0000-4000-8000-000000000001'
const PROD = '20000000-0000-4000-8000-000000000001'
const ROJO = '30000000-0000-4000-8000-000000000001'
const AZUL = '30000000-0000-4000-8000-000000000002'
let n = 0
const uuid = () => `a0000000-0000-4000-8000-${String(++n).padStart(12, '0')}`

let db
const como = async (usuario, fn) => {
  await db.exec(`set role ${usuario ? 'authenticated' : 'anon'}; select set_config('request.jwt.claim.sub', '${usuario ?? ''}', false);`)
  try {
    return await fn()
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`)
  }
}
const q = async (sql, params) => (await db.query(sql, params)).rows
const stockDe = async (color) => (await q('select coalesce(sum(delta), 0)::int as s from erp_movimientos_stock where color_id = $1', [color]))[0].s

const venta = (extra = {}) => {
  const idVenta = uuid()
  return {
    id: idVenta,
    numero: 'NV-AM-0001',
    vendedor_id: U.alex,
    vendedor_nombre: 'Alex Molina',
    moneda: 'usd',
    tipo_cambio: 1,
    metodo_pago: 'efectivo',
    cliente_nombre: 'Ana',
    cliente_telefono: '',
    total_cent: 24 * 1000 + 12 * 500,
    creada_en: '2026-10-08T15:00:00Z',
    items: [
      { id: uuid(), producto_id: PROD, color_id: ROJO, codigo: 'MN-001', nombre: 'Blusa', color_nombre: 'Rojo', cantidad: 24, unidad: 'unidad', unidades: 24, precio_cent: 1000, subtotal_cent: 24000 },
      { id: uuid(), producto_id: PROD, color_id: AZUL, codigo: 'MN-001', nombre: 'Blusa', color_nombre: 'Azul', cantidad: 12, unidad: 'unidad', unidades: 12, precio_cent: 500, subtotal_cent: 6000 },
    ],
    movimientos: [
      { id: uuid(), producto_id: PROD, color_id: ROJO, delta: -24, motivo: 'NV-AM-0001', creado_en: '2026-10-08T15:00:00Z' },
      { id: uuid(), producto_id: PROD, color_id: AZUL, delta: -12, motivo: 'NV-AM-0001', creado_en: '2026-10-08T15:00:00Z' },
    ],
    ...extra,
  }
}
const registrar = (usuario, v) => como(usuario, () => q('select erp_registrar_venta($1::jsonb) as id', [JSON.stringify(v)]))

beforeAll(async () => {
  db = new PGlite()
  await db.exec(STUB)
  await db.exec(esquema)
  await db.exec(esquema) // idempotente: correrlo dos veces no puede romper nada ni duplicar nada
  // Las personas del equipo las da de alta la administración con erp_configurar_usuario (no hay alta automática).
  const usuario = async (id, nombre, rol, iniciales) => {
    const email = `${nombre.toLowerCase().replaceAll(' ', '.')}@test.local`
    await q('insert into auth.users (id, email) values ($1, $2)', [id, email])
    if (rol) await q('select erp_configurar_usuario($1, $2, $3, $4)', [email, rol, nombre, iniciales])
  }
  await usuario(U.admin, 'Nadia', 'admin', 'NT')
  await usuario(U.alex, 'Alex Molina', 'vendedor', 'AR')
  await usuario(U.bruno, 'Bruno Acuña', 'vendedor', 'BR')
  await usuario(U.monica, 'Mónica Cáceres', 'enc_deposito', 'MC')
  await usuario(U.paula, 'Paula Acosta', 'enc_tienda', 'PA')
  await usuario(U.julia, 'Julia Castro', 'enc_ventas', 'JE')
  // Usuario de Auth sin perfil (otro proyecto en la misma instancia o alguien que se registró solo): NO es del equipo.
  await usuario(U.intruso, 'Intruso', null)
  // Catálogo base cargado por la administración, usando la función real.
  await como(U.admin, () =>
    q('select erp_guardar_producto($1::jsonb)', [
      JSON.stringify({
        id: PROD, codigo: 'MN-001', nombre: 'Blusa', categoria: { id: CAT, nombre: 'BLUSAS', orden: 1 }, descripcion: 'x', precio_usd_cent: 10000, nuevo: true, activo: true,
        colores: [{ id: ROJO, nombre: 'Rojo', hex: '#c00', orden: 0 }],
        fotos: [{ id: uuid(), orden: 0, ruta: 'MN-001/a.jpg' }, { id: uuid(), orden: 1, ruta: 'MN-001/b.jpg' }],
      }),
    ]),
  )
  // Un segundo color "de antes" (cuando un producto podía tener varios): datos viejos que la app nueva tiene que tolerar.
  await q("insert into erp_producto_colores (id, producto_id, nombre, hex, orden) values ($1, $2, 'Azul', '#00c', 1)", [AZUL, PROD])
  await como(U.monica, async () => {
    for (const color of [ROJO, AZUL]) {
      await q("insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, motivo, usuario_id, creado_en) values ($1, $2, $3, 'entrada', 100, 'inicial', $4, now())", [uuid(), PROD, color, U.monica])
    }
  })
}, 60_000)

afterAll(async () => db?.close())

describe('esquema, usuarios sin perfil y alta de usuarios', () => {
  it('es idempotente y registra el proyecto en la tabla maestra', async () => {
    expect((await q("select count(*)::int as c from proyectos where identificador = 'erp'"))[0].c).toBe(1)
    expect((await q('select count(*)::int as c from erp_config'))[0].c).toBeGreaterThanOrEqual(6)
    const [{ tablas }] = await q("select tablas from proyectos where identificador = 'erp'")
    expect(tablas).toContain('erp_ventas')
    expect(tablas).toContain('bucket:erp_productos')
  })

  it('crea solo objetos con prefijo erp_ (y la tabla maestra): no toca nada de otros proyectos', async () => {
    const tablas = await q("select tablename from pg_tables where schemaname = 'public' order by 1")
    expect(tablas.map((t) => t.tablename).filter((t) => !t.startsWith('erp_'))).toEqual(['proyectos'])
    const funciones = await q("select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1")
    expect(funciones.map((f) => f.proname).filter((f) => !f.startsWith('erp_'))).toEqual(['set_actualizado'])
    // Nada colgado de auth.users: un usuario creado por otra vía no se convierte en vendedor.
    expect((await q("select count(*)::int as c from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'auth' and not t.tgisinternal"))[0].c).toBe(0)
  })

  it('un usuario nuevo NO recibe perfil automático; solo existen los dados de alta por la administración', async () => {
    const perfiles = Object.fromEntries((await q('select id, rol, iniciales from erp_perfiles')).map((p) => [p.id, p]))
    expect(perfiles[U.alex]).toMatchObject({ rol: 'vendedor', iniciales: 'AR' })
    expect(perfiles[U.monica].rol).toBe('enc_deposito')
    expect(perfiles[U.intruso]).toBeUndefined()
  })

  it('quien no es miembro (usuario de otro proyecto) no ve nada y no puede operar', async () => {
    for (const tabla of ['erp_productos', 'erp_producto_colores', 'erp_producto_fotos', 'erp_categorias', 'erp_movimientos_stock', 'erp_ventas', 'erp_venta_items', 'erp_perfiles', 'erp_config']) {
      expect(await como(U.intruso, () => q(`select * from ${tabla}`)), tabla).toHaveLength(0)
    }
    await expect(registrar(U.intruso, venta({ vendedor_id: U.intruso }))).rejects.toThrow(/no puede registrar ventas/)
    await expect(como(U.intruso, () => q("select erp_guardar_producto('{}'::jsonb)"))).rejects.toThrow(/no puede modificar el catálogo/)
    await expect(como(U.intruso, () => q("insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, usuario_id, creado_en) values (gen_random_uuid(), $1, $2, 'entrada', 5, $3, now())", [PROD, ROJO, U.intruso]))).rejects.toThrow(/row-level security/)
  })
})

describe('alta de usuarios', () => {
  it('configurar_usuario asigna rol, nombre e iniciales; es repetible', async () => {
    const id = '00000000-0000-4000-8000-0000000000aa'
    await q("insert into auth.users (id, email) values ($1, 'Nueva.Persona@Ejemplo.com')", [id])
    await q("select erp_configurar_usuario('nueva.persona@ejemplo.com', 'enc_ventas', ' Ana Pérez ', 'ap', '5917000')")
    await q("select erp_configurar_usuario('NUEVA.PERSONA@ejemplo.com', 'enc_ventas', 'Ana Pérez', 'AP')")
    const filas = await q('select nombre, iniciales, rol, telefono, activo from erp_perfiles where id = $1', [id])
    expect(filas).toEqual([{ nombre: 'Ana Pérez', iniciales: 'AP', rol: 'enc_ventas', telefono: '5917000', activo: true }])
  })

  it('dos personas no pueden compartir iniciales (romperían la numeración de notas)', async () => {
    await q("insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000b1', 'otra@ejemplo.com'), ('00000000-0000-4000-8000-0000000000b2', 'otra2@ejemplo.com')")
    await q("select erp_configurar_usuario('otra@ejemplo.com', 'vendedor', 'Otra', 'ZZ')")
    await expect(q("select erp_configurar_usuario('otra2@ejemplo.com', 'vendedor', 'Otra Dos', 'zz')")).rejects.toThrow(/duplicate key|unique/)
  })

  it('avisa si el correo no existe y NO la puede llamar nadie desde la app', async () => {
    await expect(q("select erp_configurar_usuario('nadie@ejemplo.com', 'admin', 'X', 'X')")).rejects.toThrow(/No existe un usuario/)
    // Si un vendedor pudiera llamarla, se haría administrador: debe estar bloqueado.
    await expect(como(U.alex, () => q("select erp_configurar_usuario('alex@test.local', 'admin', 'Alex', 'AM')"))).rejects.toThrow(/permission denied/)
    await expect(como(null, () => q("select erp_configurar_usuario('alex@test.local', 'admin', 'Alex', 'AM')"))).rejects.toThrow(/permission denied/)
    expect((await q('select rol from erp_perfiles where id = $1', [U.alex]))[0].rol).toBe('vendedor')
  })
})

describe('catálogo', () => {
  it('guardar_producto: la encargada de depósito puede, un vendedor no', async () => {
    const p = JSON.stringify({ id: uuid(), codigo: 'MN-002', nombre: 'Falda', categoria: null, precio_usd_cent: 5000, colores: [], fotos: [] })
    await como(U.monica, () => q('select erp_guardar_producto($1::jsonb)', [p]))
    await expect(como(U.alex, () => q('select erp_guardar_producto($1::jsonb)', [p]))).rejects.toThrow(/no puede modificar el catálogo/)
  })

  it('un producto tiene un solo color', async () => {
    const p = JSON.stringify({ id: uuid(), codigo: 'MN-051', nombre: 'Top', categoria: null, precio_usd_cent: 3000, colores: [{ id: uuid(), nombre: 'Verde' }, { id: uuid(), nombre: 'Rojo' }], fotos: [] })
    await expect(como(U.admin, () => q('select erp_guardar_producto($1::jsonb)', [p]))).rejects.toThrow(/un solo color/)
  })

  it('cambiar el color marca el anterior eliminado (no lo borra) y las fotos se reemplazan', async () => {
    const prod = uuid()
    const verde = uuid()
    const amarillo = uuid()
    const base = { id: prod, codigo: 'MN-050', nombre: 'Short', categoria: null, precio_usd_cent: 3000 }
    await como(U.admin, () => q('select erp_guardar_producto($1::jsonb)', [JSON.stringify({ ...base, colores: [{ id: amarillo, nombre: 'Amarillo' }], fotos: [{ id: uuid(), orden: 0, ruta: 'a.jpg' }, { id: uuid(), orden: 1, ruta: 'b.jpg' }] })]))
    await como(U.admin, () => q('select erp_guardar_producto($1::jsonb)', [JSON.stringify({ ...base, colores: [{ id: verde, nombre: 'Verde' }], fotos: [{ id: uuid(), orden: 0, ruta: 'c.jpg' }] })]))
    const colores = await q('select nombre, eliminado from erp_producto_colores where producto_id = $1 order by nombre', [prod])
    expect(colores).toEqual([{ nombre: 'Amarillo', eliminado: true }, { nombre: 'Verde', eliminado: false }])
    expect((await q('select ruta from erp_producto_fotos where producto_id = $1', [prod])).map((f) => f.ruta)).toEqual(['c.jpg'])
  })

  it('cambiar colores o fotos avanza el updated_at del producto (descarga incremental)', async () => {
    const [{ antes }] = await q('select updated_at as antes from erp_productos where id = $1', [PROD])
    // Nadie edita colores por UPDATE directo (lo hace guardar_producto): se prueba con el propietario, como lo haría la función.
    await q("update erp_producto_colores set hex = '#abcdef' where id = $1", [ROJO])
    const [{ despues }] = await q('select updated_at as despues from erp_productos where id = $1', [PROD])
    expect(new Date(despues).getTime()).toBeGreaterThan(new Date(antes).getTime())
  })
})

describe('lectura según el rol', () => {
  it('cada vendedor ve solo sus ventas; administración y encargadas ven todas', async () => {
    await registrar(U.alex, venta())
    await registrar(U.bruno, venta({ vendedor_id: U.bruno, vendedor_nombre: 'Bruno', numero: 'NV-BA-0001' }))
    const ver = (u) => como(u, async () => (await q('select numero from erp_ventas order by numero')).map((x) => x.numero))
    expect(await ver(U.alex)).toEqual(['NV-AM-0001'])
    expect(await ver(U.bruno)).toEqual(['NV-BA-0001'])
    for (const u of [U.admin, U.paula, U.julia]) expect((await ver(u)).length).toBeGreaterThanOrEqual(2)
    expect(await ver(U.monica)).toEqual([])
    const items = await como(U.alex, () => q('select count(*)::int as c from erp_venta_items'))
    expect(items[0].c).toBe(2)
  })

  it('nadie escribe ventas por INSERT/UPDATE directo', async () => {
    await expect(como(U.alex, () => q("insert into erp_ventas (id, numero, vendedor_id, moneda, tipo_cambio, metodo_pago, total_cent, creada_en) values ($1, 'X', $2, 'usd', 1, 'efectivo', 0, now())", [uuid(), U.alex]))).rejects.toThrow(/permission denied|row-level security/)
    await expect(como(U.admin, () => q("update erp_ventas set total_cent = 1"))).rejects.toThrow(/permission denied/)
    await expect(como(U.admin, () => q('delete from erp_ventas'))).rejects.toThrow(/permission denied/)
  })
})

describe('registrar_venta', () => {
  it('descuenta stock, es idempotente y conserva los ids de los movimientos', async () => {
    const antesRojo = await stockDe(ROJO)
    const v = venta({ numero: 'NV-AM-0002' })
    const [{ id }] = await registrar(U.alex, v)
    expect(id).toBe(v.id)
    expect(await stockDe(ROJO)).toBe(antesRojo - 24)
    await registrar(U.alex, v)
    await registrar(U.alex, v)
    expect(await stockDe(ROJO)).toBe(antesRojo - 24)
    expect((await q('select count(*)::int as c from erp_ventas where id = $1', [v.id]))[0].c).toBe(1)
    expect((await q('select count(*)::int as c from erp_movimientos_stock where id = $1', [v.movimientos[0].id]))[0].c).toBe(1)
    expect((await q('select tipo, venta_id, usuario_id from erp_movimientos_stock where id = $1', [v.movimientos[0].id]))[0]).toEqual({ tipo: 'venta', venta_id: v.id, usuario_id: U.alex })
  })

  it('rechaza ventas a nombre de otra persona, de roles sin permiso, sin sesión, vacías o con total distinto', async () => {
    await expect(registrar(U.alex, venta({ vendedor_id: U.bruno }))).rejects.toThrow(/a nombre de quien la registra/)
    await expect(registrar(U.monica, venta({ vendedor_id: U.monica }))).rejects.toThrow(/no puede registrar ventas/)
    await expect(registrar(null, venta())).rejects.toThrow(/No autenticado|permission denied/)
    await expect(registrar(U.alex, venta({ items: [], total_cent: 0 }))).rejects.toThrow(/no tiene productos/)
    await expect(registrar(U.alex, venta({ total_cent: 1 }))).rejects.toThrow(/no coincide/)
    const porDocena = venta({ numero: 'NV-AM-0097' })
    porDocena.items[0] = { ...porDocena.items[0], unidad: 'docena', cantidad: 2, unidades: 24, precio_cent: 12000 }
    await expect(registrar(U.alex, porDocena)).rejects.toThrow(/cantidades enteras de su presentación/)
    const fraccion = venta({ numero: 'NV-AM-0098', total_cent: 24 * 1000 + 12 * 500 + 500 })
    fraccion.items[0] = { ...fraccion.items[0], cantidad: 24.5, subtotal_cent: 24500 }
    await expect(registrar(U.alex, fraccion)).rejects.toThrow(/cantidades enteras de su presentación/)
    const malo = venta()
    malo.movimientos[0].delta = 24
    await expect(registrar(U.alex, malo)).rejects.toThrow(/debe restar stock/)
    // lo fallido no deja nada a medias
    expect((await q('select count(*)::int as c from erp_ventas where id = $1', [malo.id]))[0].c).toBe(0)
  })

  it('descuento: solo administración y encargadas de tienda y de ventas; exige que el total cierre y rechaza lo incoherente', async () => {
    const subtotal = 24 * 1000 + 12 * 500
    const numero = (n) => `NV-AM-07${n}`
    const fila = async (id) => (await q('select descuento_modo, descuento_porcentaje::float as pct, descuento_cent::int as cent, total_cent::int as total from erp_ventas where id = $1', [id]))[0]

    // Un vendedor no puede aplicar descuentos, pero sí vender sin descuento (o desde una app vieja sin las claves).
    await expect(registrar(U.alex, venta({ numero: numero(0), descuento_modo: 'monto', descuento_cent: 1000, total_cent: subtotal - 1000 }))).rejects.toThrow(/Solo la administración o las encargadas/)
    const vieja = venta({ numero: numero(3) })
    await registrar(U.admin, vieja)
    expect(await fila(vieja.id)).toEqual({ descuento_modo: null, pct: null, cent: 0, total: subtotal })

    const monto = venta({ vendedor_id: U.paula, numero: numero(1), descuento_modo: 'monto', descuento_cent: 1000, total_cent: subtotal - 1000 })
    await registrar(U.paula, monto)
    expect(await fila(monto.id)).toEqual({ descuento_modo: 'monto', pct: null, cent: 1000, total: subtotal - 1000 })

    const pct = venta({ vendedor_id: U.julia, numero: numero(2), descuento_modo: 'porcentaje', descuento_porcentaje: 12.5, descuento_cent: 3750, total_cent: subtotal - 3750 })
    await registrar(U.julia, pct)
    expect(await fila(pct.id)).toEqual({ descuento_modo: 'porcentaje', pct: 12.5, cent: 3750, total: subtotal - 3750 })

    const adm = venta({ numero: numero(10), descuento_modo: 'monto', descuento_cent: 500, total_cent: subtotal - 500 })
    await registrar(U.admin, adm)
    expect(await fila(adm.id)).toEqual({ descuento_modo: 'monto', pct: null, cent: 500, total: subtotal - 500 })

    await expect(registrar(U.paula, venta({ vendedor_id: U.paula, numero: numero(4), descuento_modo: 'monto', descuento_cent: 1000 }))).rejects.toThrow(/no coincide/)
    await expect(registrar(U.paula, venta({ vendedor_id: U.paula, numero: numero(5), descuento_modo: 'monto', descuento_cent: subtotal + 1, total_cent: 0 }))).rejects.toThrow(/no puede ser mayor/)
    await expect(registrar(U.paula, venta({ vendedor_id: U.paula, numero: numero(6), descuento_modo: 'monto', descuento_cent: -1, total_cent: subtotal + 1 }))).rejects.toThrow(/no puede ser mayor/)
    await expect(registrar(U.paula, venta({ vendedor_id: U.paula, numero: numero(7), descuento_modo: 'porcentaje', descuento_porcentaje: 10, descuento_cent: 1000, total_cent: subtotal - 1000 }))).rejects.toThrow(/por ciento/)
    await expect(registrar(U.paula, venta({ vendedor_id: U.paula, numero: numero(8), descuento_cent: 1000, total_cent: subtotal - 1000 }))).rejects.toThrow(/check constraint/)
    await expect(registrar(U.paula, venta({ vendedor_id: U.paula, numero: numero(9), descuento_modo: 'monto' }))).rejects.toThrow(/check constraint/)

    // Queda quién aplicó el descuento (quien registró la venta) y cuándo.
    expect((await q('select descuento_por, descuento_en from erp_ventas where id = $1', [pct.id]))[0]).toEqual({ descuento_por: U.julia, descuento_en: new Date(pct.creada_en) })
    expect((await q('select descuento_por_nombre from erp_ventas where id = $1', [adm.id]))[0].descuento_por_nombre).toBe('Nadia')
    expect((await q('select descuento_por, descuento_por_nombre, descuento_en from erp_ventas where id = $1', [vieja.id]))[0]).toEqual({ descuento_por: null, descuento_por_nombre: '', descuento_en: null })
  })

  it('la administradora puede registrar a nombre de otra persona', async () => {
    const v = venta({ numero: 'NV-AM-0099', vendedor_id: U.alex })
    await registrar(U.admin, v)
    expect((await q('select vendedor_id from erp_ventas where id = $1', [v.id]))[0].vendedor_id).toBe(U.alex)
  })
})

describe('anular_venta', () => {
  it('administración y encargadas de tienda y de ventas, con motivo; devuelve el stock y es idempotente', async () => {
    const v = venta({ numero: 'NV-AM-0003' })
    await registrar(U.alex, v)
    const stockVendida = await stockDe(ROJO)
    const anulacion = { id: v.id, motivo: 'Error de carga', anulada_en: '2026-10-08T16:00:00Z', movimientos: [{ id: uuid(), producto_id: PROD, color_id: ROJO, delta: 24, motivo: 'Anulación', creado_en: '2026-10-08T16:00:00Z' }] }
    const anular = (u, p) => como(u, () => q('select erp_anular_venta($1::jsonb)', [JSON.stringify(p)]))
    await expect(anular(U.alex, anulacion)).rejects.toThrow(/Solo la administración/)
    await expect(anular(U.monica, anulacion)).rejects.toThrow(/Solo la administración/)
    await expect(anular(U.admin, { ...anulacion, motivo: '  ' })).rejects.toThrow(/motivo/)
    await anular(U.admin, anulacion)
    await anular(U.admin, anulacion)
    expect(await stockDe(ROJO)).toBe(stockVendida + 24)
    const [fila] = await q('select estado, anulacion_motivo from erp_ventas where id = $1', [v.id])
    expect(fila).toEqual({ estado: 'anulada', anulacion_motivo: 'Error de carga' })

    const v2 = venta({ numero: 'NV-AM-0004' })
    await registrar(U.alex, v2)
    const stockVendida2 = await stockDe(ROJO)
    await anular(U.paula, { ...anulacion, id: v2.id, movimientos: [{ ...anulacion.movimientos[0], id: uuid() }] })
    expect(await stockDe(ROJO)).toBe(stockVendida2 + 24)

    const v3 = venta({ numero: 'NV-AM-0005' })
    await registrar(U.alex, v3)
    const stockVendida3 = await stockDe(ROJO)
    await anular(U.julia, { ...anulacion, id: v3.id, movimientos: [{ ...anulacion.movimientos[0], id: uuid() }] })
    expect(await stockDe(ROJO)).toBe(stockVendida3 + 24)
  })
})

describe('descontar_venta', () => {
  const descontar = (u, p) => como(u, () => q('select erp_descontar_venta($1::jsonb)', [JSON.stringify(p)]))
  const fila = async (id) => (await q('select descuento_modo as modo, descuento_porcentaje::float as pct, descuento_cent::int as cent, total_cent::int as total, descuento_por as por, descuento_por_nombre as nombre, descuento_en as en from erp_ventas where id = $1', [id]))[0]
  const subtotal = 24 * 1000 + 12 * 500

  it('la encargada descuenta la nota de un vendedor; queda quién y cuándo; cambiar y quitar recalculan el total', async () => {
    const v = venta({ numero: 'NV-AM-0081' })
    await registrar(U.alex, v)
    await descontar(U.paula, { id: v.id, descuento_modo: 'porcentaje', descuento_porcentaje: 10, descuento_cent: 3000, descuento_en: '2026-10-08T17:00:00Z' })
    expect(await fila(v.id)).toEqual({ modo: 'porcentaje', pct: 10, cent: 3000, total: subtotal - 3000, por: U.paula, nombre: 'Paula Acosta', en: new Date('2026-10-08T17:00:00Z') })
    // Cambiarlo: el subtotal sale de lo que suman los productos, no del total ya descontado. Idempotente.
    const monto = { id: v.id, descuento_modo: 'monto', descuento_cent: 1000, descuento_en: '2026-10-08T18:00:00Z' }
    await descontar(U.julia, monto)
    await descontar(U.julia, monto)
    expect(await fila(v.id)).toMatchObject({ modo: 'monto', pct: null, cent: 1000, total: subtotal - 1000, por: U.julia })
    await descontar(U.admin, { id: v.id, descuento_modo: null, descuento_cent: 0 })
    expect(await fila(v.id)).toEqual({ modo: null, pct: null, cent: 0, total: subtotal, por: null, nombre: '', en: null })
  })

  it('aplicada sobre la base de producción: no toca ninguna venta, ítem ni movimiento y solo completa quién/cuándo; correrla de nuevo no cambia nada', async () => {
    // En producción se corre solo esta sección (el resto del archivo ya está aplicado).
    const SECCION = esquema.slice(esquema.indexOf('-- ── 2026-11-07 · Descuentos'))
    // Base de producción antes de esta migración: sin las columnas ni el trigger, con ventas de vendedores con y sin descuento y una anulada.
    await db.exec('drop trigger erp_ventas_autor_descuento on erp_ventas; alter table erp_ventas drop column descuento_por, drop column descuento_por_nombre, drop column descuento_en')
    const conDesc = venta({ numero: 'NV-AM-0091', descuento_modo: 'porcentaje', descuento_porcentaje: 10, descuento_cent: 3000, total_cent: subtotal - 3000 })
    const sinDesc = venta({ numero: 'NV-AM-0092' })
    const anulada = venta({ numero: 'NV-AM-0093', descuento_modo: 'monto', descuento_cent: 700, total_cent: subtotal - 700 })
    // Como en producción: las notas con descuento las registró la administración (a nombre de quien vendió).
    for (const v of [conDesc, sinDesc, anulada]) await registrar(U.admin, v)
    await como(U.admin, () => q('select erp_anular_venta($1::jsonb)', [JSON.stringify({ id: anulada.id, motivo: 'x', movimientos: [] })]))

    const foto = async () => ({
      ventas: await q(`select id, numero, vendedor_id, vendedor_nombre, moneda, tipo_cambio::text, metodo_pago, cliente_nombre, total_cent::text, descuento_modo, descuento_porcentaje::text,
                         descuento_cent::text, estado, anulada_en, anulacion_motivo, comision_pagada, comprobante_completado, creada_en from erp_ventas order by id`),
      items: await q('select * from erp_venta_items order by id'),
      movimientos: await q('select * from erp_movimientos_stock order by id'),
    })
    const antes = await foto()
    await db.exec(SECCION)
    expect(await foto()).toEqual(antes)
    const autor = async (id) => (await q('select descuento_por as por, descuento_por_nombre as nombre, descuento_en as en from erp_ventas where id = $1', [id]))[0]
    expect(await autor(conDesc.id)).toEqual({ por: U.alex, nombre: 'Alex Molina', en: new Date(conDesc.creada_en) })
    expect(await autor(anulada.id)).toEqual({ por: U.alex, nombre: 'Alex Molina', en: new Date(anulada.creada_en) })
    expect(await autor(sinDesc.id)).toEqual({ por: null, nombre: '', en: null })

    // Segunda corrida: ni datos ni updated_at cambian (los dispositivos no vuelven a bajar nada).
    const tocadas = async () => q('select id, updated_at from erp_ventas order by id')
    const actualizadas = await tocadas()
    await db.exec(SECCION)
    expect(await foto()).toEqual(antes)
    expect(await tocadas()).toEqual(actualizadas)
  })

  it('rechaza vendedores y depósito, notas anuladas e importes incoherentes', async () => {
    const v = venta({ numero: 'NV-AM-0082' })
    await registrar(U.alex, v)
    const ok = { id: v.id, descuento_modo: 'monto', descuento_cent: 1000 }
    await expect(descontar(U.alex, ok)).rejects.toThrow(/pueden aplicar descuentos/)
    await expect(descontar(U.monica, ok)).rejects.toThrow(/pueden aplicar descuentos/)
    await expect(descontar(U.paula, { ...ok, descuento_cent: subtotal + 1 })).rejects.toThrow(/no puede ser mayor/)
    await expect(descontar(U.paula, { id: v.id, descuento_modo: 'porcentaje', descuento_porcentaje: 10, descuento_cent: 1 })).rejects.toThrow(/por ciento/)
    await expect(descontar(U.paula, { ...ok, descuento_modo: null })).rejects.toThrow(/check constraint/)
    await expect(descontar(U.paula, { ...ok, id: uuid() })).rejects.toThrow(/no existe/)
    expect(await fila(v.id)).toMatchObject({ cent: 0, total: subtotal })
    await como(U.admin, () => q('select erp_anular_venta($1::jsonb)', [JSON.stringify({ id: v.id, motivo: 'x', movimientos: [] })]))
    await expect(descontar(U.paula, ok)).rejects.toThrow(/anulada/)
  })
})

describe('stock y ajustes', () => {
  const mov = (tipo, usuario, delta = 5) => q('insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, usuario_id, creado_en) values ($1, $2, $3, $4, $5, $6, now())', [uuid(), PROD, ROJO, tipo, delta, usuario])

  it('la encargada de depósito y la administración cargan entradas/salidas/ajustes; los demás no', async () => {
    await como(U.monica, () => mov('entrada', U.monica))
    await como(U.admin, () => mov('ajuste', U.admin, -3))
    await expect(como(U.alex, () => mov('entrada', U.alex))).rejects.toThrow(/permission denied|row-level security/)
    await expect(como(U.paula, () => mov('entrada', U.paula))).rejects.toThrow(/permission denied|row-level security/)
  })

  it('no se pueden falsificar ventas ni anulaciones con un INSERT de stock, ni a nombre de otro', async () => {
    await expect(como(U.monica, () => mov('venta', U.monica, -5))).rejects.toThrow(/row-level security/)
    await expect(como(U.monica, () => mov('anulacion', U.monica))).rejects.toThrow(/row-level security/)
    await expect(como(U.monica, () => mov('entrada', U.admin))).rejects.toThrow(/row-level security/)
  })

  it('los ajustes los cambia solo la administración', async () => {
    await como(U.admin, () => q("update erp_config set valor = '48' where clave = 'stock_bajo_unidades'"))
    expect((await q("select valor from erp_config where clave = 'stock_bajo_unidades'"))[0].valor).toBe(48)
    // Sin permiso, el UPDATE no falla: simplemente no toca ninguna fila (RLS).
    const filas = await como(U.alex, () => q("update erp_config set valor = '1' where clave = 'stock_bajo_unidades' returning clave"))
    expect(filas).toHaveLength(0)
    expect((await q("select valor from erp_config where clave = 'stock_bajo_unidades'"))[0].valor).toBe(48)
    await expect(como(U.alex, () => q("insert into erp_config (clave, valor) values ('x', '1')"))).rejects.toThrow(/row-level security/)
  })

  it('un vendedor no puede cambiarse el rol ni modificar perfiles', async () => {
    const filas = await como(U.alex, () => q("update erp_perfiles set rol = 'admin' where id = $1 returning id", [U.alex]))
    expect(filas).toHaveLength(0)
    expect((await q('select rol from erp_perfiles where id = $1', [U.alex]))[0].rol).toBe('vendedor')
  })
})

describe('catálogo público (sin login)', () => {
  it('anónimo ve la vista pero no las tablas', async () => {
    const filas = await como(null, () => q('select codigo, colores, fotos from erp_catalogo_publico order by codigo'))
    expect(filas.length).toBeGreaterThanOrEqual(1)
    const blusa = filas.find((f) => f.codigo === 'MN-001')
    expect(blusa.colores.map((c) => c.nombre)).toEqual(['Rojo', 'Azul'])
    expect(blusa.fotos).toEqual(['MN-001/a.jpg', 'MN-001/b.jpg'])
    for (const tabla of ['productos', 'ventas', 'movimientos_stock', 'config', 'perfiles']) {
      await expect(como(null, () => q(`select * from erp_${tabla}`))).rejects.toThrow(/permission denied/)
    }
  })

  it('no expone stock, costos ni datos internos', async () => {
    const [fila] = await como(null, () => q("select * from erp_catalogo_publico where codigo = 'MN-001'"))
    expect(Object.keys(fila).sort()).toEqual(['categoria', 'codigo', 'colores', 'descripcion', 'fotos', 'id', 'nombre', 'nuevo', 'precio_usd_cent', 'presentaciones'])
  })

  it('el precio solo aparece si la administración lo habilita; los productos dados de baja no aparecen', async () => {
    const precio = async () => (await como(null, () => q("select precio_usd_cent as p from erp_catalogo_publico where codigo = 'MN-001'")))[0].p
    expect(await precio()).toBeNull()
    await como(U.admin, () => q("update erp_config set valor = 'true' where clave = 'mostrar_precios_publico'"))
    expect(await precio()).toBe(10000)
    const p = JSON.stringify({ id: PROD, codigo: 'MN-001', nombre: 'Blusa', categoria: null, precio_usd_cent: 10000, activo: false, colores: [{ id: ROJO, nombre: 'Rojo' }], fotos: [] })
    await como(U.admin, () => q('select erp_guardar_producto($1::jsonb)', [p]))
    expect(await como(null, () => q("select 1 from erp_catalogo_publico where codigo = 'MN-001'"))).toHaveLength(0)
  })
})

describe('unidades de medida y presentaciones', () => {
  const BASE = '00000000-0000-4000-8000-000000000001'
  const DOCENA = 'b0000000-0000-4000-8000-000000000012'
  const CAJA = 'b0000000-0000-4000-8000-000000000024'
  const PANTALON = 'c0000000-0000-4000-8000-000000000001'
  const guardarUnidad = (u, p) => como(u, () => q('select erp_guardar_unidad($1::jsonb)', [JSON.stringify(p)]))
  const guardarProducto = (u, p) => como(u, () => q('select erp_guardar_producto($1::jsonb)', [JSON.stringify(p)]))
  const pantalon = { id: PANTALON, codigo: 'PT-001', nombre: 'Pantalón', categoria: null, precio_usd_cent: 1000, colores: [], fotos: [{ id: uuid(), orden: 0, ruta: 'PT-001/a.jpg' }] }
  const presentacionesDe = () => q('select unidad_medida_id, precio_usd_cent, orden from erp_producto_presentaciones where producto_id = $1 order by orden', [PANTALON])

  it('la unidad base existe sola; administración y depósito crean unidades, el resto no; la base no se toca', async () => {
    expect(await q('select nombre, equivalencia from erp_unidades_medida where id = $1', [BASE])).toEqual([{ nombre: 'unidad', equivalencia: 1 }])
    await guardarUnidad(U.admin, { id: DOCENA, nombre: ' Docena ', equivalencia: 12 })
    await guardarUnidad(U.monica, { id: CAJA, nombre: 'caja', equivalencia: 24 })
    expect(await q('select nombre, equivalencia from erp_unidades_medida where id = $1', [DOCENA])).toEqual([{ nombre: 'docena', equivalencia: 12 }])
    await expect(guardarUnidad(U.alex, { id: uuid(), nombre: 'fardo', equivalencia: 50 })).rejects.toThrow(/no puede modificar las unidades/)
    await expect(guardarUnidad(U.admin, { id: BASE, nombre: 'pieza', equivalencia: 1 })).rejects.toThrow(/unidad base no se puede/)
    await expect(guardarUnidad(U.admin, { id: uuid(), nombre: 'par', equivalencia: 1 })).rejects.toThrow(/2 unidades o más/)
    await expect(guardarUnidad(U.admin, { id: uuid(), nombre: 'DOCENA', equivalencia: 12 })).rejects.toThrow(/Ya existe/)
    await expect(como(U.admin, () => q("insert into erp_unidades_medida (id, nombre, equivalencia) values (gen_random_uuid(), 'x', 2)"))).rejects.toThrow(/permission denied/)
  })

  it('guardar_producto guarda las presentaciones (precio calculado o propio) y sin la clave las deja como están', async () => {
    await guardarProducto(U.admin, { ...pantalon, presentaciones: [{ id: uuid(), unidad_medida_id: DOCENA, precio_usd_cent: null, orden: 0 }, { id: uuid(), unidad_medida_id: CAJA, precio_usd_cent: 20000, orden: 1 }, { id: uuid(), unidad_medida_id: BASE, precio_usd_cent: 5, orden: 2 }] })
    expect(await presentacionesDe()).toEqual([{ unidad_medida_id: DOCENA, precio_usd_cent: null, orden: 0 }, { unidad_medida_id: CAJA, precio_usd_cent: 20000, orden: 1 }])
    // Un equipo con la versión anterior edita el producto sin mandar presentaciones: no se pierden.
    await guardarProducto(U.monica, { ...pantalon, nombre: 'Pantalón recto' })
    expect(await presentacionesDe()).toHaveLength(2)
    await expect(guardarProducto(U.admin, { ...pantalon, presentaciones: [{ id: uuid(), unidad_medida_id: uuid(), precio_usd_cent: null, orden: 0 }] })).rejects.toThrow(/todavía no llegó/)
    expect(await presentacionesDe()).toHaveLength(2)
  })

  it('una unidad en uso no se elimina; cambiarla avanza el updated_at de sus productos', async () => {
    await expect(guardarUnidad(U.admin, { id: CAJA, nombre: 'caja', equivalencia: 24, eliminado: true })).rejects.toThrow(/quitala de sus presentaciones/)
    const [{ antes }] = await q('select updated_at as antes from erp_productos where id = $1', [PANTALON])
    await guardarUnidad(U.admin, { id: CAJA, nombre: 'caja', equivalencia: 20 })
    const [{ despues }] = await q('select updated_at as despues from erp_productos where id = $1', [PANTALON])
    expect(new Date(despues).getTime()).toBeGreaterThan(new Date(antes).getTime())
  })

  it('el catálogo público muestra las presentaciones con su precio (calculado = equivalencia × precio por unidad)', async () => {
    await como(U.admin, () => q("update erp_config set valor = 'true' where clave = 'mostrar_precios_publico'"))
    const [fila] = await como(null, () => q("select precio_usd_cent, presentaciones from erp_catalogo_publico where codigo = 'PT-001'"))
    expect(fila.precio_usd_cent).toBe(1000)
    expect(fila.presentaciones).toEqual([{ unidad: 'docena', equivalencia: 12, precio_usd_cent: 12000 }, { unidad: 'caja', equivalencia: 20, precio_usd_cent: 20000 }])
    await como(U.admin, () => q("update erp_config set valor = 'false' where clave = 'mostrar_precios_publico'"))
    const [oculto] = await como(null, () => q("select presentaciones from erp_catalogo_publico where codigo = 'PT-001'"))
    expect(oculto.presentaciones.map((p) => p.precio_usd_cent)).toEqual([null, null])
    await expect(como(null, () => q('select * from erp_producto_presentaciones'))).rejects.toThrow(/permission denied/)
  })

  it('vender 2 docenas descuenta 24 unidades y la nota guarda la presentación; exige unidades = cantidad × equivalencia', async () => {
    const v = venta({ numero: 'NV-AM-0500', total_cent: 2 * 11000 + 3 * 1000 })
    v.items = [
      { id: uuid(), producto_id: PANTALON, color_id: null, codigo: 'PT-001', nombre: 'Pantalón', color_nombre: '', cantidad: 2, unidad_medida_id: DOCENA, unidad_nombre: 'docena', equivalencia: 12, unidades: 24, precio_cent: 11000, subtotal_cent: 22000 },
      { id: uuid(), producto_id: PANTALON, color_id: null, codigo: 'PT-001', nombre: 'Pantalón', color_nombre: '', cantidad: 3, unidad_medida_id: BASE, unidad_nombre: 'unidad', equivalencia: 1, unidades: 3, precio_cent: 1000, subtotal_cent: 3000 },
    ]
    v.movimientos = v.items.map((i) => ({ id: uuid(), producto_id: PANTALON, color_id: null, delta: -i.unidades, motivo: v.numero, creado_en: v.creada_en }))
    await registrar(U.alex, v)
    expect(await q('select unidad_nombre, equivalencia, cantidad::int as cantidad, unidades from erp_venta_items where venta_id = $1 order by unidades desc', [v.id])).toEqual([
      { unidad_nombre: 'docena', equivalencia: 12, cantidad: 2, unidades: 24 },
      { unidad_nombre: 'unidad', equivalencia: 1, cantidad: 3, unidades: 3 },
    ])
    expect((await q('select sum(delta)::int as s from erp_movimientos_stock where producto_id = $1', [PANTALON]))[0].s).toBe(-27)

    const mal = venta({ numero: 'NV-AM-0501', total_cent: 11000 })
    mal.items = [{ ...v.items[0], id: uuid(), cantidad: 1, unidades: 1, subtotal_cent: 11000 }]
    await expect(registrar(U.alex, mal)).rejects.toThrow(/cantidades enteras de su presentación/)
  })
})

describe('storage de fotos', () => {
  it('cualquiera ve las fotos; solo administración y depósito suben', async () => {
    const subir = (u) => como(u, () => q("insert into storage.objects (bucket_id, name) values ('erp_productos', 'MN-001/x.jpg')"))
    await subir(U.monica)
    await subir(U.admin)
    await expect(subir(U.alex)).rejects.toThrow(/row-level security/)
    expect(await como(null, () => q("select name from storage.objects where bucket_id = 'erp_productos'"))).toHaveLength(2)
    await expect(como(U.alex, () => q("delete from storage.objects where bucket_id = 'erp_productos' returning name"))).resolves.toHaveLength(0)
  })
})

describe('stock por producto y un solo color (corrección de datos al aplicar el esquema)', () => {
  it('una venta sin color descuenta stock del producto', async () => {
    const v = venta({ numero: 'NV-AM-0900' })
    v.items = [{ id: uuid(), producto_id: PROD, color_id: null, codigo: 'MN-001', nombre: 'Blusa', color_nombre: '', cantidad: 12, unidad: 'unidad', unidades: 12, precio_cent: 100, subtotal_cent: 1200 }]
    v.movimientos = [{ id: uuid(), producto_id: PROD, color_id: null, delta: -12, motivo: v.numero, creado_en: v.creada_en }]
    v.total_cent = 1200
    await registrar(U.alex, v)
    expect(await q('select color_id, delta from erp_movimientos_stock where venta_id = $1', [v.id])).toEqual([{ color_id: null, delta: -12 }])
  })

  it('deja el primer color y no toca el stock (se vende por unidad); correrlo de nuevo no cambia nada', async () => {
    const prod = uuid()
    const [c1, c2] = [uuid(), uuid()]
    await q("insert into erp_productos (id, codigo, nombre, precio_usd_cent) values ($1, 'MN-090', 'Viejo', 1000)", [prod])
    await q("insert into erp_producto_colores (id, producto_id, nombre, orden) values ($1, $3, 'Negro', 0), ($2, $3, 'Rojo', 1)", [c1, c2, prod])
    await q("insert into erp_movimientos_stock (id, producto_id, color_id, tipo, delta, creado_en) values (gen_random_uuid(), $1, $2, 'entrada', 64, now()), (gen_random_uuid(), $1, $3, 'entrada', 31, now())", [prod, c1, c2])
    await db.exec(esquema)
    expect(await q('select nombre from erp_producto_colores where producto_id = $1 and not eliminado', [prod])).toEqual([{ nombre: 'Negro' }])
    const total = async () => (await q('select sum(delta)::int as s from erp_movimientos_stock where producto_id = $1', [prod]))[0].s
    expect(await total()).toBe(95)
    await db.exec(esquema)
    expect(await total()).toBe(95)
    expect((await q('select count(*)::int as n from erp_movimientos_stock where producto_id = $1', [prod]))[0].n).toBe(2)
  })
})

describe('transferencias: completar con o sin comprobante', () => {
  const SECCION = esquema.slice(esquema.indexOf('-- ── 2026-11-06 · Transferencias'))
  const completar = async (u, p) => (await como(u, () => q('select erp_completar_transferencia($1::jsonb) as r', [JSON.stringify(p)])))[0].r
  const estado = async (id) => (await q('select comprobante_completado as completado, comprobante_ruta as ruta, comprobante_completado_en is not null as con_fecha from erp_ventas where id = $1', [id]))[0]
  let nro = 0
  const transferencia = async (u, extra = {}) => {
    const v = venta({ metodo_pago: 'transferencia', vendedor_id: u, numero: `NV-TR-${String(++nro).padStart(4, '0')}`, ...extra })
    await registrar(u, v)
    return v
  }

  it('las nuevas nacen pendientes; las que ya existían quedan completadas; correrlo de nuevo no cambia nada', async () => {
    const nueva = await transferencia(U.alex)
    expect(await estado(nueva.id)).toEqual({ completado: false, ruta: null, con_fecha: false })
    await db.exec(SECCION)
    expect((await estado(nueva.id)).completado).toBe(false)
    // Base de antes de esta función: al agregarse la columna, lo que ya había queda completado (sin comprobante).
    await db.exec('alter table erp_ventas drop column comprobante_completado, drop column comprobante_completado_en, drop column comprobante_ruta')
    await db.exec(SECCION)
    expect(await estado(nueva.id)).toEqual({ completado: true, ruta: null, con_fecha: false })
    expect((await estado((await transferencia(U.alex)).id)).completado).toBe(false)
  })

  it('cada vendedora completa las suyas; administración y encargadas, todas; nadie más', async () => {
    const v = await transferencia(U.alex)
    for (const u of [U.bruno, U.monica, U.intruso]) await expect(completar(u, { id: v.id, completado: true })).rejects.toThrow(/No podés completar/)
    await expect(completar(null, { id: v.id, completado: true })).rejects.toThrow(/permission denied|No autenticado/)

    await completar(U.alex, { id: v.id, completado: true })
    expect(await estado(v.id)).toEqual({ completado: true, ruta: null, con_fecha: true })
    expect(await completar(U.paula, { id: v.id, completado: true, ruta: `${v.id}/a.jpg` })).toEqual({ ruta_anterior: null })
    // Cambiar el comprobante devuelve el anterior, para borrarlo del bucket.
    expect(await completar(U.julia, { id: v.id, completado: true, ruta: `${v.id}/b.pdf` })).toEqual({ ruta_anterior: `${v.id}/a.jpg` })
    expect(await estado(v.id)).toEqual({ completado: true, ruta: `${v.id}/b.pdf`, con_fecha: true })
    await expect(completar(U.admin, { id: v.id, completado: true, ruta: `${uuid()}/c.jpg` })).rejects.toThrow(/no corresponde/)
    // Volver a pendientes quita el comprobante.
    expect(await completar(U.admin, { id: v.id, completado: false, ruta: `${v.id}/b.pdf` })).toEqual({ ruta_anterior: `${v.id}/b.pdf` })
    expect(await estado(v.id)).toEqual({ completado: false, ruta: null, con_fecha: false })

    const efectivo = await transferencia(U.alex, { metodo_pago: 'efectivo' })
    await expect(completar(U.alex, { id: efectivo.id, completado: true })).rejects.toThrow(/no es por transferencia/)
    await expect(completar(U.admin, { id: uuid(), completado: true })).rejects.toThrow(/no existe/)
  })

  it('el bucket es privado: los archivos de una venta solo los suben y los ven quienes ven la venta', async () => {
    expect((await q("select public from storage.buckets where id = 'erp_comprobantes'"))[0].public).toBe(false)
    const v = await transferencia(U.alex)
    const subir = (u, nombre) => como(u, () => q("insert into storage.objects (bucket_id, name) values ('erp_comprobantes', $1)", [nombre]))
    const ver = async (u) => (await como(u, () => q("select count(*)::int as n from storage.objects where bucket_id = 'erp_comprobantes' and name like $1", [`${v.id}/%`])))[0].n
    await subir(U.alex, `${v.id}/a.jpg`)
    await subir(U.paula, `${v.id}/b.jpg`)
    for (const u of [U.bruno, U.monica, U.intruso]) await expect(subir(u, `${v.id}/x.jpg`)).rejects.toThrow(/row-level security/)
    await expect(subir(U.alex, 'cualquier-cosa/x.jpg')).rejects.toThrow(/row-level security/)
    expect(await ver(U.alex)).toBe(2)
    expect(await ver(U.julia)).toBe(2)
    expect(await ver(U.bruno)).toBe(0)
    expect(await ver(U.monica)).toBe(0)
  })

  it('los comprobantes que quedaron sin venta los lista y los borra solo el superadmin', async () => {
    const SUPER = uuid()
    await q("insert into auth.users (id, email) values ($1, 'super@test.local')", [SUPER])
    await q("select erp_configurar_usuario('super@test.local', 'superadmin', 'Super', 'SU')")
    const huerfano = `${uuid()}/viejo.jpg`
    await q("insert into storage.objects (bucket_id, name) values ('erp_comprobantes', $1)", [huerfano])
    await expect(como(U.admin, () => q('select erp_comprobantes_sin_venta()'))).rejects.toThrow(/Solo el superadmin/)
    expect((await como(SUPER, () => q('select erp_comprobantes_sin_venta() as r')))[0].r).toEqual([huerfano])
    await como(U.admin, () => q("delete from storage.objects where bucket_id = 'erp_comprobantes' and name = $1", [huerfano]))
    expect((await q('select count(*)::int as n from storage.objects where name = $1', [huerfano]))[0].n).toBe(1)
    await como(SUPER, () => q("delete from storage.objects where bucket_id = 'erp_comprobantes' and name = $1", [huerfano]))
    expect((await q('select count(*)::int as n from storage.objects where name = $1', [huerfano]))[0].n).toBe(0)
  })
})
