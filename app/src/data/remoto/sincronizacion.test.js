// Prueba de punta a punta de la sincronización: el código real de la app (repositorios locales, cola, envío y descarga)
// contra un servidor real en memoria (Postgres con las migraciones y permisos de supabase/migrations).
// Cada "dispositivo" es la base local (Dexie) vaciada y vuelta a llenar; cada persona entra con su usuario.
import 'fake-indexeddb/auto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db.js'
import { config, productos, stock, ventas } from '../repos/index.js'
import { procesar } from '../sync/cola.js'
import { descargar, enviarRemoto } from '../sync/remoto.js'
import { clienteDe, crearServidor, USUARIOS as U } from './servidorPrueba.js'

const CAT = '10000000-0000-4000-8000-000000000001'
const PROD = '20000000-0000-4000-8000-000000000001'
const ROJO = '30000000-0000-4000-8000-000000000001'

let servidor
const q = async (sql, params) => (await servidor.db.query(sql, params)).rows

// Un dispositivo nuevo: base local vacía.
const dispositivoNuevo = async () => {
  await db.delete()
  await db.open()
}
const enviar = (usuario) => {
  const sb = clienteDe(servidor, usuario.id)
  return procesar({ enviar: (item) => enviarRemoto(sb, item) })
}
const bajar = (usuario) => descargar(clienteDe(servidor, usuario.id))
const pendientes = () => db.cola_sync.where('estado').anyOf('pendiente', 'error').toArray()
// El stock es del producto (no del color). En la venta no se elige color: va el del producto.
const stockServidor = async () => (await q('select coalesce(sum(delta), 0)::int as s from erp_movimientos_stock where producto_id = $1', [PROD]))[0].s
const itemVenta = (cantidad, precio) => ({ producto_id: PROD, cantidad, unidad: 'unidad', precio_cent: precio })

beforeAll(async () => {
  servidor = await crearServidor()
  // Catálogo cargado por la administración y stock inicial de la encargada de depósito (directo en el servidor).
  const admin = clienteDe(servidor, U.admin.id)
  const r = await admin.rpc('erp_guardar_producto', {
    p: {
      id: PROD, codigo: 'MN-001', nombre: 'Blusa', categoria: { id: CAT, nombre: 'BLUSAS', orden: 1 }, descripcion: 'x', precio_usd_cent: 10000, nuevo: true, activo: true,
      colores: [{ id: ROJO, nombre: 'Rojo', hex: '#c00', orden: 0 }],
      fotos: [{ id: '40000000-0000-4000-8000-000000000001', orden: 0, ruta: 'MN-001/a.jpg' }],
    },
  })
  expect(r.error).toBeNull()
  const monica = clienteDe(servidor, U.monica.id)
  // Uno con color y otro sin (los dos suman al producto).
  for (const [i, color] of [ROJO, null].entries()) {
    const { error } = await monica.from('erp_movimientos_stock').upsert({ id: `50000000-0000-4000-8000-00000000000${i}`, producto_id: PROD, color_id: color, tipo: 'entrada', delta: 100, motivo: 'inicial', usuario_id: U.monica.id, creado_en: '2026-10-01T10:00:00Z' }, { onConflict: 'id', ignoreDuplicates: true })
    expect(error).toBeNull()
  }
}, 60_000)

afterAll(async () => servidor?.db.close())

describe('un dispositivo nuevo se llena con lo del servidor', () => {
  it('baja perfiles, categorías, ajustes, producto con colores y fotos, y stock', async () => {
    await dispositivoNuevo()
    const r = await bajar(U.alex)
    expect(r).toMatchObject({ perfiles: 5, categorias: 1, productos: 1, movimientos: 2 })
    const [p] = await productos.listar()
    expect(p).toMatchObject({ id: PROD, codigo: 'MN-001', precio_usd_cent: 10000 })
    expect(p.colores.map((c) => c.nombre)).toEqual(['Rojo'])
    expect(p.fotos[0].ruta).toBe('https://prueba.supabase.co/storage/v1/object/public/erp_productos/MN-001/a.jpg')
    expect(await stock.stockDe(PROD)).toBe(200)
    expect((await config.obtener('tipo_cambio')).bs).toBe(6.96)
  })

  it('bajar de nuevo no duplica nada (la bajada repite unos segundos a propósito, para no perder cambios)', async () => {
    const r = await bajar(U.alex)
    expect(r.ventas).toBe(0)
    expect(await db.productos.count()).toBe(1)
    expect(await db.movimientos_stock.count()).toBe(2)
    expect(await db.producto_colores.count()).toBe(1)
  })
})

describe('una venta hecha en el dispositivo llega al servidor', () => {
  let venta
  it('se envía, descuenta stock en el servidor y queda sincronizada', async () => {
    venta = await ventas.crear({ vendedor_id: U.alex.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', cliente_nombre: 'Ana', items: [itemVenta(2, 10000), itemVenta(1, 10000)] })
    expect(venta.numero).toBe('NV-AM-0001')
    expect((await pendientes()).length).toBe(1)
    const r = await enviar(U.alex)
    expect(r).toEqual({ enviadas: 1, errores: 0 })
    expect(await pendientes()).toHaveLength(0)
    expect((await ventas.obtener(venta.id)).sync_status).toBe('synced')
    expect(await stockServidor()).toBe(200 - 3)
    expect(await q('select distinct color_id from erp_venta_items where venta_id = $1', [venta.id])).toEqual([{ color_id: ROJO }])
    const [v] = await q('select numero, total_cent::int as total, vendedor_id from erp_ventas where id = $1', [venta.id])
    expect(v).toEqual({ numero: 'NV-AM-0001', total: 30000, vendedor_id: U.alex.id })
  })

  it('reenviar la misma venta (el celular perdió la respuesta) no la duplica', async () => {
    const sb = clienteDe(servidor, U.alex.id)
    const item = { entidad: 'venta', operacion: 'crear', entidad_id: venta.id, payload: { venta, items: venta.items, movimientos: await db.movimientos_stock.where('venta_id').equals(venta.id).toArray() } }
    await enviarRemoto(sb, item)
    await enviarRemoto(sb, item)
    expect((await q('select count(*)::int as c from erp_ventas'))[0].c).toBe(1)
    expect(await stockServidor()).toBe(200 - 3)
  })

  it('al bajar, las ventas propias y sus movimientos no se cuentan dos veces', async () => {
    await bajar(U.alex)
    expect(await stock.stockDe(PROD)).toBe(200 - 3)
    expect(await db.ventas.count()).toBe(1)
    expect(await db.venta_items.count()).toBe(2)
  })
})

describe('lo que ve cada persona al bajar', () => {
  it('otro vendedor ve el stock descontado pero no la venta ajena', async () => {
    await dispositivoNuevo()
    await bajar(U.bruno)
    expect(await stock.stockDe(PROD)).toBe(197)
    expect(await db.ventas.count()).toBe(0)
  })

  it('la encargada de tienda y la administradora ven la venta con sus ítems', async () => {
    for (const quien of [U.paula, U.admin]) {
      await dispositivoNuevo()
      await bajar(quien)
      const [v] = await ventas.listar()
      expect(v).toMatchObject({ numero: 'NV-AM-0001', moneda: 'usd', total_cent: 30000, estado: 'activa', sync_status: 'synced' })
      expect(typeof v.tipo_cambio).toBe('number')
      expect((await ventas.obtener(v.id)).items.map((i) => i.color_nombre)).toEqual(['Rojo', 'Rojo'])
    }
  })
})

describe('anular', () => {
  it('la administradora anula, el stock vuelve y los demás lo ven al bajar', async () => {
    await dispositivoNuevo()
    await bajar(U.admin)
    const [v] = await ventas.listar()
    await ventas.anular(v.id, { motivo: 'Error de carga', usuario_id: U.admin.id })
    expect(await enviar(U.admin)).toEqual({ enviadas: 1, errores: 0 })
    expect(await stockServidor()).toBe(200)
    const [fila] = await q('select estado, anulacion_motivo from erp_ventas where id = $1', [v.id])
    expect(fila).toEqual({ estado: 'anulada', anulacion_motivo: 'Error de carga' })

    await dispositivoNuevo()
    await bajar(U.alex)
    const [propia] = await ventas.listar()
    expect(propia.estado).toBe('anulada')
    expect(await stock.stockDe(PROD)).toBe(200)
  })

  it('la encargada de tienda anula una venta ajena y el stock vuelve', async () => {
    await dispositivoNuevo()
    await bajar(U.alex)
    const antes = await stockServidor()
    const v = await ventas.crear({ vendedor_id: U.alex.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [itemVenta(1, 10000)] })
    await enviar(U.alex)

    await dispositivoNuevo()
    await bajar(U.paula)
    await ventas.anular(v.id, { motivo: 'Cliente devolvió', usuario_id: U.paula.id })
    expect(await enviar(U.paula)).toEqual({ enviadas: 1, errores: 0 })
    expect(await stockServidor()).toBe(antes)
    const [fila] = await q('select estado from erp_ventas where id = $1', [v.id])
    expect(fila.estado).toBe('anulada')
  })

  it('un vendedor no puede anular: el servidor lo rechaza y la cola lo marca con problema', async () => {
    await dispositivoNuevo()
    await bajar(U.alex)
    const [v] = await ventas.listar()
    const nueva = await ventas.crear({ vendedor_id: U.alex.id, moneda: 'bs', tipo_cambio: 6.96, metodo_pago: 'transferencia', items: [itemVenta(1, 69600)] })
    await enviar(U.alex)
    await ventas.anular(nueva.id, { motivo: 'quiero anularla', usuario_id: U.alex.id })
    const r = await enviar(U.alex)
    expect(r.errores).toBe(1)
    const [item] = await pendientes()
    expect(item).toMatchObject({ estado: 'error', intentos: 1 })
    expect(item.ultimo_error).toMatch(/Solo la administración/)
    expect(v).toBeTruthy()
  })
})

describe('catálogo, stock y ajustes', () => {
  it('la encargada de depósito edita un producto con foto nueva: sube a Storage y el servidor la registra', async () => {
    await dispositivoNuevo()
    await bajar(U.monica)
    const p = (await productos.listar())[0]
    await productos.actualizar(p.id, { ...p, nombre: 'Blusa renovada', precio_usd_cent: 11000, fotos: [...p.fotos.map((f) => ({ ruta: f.ruta })), { ruta: '', blob: new Blob(['datos-de-foto'], { type: 'image/jpeg' }) }], colores: p.colores.map(({ id, nombre, hex }) => ({ id, nombre, hex })) })
    expect(await enviar(U.monica)).toEqual({ enviadas: 1, errores: 0 })
    const fotos = await q('select ruta from erp_producto_fotos where producto_id = $1 order by orden', [PROD])
    expect(fotos).toHaveLength(2)
    expect(fotos[1].ruta).toMatch(/^https:\/\/prueba\.supabase\.co\/storage\/v1\/object\/public\/erp_productos\/MN-001\/.+\.jpg$/)
    expect(servidor.archivos.size).toBe(1)
    // En el dispositivo la foto dejó de ser un archivo local y pasó a tener su dirección.
    const locales = await db.producto_fotos.where('producto_id').equals(PROD).toArray()
    expect(locales.every((f) => f.ruta && !f.blob)).toBe(true)
    expect((await q('select nombre, precio_usd_cent as precio from erp_productos where id = $1', [PROD]))[0]).toEqual({ nombre: 'Blusa renovada', precio: 11000 })
  })

  it('cambiar el color por otro marca el anterior eliminado en el servidor; al bajar se ve solo el nuevo', async () => {
    const p = (await productos.listar())[0]
    const antes = await stockServidor()
    await productos.actualizar(p.id, { ...p, fotos: p.fotos.map((f) => ({ ruta: f.ruta })), colores: [{ nombre: 'Azul', hex: '#00c' }] })
    await enviar(U.monica)
    expect((await q('select nombre, eliminado from erp_producto_colores where producto_id = $1 order by nombre', [PROD]))).toEqual([{ nombre: 'Azul', eliminado: false }, { nombre: 'Rojo', eliminado: true }])
    await dispositivoNuevo()
    await bajar(U.alex)
    expect((await productos.listar())[0].colores.map((c) => c.nombre)).toEqual(['Azul'])
    // El stock es del producto: cambiar el color no lo toca.
    expect(await stock.stockDe(PROD)).toBe(antes)
  })

  it('un movimiento de stock manual se envía una sola vez aunque se reenvíe', async () => {
    await dispositivoNuevo()
    await bajar(U.monica)
    const antes = await stockServidor()
    const m = await stock.registrarMovimiento({ producto_id: PROD, tipo: 'entrada', delta: 36, motivo: 'reposición', usuario_id: U.monica.id })
    await enviar(U.monica)
    await enviarRemoto(clienteDe(servidor, U.monica.id), { entidad: 'movimiento', operacion: 'registrar', entidad_id: m.id })
    expect(await stockServidor()).toBe(antes + 36)
    await bajar(U.monica)
    expect(await stock.stockDe(PROD)).toBe(antes + 36)
  })

  it('un vendedor que edita el catálogo es rechazado por el servidor; el pedido queda con problema', async () => {
    await dispositivoNuevo()
    await bajar(U.alex)
    const [cat] = await db.categorias.toArray()
    await productos.crear({ codigo: 'MN-777', nombre: 'No autorizado', categoria_id: cat.id, precio_usd_cent: 100, colores: [], fotos: [] })
    const r = await enviar(U.alex)
    expect(r.errores).toBe(1)
    expect((await q("select count(*)::int as c from erp_productos where codigo = 'MN-777'"))[0].c).toBe(0)
    expect((await pendientes())[0].ultimo_error).toMatch(/no puede modificar el catálogo/)
  })

  it('la administradora cambia un ajuste y los demás lo reciben; lo pendiente no se pisa al bajar', async () => {
    await dispositivoNuevo()
    await bajar(U.admin)
    await config.guardar('tipo_cambio', { bs: 7, ars: 1500, actualizado_en: '2026-10-08T12:00:00Z', ejemplo: false })
    await config.guardar('url_catalogo', 'https://erp.example/c')
    // Antes de enviar, llega una bajada: lo pendiente del dispositivo no se pisa con lo viejo del servidor.
    await bajar(U.admin)
    expect((await config.obtener('tipo_cambio')).bs).toBe(7)
    expect(await enviar(U.admin)).toEqual({ enviadas: 2, errores: 0 })
    await dispositivoNuevo()
    await bajar(U.alex)
    expect((await config.obtener('tipo_cambio')).bs).toBe(7)
    expect(await config.obtener('url_catalogo')).toBe('https://erp.example/c')
  })

  it('una unidad de medida y la presentación creadas sin señal llegan al servidor; otro vendedor vende 2 docenas', async () => {
    await dispositivoNuevo()
    await bajar(U.monica)
    const { unidades } = await import('../repos/index.js')
    // La unidad y el producto se encolan en orden: la unidad llega primero.
    const docena = await unidades.crear({ nombre: 'docena', equivalencia: 12 })
    const p = (await productos.listar())[0]
    await productos.actualizar(p.id, { ...p, fotos: p.fotos.map((f) => ({ ruta: f.ruta })), colores: p.colores.map(({ id, nombre, hex }) => ({ id, nombre, hex })), presentaciones: [{ unidad_medida_id: docena.id, precio_usd_cent: 100000 }] })
    expect(await enviar(U.monica)).toEqual({ enviadas: 2, errores: 0 })
    expect(await q('select precio_usd_cent from erp_producto_presentaciones where producto_id = $1', [PROD])).toEqual([{ precio_usd_cent: 100000 }])

    await dispositivoNuevo()
    await bajar(U.alex)
    const [conDocena] = await productos.listar()
    expect(conDocena.presentaciones.map((x) => [x.unidad.nombre, x.unidad.equivalencia, x.precio_usd_cent])).toEqual([['docena', 12, 100000]])
    const antes = await stockServidor()
    const v = await ventas.crear({ vendedor_id: U.alex.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: PROD, cantidad: 2, unidad_medida_id: docena.id, precio_cent: 100000 }] })
    expect(await enviar(U.alex)).toEqual({ enviadas: 1, errores: 0 })
    expect(await stockServidor()).toBe(antes - 24)
    expect(await q('select unidad_nombre, equivalencia, unidades from erp_venta_items where venta_id = $1', [v.id])).toEqual([{ unidad_nombre: 'docena', equivalencia: 12, unidades: 24 }])
    // La encargada de tienda la ve igual en su dispositivo.
    await dispositivoNuevo()
    await bajar(U.paula)
    expect((await ventas.obtener(v.id)).items[0]).toMatchObject({ unidad_nombre: 'docena', equivalencia: 12, cantidad: 2, unidades: 24 })
    // Quitar la presentación (para no afectar las pruebas siguientes).
    await dispositivoNuevo()
    await bajar(U.monica)
    const [sinDocena] = await productos.listar()
    await productos.actualizar(sinDocena.id, { ...sinDocena, fotos: sinDocena.fotos.map((f) => ({ ruta: f.ruta })), colores: sinDocena.colores.map(({ id, nombre, hex }) => ({ id, nombre, hex })), presentaciones: [] })
    await unidades.eliminar(docena.id)
    expect(await enviar(U.monica)).toEqual({ enviadas: 2, errores: 0 })
    expect(await q('select eliminado from erp_unidades_medida where id = $1', [docena.id])).toEqual([{ eliminado: true }])
  })

  it('un teléfono cargado por la administración llega a los demás dispositivos', async () => {
    await dispositivoNuevo()
    await bajar(U.admin)
    const { perfiles } = await import('../repos/index.js')
    await perfiles.actualizar(U.alex.id, { telefono: '59170000001' })
    await enviar(U.admin)
    await dispositivoNuevo()
    await bajar(U.paula)
    expect((await perfiles.obtener(U.alex.id)).telefono).toBe('59170000001')
  })
})

describe('lo borrado en el servidor desaparece del dispositivo', () => {
  it('una categoría y una persona borradas por la administración se quitan al bajar; la categoría en uso queda', async () => {
    const SUELTA = '10000000-0000-4000-8000-0000000000aa'
    const PERSONA = '60000000-0000-4000-8000-0000000000aa'
    await q(`insert into erp_categorias (id, nombre, orden) values ($1, 'DE PRUEBA', 9)`, [SUELTA])
    await q(`insert into auth.users (id, email) values ($1, 'borrable@prueba.local')`, [PERSONA])
    await q(`insert into erp_perfiles (id, nombre, iniciales, rol, activo, usuario) values ($1, 'Persona Borrable', 'PB', 'vendedor', false, 'borrable')`, [PERSONA])
    await dispositivoNuevo()
    await bajar(U.admin)
    expect(await db.categorias.get(SUELTA)).toBeTruthy()
    expect(await db.perfiles.get(PERSONA)).toBeTruthy()

    await q('delete from erp_categorias where id = $1', [SUELTA])
    await q('delete from auth.users where id = $1', [PERSONA])
    const r = await bajar(U.admin)
    expect(await db.categorias.get(SUELTA)).toBeUndefined()
    expect(await db.perfiles.get(PERSONA)).toBeUndefined()
    // La categoría del producto sigue, y el resto del equipo también.
    expect(await db.categorias.get(CAT)).toBeTruthy()
    expect(await db.perfiles.count()).toBe(r.perfiles)
  })
})

describe('contrato entre la app y la base', () => {
  it('lo que arma la app para registrar una venta es aceptado tal cual por la función SQL', async () => {
    await dispositivoNuevo()
    await bajar(U.bruno)
    const v = await ventas.crear({ vendedor_id: U.bruno.id, moneda: 'ars', tipo_cambio: 1500, metodo_pago: 'efectivo', cliente_nombre: '', items: [itemVenta(3, 1_500_000)] })
    expect(await enviar(U.bruno)).toEqual({ enviadas: 1, errores: 0 })
    const [fila] = await q('select numero, moneda, tipo_cambio::float as tc, total_cent::bigint::int as total from erp_ventas where id = $1', [v.id])
    expect(fila).toEqual({ numero: 'NV-BA-0001', moneda: 'ars', tc: 1500, total: 4_500_000 })
  })

  it('una venta con descuento se acepta para encargada/admin, se rechaza para vendedor y baja igual en otro dispositivo', async () => {
    await dispositivoNuevo()
    await bajar(U.paula)
    // 12,35 % de 33.333: el caso en que un redondeo distinto entre la app y la base rechazaría la venta.
    const v = await ventas.crear({ vendedor_id: U.paula.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', descuento: { modo: 'porcentaje', valor: 12.35 }, items: [itemVenta(1, 33333)] })
    expect(await enviar(U.paula)).toEqual({ enviadas: 1, errores: 0 })
    const [fila] = await q('select descuento_modo, descuento_porcentaje::float as pct, descuento_cent::int as cent, total_cent::int as total from erp_ventas where id = $1', [v.id])
    expect(fila).toEqual({ descuento_modo: 'porcentaje', pct: 12.35, cent: 4117, total: 29216 })

    await dispositivoNuevo()
    await bajar(U.admin)
    expect(await ventas.obtener(v.id)).toMatchObject({ descuento_modo: 'porcentaje', descuento_porcentaje: 12.35, descuento_cent: 4117, total_cent: 29216, descuento_por: U.paula.id, descuento_por_nombre: U.paula.nombre, sync_status: 'synced' })

    // Si un vendedor intenta enviar una venta con descuento, el servidor la rechaza.
    await dispositivoNuevo()
    await bajar(U.bruno)
    const rechazada = await ventas.crear({ vendedor_id: U.bruno.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', descuento: { modo: 'monto', valor: 500 }, items: [itemVenta(1, 10000)] })
    expect(await enviar(U.bruno)).toEqual({ enviadas: 0, errores: 1 })
    expect((await q('select count(*)::int as c from erp_ventas where id = $1', [rechazada.id]))[0].c).toBe(0)
    expect((await pendientes())[0].ultimo_error).toMatch(/Solo la administración o las encargadas/)
  })

  it('la encargada descuenta la nota de un vendedor: llega al servidor y la administración ve quién lo aplicó', async () => {
    await dispositivoNuevo()
    await bajar(U.alex)
    const v = await ventas.crear({ vendedor_id: U.alex.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [itemVenta(2, 10000)] })
    await enviar(U.alex)
    // El vendedor no puede: el servidor lo rechaza.
    await ventas.descontar(v.id, { descuento: { modo: 'monto', valor: 500 }, usuario_id: U.alex.id })
    expect((await enviar(U.alex)).errores).toBe(1)

    await dispositivoNuevo()
    await bajar(U.paula)
    await ventas.descontar(v.id, { descuento: { modo: 'porcentaje', valor: 15 }, usuario_id: U.paula.id })
    expect(await enviar(U.paula)).toEqual({ enviadas: 1, errores: 0 })
    const [fila] = await q('select descuento_cent::int as cent, total_cent::int as total, descuento_por as por from erp_ventas where id = $1', [v.id])
    expect(fila).toEqual({ cent: 3000, total: 17000, por: U.paula.id })

    await dispositivoNuevo()
    await bajar(U.admin)
    expect(await ventas.obtener(v.id)).toMatchObject({ descuento_cent: 3000, total_cent: 17000, descuento_por_nombre: U.paula.nombre, sync_status: 'synced' })
  })
})

describe('transferencias', () => {
  const fila = async (id) => (await q('select comprobante_completado as completado, comprobante_ruta as ruta from erp_ventas where id = $1', [id]))[0]

  it('con comprobante: se sube al bucket privado, otro dispositivo lo ve, cambiarlo borra el anterior y volver a pendientes lo quita', async () => {
    await dispositivoNuevo()
    await bajar(U.alex)
    const v = await ventas.crear({ vendedor_id: U.alex.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'transferencia', items: [itemVenta(1, 1000)] })
    await ventas.completarTransferencia(v.id, { comprobante: new Blob(['foto'], { type: 'image/jpeg' }) })
    // Venta y comprobante viajan en orden: primero la nota, después el archivo.
    expect(await enviar(U.alex)).toEqual({ enviadas: 2, errores: 0 })
    const primera = await fila(v.id)
    expect(primera.completado).toBe(true)
    expect(primera.ruta).toMatch(new RegExp(`^${v.id}/.+\\.jpg$`))
    expect(servidor.archivos.has(`erp_comprobantes/${primera.ruta}`)).toBe(true)
    const local = await ventas.obtener(v.id)
    expect(local).toMatchObject({ comprobante_ruta: primera.ruta, sync_status: 'synced' })
    expect(local.comprobante_blob).toBeUndefined()

    await dispositivoNuevo()
    await bajar(U.paula)
    expect(await ventas.obtener(v.id)).toMatchObject({ comprobante_completado: true, comprobante_ruta: primera.ruta })
    await ventas.completarTransferencia(v.id, { comprobante: new Blob(['pdf'], { type: 'application/pdf' }) })
    expect(await enviar(U.paula)).toEqual({ enviadas: 1, errores: 0 })
    const segunda = await fila(v.id)
    expect(segunda.ruta).toMatch(/\.pdf$/)
    expect(servidor.archivos.has(`erp_comprobantes/${primera.ruta}`)).toBe(false)
    expect(servidor.archivos.has(`erp_comprobantes/${segunda.ruta}`)).toBe(true)

    await ventas.reabrirTransferencia(v.id)
    expect(await enviar(U.paula)).toEqual({ enviadas: 1, errores: 0 })
    expect(await fila(v.id)).toEqual({ completado: false, ruta: null })
    expect(servidor.archivos.has(`erp_comprobantes/${segunda.ruta}`)).toBe(false)
  })

  it('sin comprobante: queda completada; una vendedora no puede completar la venta de otra', async () => {
    await dispositivoNuevo()
    await bajar(U.bruno)
    const v = await ventas.crear({ vendedor_id: U.bruno.id, moneda: 'usd', tipo_cambio: 1, metodo_pago: 'transferencia', items: [itemVenta(1, 1000)] })
    expect(await enviar(U.bruno)).toEqual({ enviadas: 1, errores: 0 })
    expect(await fila(v.id)).toEqual({ completado: false, ruta: null })
    await ventas.completarTransferencia(v.id)
    expect(await enviar(U.bruno)).toEqual({ enviadas: 1, errores: 0 })
    expect(await fila(v.id)).toEqual({ completado: true, ruta: null })

    // Alex no ve la venta de Bruno: el servidor rechaza el cambio y queda con problema en la cola.
    await ventas.reabrirTransferencia(v.id)
    expect(await enviar(U.alex)).toEqual({ enviadas: 0, errores: 1 })
    expect((await pendientes())[0].ultimo_error).toMatch(/No podés completar/)
    expect(await fila(v.id)).toEqual({ completado: true, ruta: null })
  })
})
