import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import { db } from './db.js'
import { CANTIDAD_PRODUCTOS, cargarFixture, PERFILES_PRUEBA } from '../test/fixture.js'
import { config, perfiles, productos, stock, unidades, ventas } from './repos/index.js'
import { pendientes, procesar } from './sync/cola.js'

beforeAll(async () => {
  await cargarFixture()
})

describe('datos de prueba', () => {
  it('carga los productos y no duplica en una segunda carga', async () => {
    expect(await db.productos.count()).toBe(CANTIDAD_PRODUCTOS)
    await cargarFixture()
    await cargarFixture()
    expect(await db.productos.count()).toBe(CANTIDAD_PRODUCTOS)
    expect(await db.perfiles.count()).toBe(PERFILES_PRUEBA.length)
  })
  it('todos los productos tienen foto y como mucho un color', async () => {
    const todos = await productos.listar()
    expect(todos.every((p) => p.fotos.length >= 1 && p.colores.length <= 1)).toBe(true)
    expect(todos.some((p) => p.colores.length === 0)).toBe(true)
  })
})

describe('buscarPorCodigo', () => {
  it('"mn5", "MN-005" y "5" devuelven MN-005 primero', async () => {
    for (const q of ['mn5', 'MN-005', 'mn 05', '5']) {
      const r = await productos.buscarPorCodigo(q)
      expect(r[0].codigo).toBe('MN-005')
    }
  })
  it('un prefijo devuelve varios, ordenados', async () => {
    const r = await productos.buscarPorCodigo('mn-01')
    expect(r.map((p) => p.codigo)).toEqual(expect.arrayContaining(['MN-001', 'MN-010']))
  })
  it('si no parece código busca por nombre', async () => {
    const r = await productos.buscarPorCodigo('blazer')
    expect(r.length).toBeGreaterThan(0)
    expect(r.every((p) => /blazer/i.test(p.nombre))).toBe(true)
  })
  it('vacío o sin coincidencias devuelve lista vacía', async () => {
    expect(await productos.buscarPorCodigo('')).toEqual([])
    expect(await productos.buscarPorCodigo('zzzzqq')).toEqual([])
  })
})

describe('productos CRUD', () => {
  it('rechaza código repetido y datos inválidos', async () => {
    const [p] = await productos.listar()
    await expect(productos.crear({ codigo: p.codigo, nombre: 'X', categoria_id: p.categoria_id, precio_usd_cent: 100 })).rejects.toThrow(/código/)
    await expect(productos.crear({ codigo: 'ZZ-1', nombre: '', categoria_id: p.categoria_id, precio_usd_cent: 100 })).rejects.toThrow()
    await expect(productos.crear({ codigo: 'ZZ-1', nombre: 'X', categoria_id: p.categoria_id, precio_usd_cent: 10.5 })).rejects.toThrow()
  })
  it('un solo color por producto: crea, cambia el color conservando su id y da de baja', async () => {
    const [base] = await productos.listar()
    const datos = { codigo: 'ZZ-001', nombre: 'Prueba', categoria_id: base.categoria_id, precio_usd_cent: 1000, fotos: [{ ruta: '/x.jpg' }] }
    await expect(productos.crear({ ...datos, colores: [{ nombre: 'Rojo', hex: '#f00' }, { nombre: 'Azul', hex: '#00f' }] })).rejects.toThrow(/un solo color/)
    const nuevo = await productos.crear({ ...datos, colores: [{ nombre: 'Rojo', hex: '#f00' }] })
    const rojo = nuevo.colores[0]
    const editado = await productos.actualizar(nuevo.id, { ...nuevo, nombre: 'Prueba 2', colores: [{ id: rojo.id, nombre: 'Verde', hex: '#0f0' }] })
    expect(editado.nombre).toBe('Prueba 2')
    expect(editado.colores).toEqual([expect.objectContaining({ id: rojo.id, nombre: 'Verde' })])
    const sinColor = await productos.actualizar(nuevo.id, { ...editado, colores: [] })
    expect(sinColor.colores).toEqual([])
    await productos.eliminar(nuevo.id)
    expect((await productos.listar()).some((p) => p.id === nuevo.id)).toBe(false)
    expect((await productos.listar({ soloActivos: false })).some((p) => p.id === nuevo.id)).toBe(true)
  })
})

describe('venta, stock y cola', () => {
  // Un producto con color y stock (el stock es del producto).
  async function productoConStock() {
    for (const p of await productos.listar()) {
      const antes = await stock.stockDe(p.id)
      if (p.colores.length && antes >= 24) return { p, color: p.colores[0], antes }
    }
    throw new Error('sin stock en el seed')
  }

  it('una venta descuenta stock, numera por vendedor y entra a la cola', async () => {
    const { p, color, antes } = await productoConStock()
    const venta = await ventas.crear({
      vendedor_id: 'p-alex',
      moneda: 'usd',
      tipo_cambio: 1,
      metodo_pago: 'efectivo',
      items: [{ producto_id: p.id, color_id: color.id, cantidad: 2, unidad: 'unidad', precio_cent: p.precio_usd_cent }],
    })
    expect(venta.numero).toMatch(/^NV-AM-0001$/)
    expect(venta.vendedor_nombre).toBe('Alex Molina')
    expect(venta.items[0]).toMatchObject({ codigo: p.codigo, nombre: p.nombre, color_nombre: color.nombre })
    expect(venta.total_cent).toBe(2 * p.precio_usd_cent)
    expect(venta.sync_status).toBe('pending')
    expect(venta.items[0]).toMatchObject({ unidad_nombre: 'unidad', equivalencia: 1, cantidad: 2, unidades: 2 })
    expect(await stock.stockDe(p.id)).toBe(antes - 2)
    expect(await pendientes()).toBeGreaterThanOrEqual(1)

    // Sin color en la venta: toma el del producto.
    const otra = await ventas.crear({
      vendedor_id: 'p-alex',
      moneda: 'bs',
      tipo_cambio: 6.96,
      metodo_pago: 'transferencia',
      items: [{ producto_id: p.id, cantidad: 1, precio_cent: 100 }],
    })
    expect(otra.numero).toBe('NV-AM-0002')
    expect(otra.items[0]).toMatchObject({ color_id: color.id, color_nombre: color.nombre })
    expect(otra.items[0]).toMatchObject({ unidad_nombre: 'unidad', unidades: 1 })
    expect(await stock.stockDe(p.id)).toBe(antes - 3)
  })

  it('vende un producto sin color', async () => {
    const p = (await productos.listar()).find((x) => x.colores.length === 0)
    const antes = await stock.stockDe(p.id)
    const v = await ventas.crear({ vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: p.id, cantidad: 5, precio_cent: 100 }] })
    expect(v.items[0]).toMatchObject({ color_id: null, color_nombre: '' })
    expect(await stock.stockDe(p.id)).toBe(antes - 5)
    // Nada de fracciones, ni presentaciones que el producto no tiene.
    const base = { vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo' }
    await expect(ventas.crear({ ...base, items: [{ producto_id: p.id, cantidad: 1.5, precio_cent: 100 }] })).rejects.toThrow(/números enteros/)
    const fardo = await unidades.crear({ nombre: 'Fardo', equivalencia: 50 })
    await expect(ventas.crear({ ...base, items: [{ producto_id: p.id, cantidad: 1, unidad_medida_id: fardo.id, precio_cent: 100 }] })).rejects.toThrow(/ya no se vende por fardo/)
  })

  it('vende por docena: descuenta cantidad × equivalencia y la nota guarda la presentación', async () => {
    const docena = await unidades.crear({ nombre: ' Docena ', equivalencia: 12 })
    expect(docena).toMatchObject({ nombre: 'docena', equivalencia: 12 })
    await expect(unidades.crear({ nombre: 'DOCENA', equivalencia: 6 })).rejects.toThrow(/Ya existe/)
    await expect(unidades.crear({ nombre: 'unidad', equivalencia: 6 })).rejects.toThrow(/unidad base/)
    await expect(unidades.crear({ nombre: 'par', equivalencia: 1 })).rejects.toThrow(/2 unidades o más/)
    const { p, antes } = await productoConStock()
    const conDocena = await productos.actualizar(p.id, { ...p, presentaciones: [{ unidad_medida_id: docena.id, precio_usd_cent: null }] })
    expect(conDocena.presentaciones).toEqual([expect.objectContaining({ unidad_medida_id: docena.id, precio_usd_cent: null, unidad: expect.objectContaining({ nombre: 'docena' }) })])
    // Editar sin mandar presentaciones (ej. importación) no las borra.
    const { presentaciones: _sin, ...sinPresentaciones } = conDocena
    expect((await productos.actualizar(p.id, sinPresentaciones)).presentaciones).toHaveLength(1)
    await expect(unidades.eliminar(docena.id)).rejects.toThrow(/La usan 1 producto/)

    const v = await ventas.crear({ vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: p.id, cantidad: 2, unidad_medida_id: docena.id, precio_cent: 9000 }] })
    expect(v.items[0]).toMatchObject({ unidad_medida_id: docena.id, unidad_nombre: 'docena', equivalencia: 12, cantidad: 2, unidades: 24, subtotal_cent: 18000 })
    expect(v.total_cent).toBe(18000)
    expect(await stock.stockDe(p.id)).toBe(antes - 24)
    const enCola = await db.cola_sync.where('entidad_id').equals(v.id).first()
    expect(enCola.payload.movimientos[0].delta).toBe(-24)
    await ventas.anular(v.id, { motivo: 'prueba', usuario_id: 'p-alex' })
    expect(await stock.stockDe(p.id)).toBe(antes)
  })

  it('el descuento queda registrado: el total es lo cobrado y viaja en la cola', async () => {
    const { p } = await productoConStock()
    const datos = { vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: p.id, cantidad: 1, precio_cent: 10000 }] }

    const porcentaje = await ventas.crear({ ...datos, descuento: { modo: 'porcentaje', valor: 12.5 } })
    expect(porcentaje).toMatchObject({ descuento_modo: 'porcentaje', descuento_porcentaje: 12.5, descuento_cent: 1250, total_cent: 8750 })
    expect(porcentaje).not.toHaveProperty('descuento')
    const enCola = await db.cola_sync.where('entidad_id').equals(porcentaje.id).first()
    expect(enCola.payload.venta).toMatchObject({ descuento_modo: 'porcentaje', descuento_cent: 1250, total_cent: 8750 })

    expect(await ventas.crear({ ...datos, descuento: { modo: 'monto', valor: 3000 } })).toMatchObject({ descuento_modo: 'monto', descuento_porcentaje: null, descuento_cent: 3000, total_cent: 7000 })
    expect(await ventas.crear({ ...datos, descuento: { modo: 'porcentaje', valor: 100 } })).toMatchObject({ descuento_cent: 10000, total_cent: 0 })
    expect(await ventas.crear(datos)).toMatchObject({ descuento_modo: null, descuento_porcentaje: null, descuento_cent: 0, total_cent: 10000 })
    // Un porcentaje que no llega a un centavo no queda como descuento (el servidor lo rechazaría).
    expect(await ventas.crear({ ...datos, items: [{ ...datos.items[0], precio_cent: 10 }], descuento: { modo: 'porcentaje', valor: 0.01 } })).toMatchObject({ descuento_modo: null, descuento_porcentaje: null, descuento_cent: 0, total_cent: 10 })

    await expect(ventas.crear({ ...datos, descuento: { modo: 'monto', valor: 10001 } })).rejects.toThrow(/mayor que el total/)
    await expect(ventas.crear({ ...datos, descuento: { modo: 'porcentaje', valor: 101 } })).rejects.toThrow(/100%/)
    await expect(ventas.crear({ ...datos, descuento: { modo: 'monto', valor: 0 } })).rejects.toThrow(/mayor a 0/)

    // Filtro «solo con descuento»: quedan las 3 con descuento de este test; sin el filtro aparecen también las demás.
    const conDescuento = await ventas.listar({ con_descuento: true })
    expect(conDescuento.length).toBeGreaterThanOrEqual(3)
    expect(conDescuento.every((v) => v.descuento_cent > 0)).toBe(true)
    expect((await ventas.listar({})).length).toBeGreaterThan(conDescuento.length)
  })

  it('descontar una nota ya hecha: recalcula el total, guarda quién y cuándo, y viaja en la cola', async () => {
    const { p } = await productoConStock()
    const v = await ventas.crear({ vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: p.id, cantidad: 2, precio_cent: 10000 }] })
    const con = await ventas.descontar(v.id, { descuento: { modo: 'porcentaje', valor: 10 }, usuario_id: 'p-paula' })
    expect(con).toMatchObject({ descuento_modo: 'porcentaje', descuento_porcentaje: 10, descuento_cent: 2000, total_cent: 18000, descuento_por: 'p-paula', sync_status: 'pending' })
    expect(con.descuento_en).toBeTruthy()
    const enCola = (await db.cola_sync.where('entidad_id').equals(v.id).toArray()).find((i) => i.operacion === 'descuento')
    expect(enCola.payload).toMatchObject({ id: v.id, descuento_modo: 'porcentaje', descuento_cent: 2000 })
    expect(enCola.payload).not.toHaveProperty('descuento_por')
    // Cambiarlo parte de lo que suman los productos; quitarlo vuelve al total original.
    expect(await ventas.descontar(v.id, { descuento: { modo: 'monto', valor: 500 }, usuario_id: 'p-paula' })).toMatchObject({ descuento_porcentaje: null, descuento_cent: 500, total_cent: 19500 })
    expect(await ventas.descontar(v.id, { descuento: null, usuario_id: 'p-paula' })).toMatchObject({ descuento_modo: null, descuento_cent: 0, total_cent: 20000, descuento_por: null, descuento_en: null })
    await expect(ventas.descontar(v.id, { descuento: { modo: 'monto', valor: 20001 }, usuario_id: 'p-paula' })).rejects.toThrow(/mayor que el total/)
    await ventas.anular(v.id, { motivo: 'x', usuario_id: 'p-paula' })
    await expect(ventas.descontar(v.id, { descuento: { modo: 'monto', valor: 1 }, usuario_id: 'p-paula' })).rejects.toThrow(/anulada/)
  })

  it('rechaza un color que no es del producto', async () => {
    const { p } = await productoConStock()
    const otro = (await productos.listar()).find((x) => x.id !== p.id && x.colores.length)
    await expect(
      ventas.crear({ vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: p.id, color_id: otro.colores[0].id, cantidad: 1, precio_cent: 100 }] }),
    ).rejects.toThrow(/color/)
  })

  it('una venta inválida no deja nada a medias', async () => {
    const { p, color } = await productoConStock()
    const antesVentas = await db.ventas.count()
    const antesMovs = await db.movimientos_stock.count()
    await expect(
      ventas.crear({ vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: p.id, color_id: color.id, cantidad: 0, precio_cent: 100 }] }),
    ).rejects.toThrow()
    expect(await db.ventas.count()).toBe(antesVentas)
    expect(await db.movimientos_stock.count()).toBe(antesMovs)
  })

  it('anular devuelve el stock y exige motivo; no se anula dos veces', async () => {
    const { p, color } = await productoConStock()
    const antes = await stock.stockDe(p.id)
    const v = await ventas.crear({
      vendedor_id: 'p-bruno',
      moneda: 'usd',
      tipo_cambio: 1,
      metodo_pago: 'efectivo',
      items: [{ producto_id: p.id, color_id: color.id, cantidad: 1, precio_cent: 500 }],
    })
    expect(await stock.stockDe(p.id)).toBe(antes - 1)
    await expect(ventas.anular(v.id, { motivo: '  ', usuario_id: 'p-admin' })).rejects.toThrow(/motivo/)
    const a = await ventas.anular(v.id, { motivo: 'error de carga', usuario_id: 'p-admin' })
    expect(a.estado).toBe('anulada')
    expect(await stock.stockDe(p.id)).toBe(antes)
    await expect(ventas.anular(v.id, { motivo: 'otra vez', usuario_id: 'p-admin' })).rejects.toThrow(/anulada/)
  })

  it('comisiones: marcar como pagadas (en lote) y ocultarlas de la pantalla', async () => {
    const { p, color } = await productoConStock()
    const nueva = () => ventas.crear({
      vendedor_id: 'p-alex',
      moneda: 'usd',
      tipo_cambio: 1,
      metodo_pago: 'efectivo',
      items: [{ producto_id: p.id, color_id: color.id, cantidad: 1, precio_cent: 500 }],
    })
    const [a, b] = [await nueva(), await nueva()]
    expect(a.comision_pagada).toBeFalsy()

    await ventas.marcarComision([a.id, b.id], { pagada: true })
    expect((await ventas.obtener(b.id)).comision_pagada).toBe(true)
    expect((await ventas.obtener(b.id)).comision_pagada_en).toBeTruthy()
    // Una entrada de cola por venta (si no, la segunda quedaría "por enviar" para siempre).
    const cola = await db.cola_sync.filter((i) => i.operacion === 'comision').toArray()
    expect(cola.map((i) => i.entidad_id).sort()).toEqual([a.id, b.id].sort())
    expect((await ventas.listar({ comision_pagada: true })).map((v) => v.id)).toEqual(expect.arrayContaining([a.id, b.id]))

    await ventas.marcarComision(a.id, { oculta: true })
    expect((await ventas.listar({ comision_oculta: false })).some((v) => v.id === a.id)).toBe(false)

    await ventas.marcarComision(a.id, { pagada: false, oculta: false })
    const revertida = await ventas.obtener(a.id)
    expect(revertida.comision_pagada).toBe(false)
    expect(revertida.comision_oculta).toBe(false)
    expect(revertida.comision_pagada_en).toBeNull()
  })

  it('transferencias: nacen pendientes, se completan con o sin comprobante y pueden volver a pendientes', async () => {
    const { p, color } = await productoConStock()
    const nueva = (metodo_pago) => ventas.crear({ vendedor_id: 'p-alex', moneda: 'usd', tipo_cambio: 1, metodo_pago, items: [{ producto_id: p.id, color_id: color.id, cantidad: 1, precio_cent: 500 }] })
    const [a, b, efectivo] = [await nueva('transferencia'), await nueva('transferencia'), await nueva('efectivo')]
    const ids = async (t) => (await ventas.listar({ transferencia: t })).map((v) => v.id)
    expect(await ids('pendiente')).toEqual(expect.arrayContaining([a.id, b.id]))
    expect([...(await ids('pendiente')), ...(await ids('completada'))]).not.toContain(efectivo.id)

    await ventas.completarTransferencia(a.id)
    await ventas.completarTransferencia(b.id, { comprobante: new Blob(['x'], { type: 'image/jpeg' }) })
    expect(await ids('pendiente')).not.toEqual(expect.arrayContaining([a.id]))
    expect(await ids('completada')).toEqual(expect.arrayContaining([a.id, b.id]))
    const conArchivo = await ventas.obtener(b.id)
    expect(conArchivo).toMatchObject({ comprobante_completado: true, sync_status: 'pending' })
    expect(conArchivo.comprobante_blob).toBeTruthy()
    expect(conArchivo.comprobante_local_id).toBeTruthy()
    expect(conArchivo.comprobante_completado_en).toBeTruthy()
    expect((await ventas.obtener(a.id)).comprobante_blob).toBeUndefined()
    // Una entrada de cola por venta: el envío lee el estado de la venta en ese momento.
    const cola = await db.cola_sync.filter((i) => i.operacion === 'comprobante').toArray()
    expect(cola.map((i) => i.entidad_id).sort()).toEqual([a.id, b.id].sort())

    await ventas.reabrirTransferencia(b.id)
    const reabierta = await ventas.obtener(b.id)
    expect(reabierta).toMatchObject({ comprobante_completado: false, comprobante_completado_en: null, comprobante_ruta: null })
    expect(reabierta.comprobante_blob).toBeUndefined()
    expect(await ids('pendiente')).toContain(b.id)

    await expect(ventas.completarTransferencia(efectivo.id)).rejects.toThrow(/no es por transferencia/)
    // Las ventas de antes de esta función no tienen el dato: cuentan como completadas (sin comprobante).
    await db.ventas.update(a.id, { comprobante_completado: undefined })
    expect(await ids('completada')).toContain(a.id)
  })

  it('la cola se vacía al sincronizar y reintenta con espera si falla', async () => {
    const falla = async () => {
      throw new Error('sin servidor')
    }
    const t0 = Date.now()
    const r1 = await procesar({ enviar: falla, ahora: t0 })
    expect(r1.errores).toBeGreaterThan(0)
    expect((await db.ventas.where('sync_status').equals('error').count())).toBeGreaterThan(0)
    // todavía no toca reintentar
    const r2 = await procesar({ enviar: async () => {}, ahora: t0 + 1 })
    expect(r2.enviadas).toBe(0)
    // pasada la espera, se envía y todo queda sincronizado
    const r3 = await procesar({ enviar: async () => {}, ahora: t0 + 10 * 60_000 })
    expect(r3.enviadas).toBeGreaterThan(0)
    expect(await pendientes()).toBe(0)
    expect(await db.ventas.where('sync_status').equals('pending').count()).toBe(0)
    expect(await db.ventas.where('sync_status').equals('error').count()).toBe(0)
  })
})

describe('config y perfiles', () => {
  it('tiene valores base y guarda cambios', async () => {
    expect((await config.obtener('tipo_cambio')).bs).toBe(6.96)
    await config.guardar('url_catalogo', 'https://ejemplo.test')
    expect(await config.obtener('url_catalogo')).toBe('https://ejemplo.test')
    expect(await config.obtener('no_existe', 'x')).toBe('x')
  })
  it('perfiles con iniciales', async () => {
    const alex = await perfiles.obtener('p-alex')
    expect(alex.iniciales).toBe('AM')
  })
})

describe('número de nota', () => {
  it('en un dispositivo nuevo sigue desde la última nota descargada (no vuelve a 0001)', async () => {
    const [p] = await productos.listar()
    // Simula una nota de esa persona que vino del servidor (otro dispositivo) y un correlativo local en cero.
    await db.ventas.add({ id: 'venta-de-otro-dispositivo', numero: 'NV-NT-0007', vendedor_id: 'p-nuria', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', total_cent: 0, estado: 'activa', sync_status: 'synced', creada_en: new Date().toISOString() })
    await db.config.delete('correlativo:p-nuria')
    const v = await ventas.crear({ vendedor_id: 'p-nuria', moneda: 'usd', tipo_cambio: 1, metodo_pago: 'efectivo', items: [{ producto_id: p.id, color_id: p.colores[0].id, cantidad: 1, unidad: 'unidad', precio_cent: 100 }] })
    expect(v.numero).toBe('NV-NT-0008')
  })
})
