// Sincronización con Supabase. El cliente (`sb`) llega como parámetro: así se prueba con un Postgres real en memoria.
//   ENVÍO   enviarRemoto(sb, item)  → lo usa la cola (cola.js). Cada operación es idempotente: reenviar no duplica.
//   BAJADA  descargar(sb)           → trae lo que cambió en el servidor desde la última vez y lo guarda en el dispositivo.
// Regla de oro de la bajada: si algo está "por enviar" en este dispositivo, NO se pisa con lo del servidor.
import { db } from '../db.js'

export const BUCKET = 'erp_productos'
// Privado (datos bancarios): se ve con un enlace firmado. Ruta: `<venta_id>/<archivo>`.
export const BUCKET_COMPROBANTES = 'erp_comprobantes'
const SOLAPE_MS = 5_000
const PAGINA = 1_000
const LOTE_IN = 100
const SOLO_LOCAL = /^(correlativo:|sync_|origen$)/

const fallar = (error, contexto) => {
  if (error) throw Object.assign(new Error(`${contexto}: ${error.message}`), { code: error.code })
}
const rpc = async (sb, nombre, p) => {
  const { data, error } = await sb.rpc(nombre, { p })
  fallar(error, nombre)
  return data
}
const por = (lista, n) => Array.from({ length: Math.ceil(lista.length / n) }, (_, i) => lista.slice(i * n, i * n + n))

// ───────────────────────────── ENVÍO ─────────────────────────────

const pick = (o, claves) => Object.fromEntries(claves.map((k) => [k, o[k]]))
const movimiento = (m) => pick(m, ['id', 'producto_id', 'color_id', 'delta', 'motivo', 'creado_en'])

export function armarVenta({ venta, items, movimientos }) {
  return {
    ...pick(venta, ['id', 'numero', 'vendedor_id', 'vendedor_nombre', 'moneda', 'tipo_cambio', 'metodo_pago', 'cliente_nombre', 'cliente_telefono', 'cliente_email', 'cliente_direccion', 'metodo_entrega', 'retira_nombre', 'total_cent', 'creada_en']),
    descuento_modo: venta.descuento_modo ?? null,
    descuento_porcentaje: venta.descuento_porcentaje ?? null,
    descuento_cent: venta.descuento_cent ?? 0,
    // unidad_medida_id/unidad_nombre/equivalencia: la presentación (una nota encolada con la versión anterior no los trae: va por unidad).
    items: items.map((i) => pick(i, ['id', 'producto_id', 'color_id', 'codigo', 'nombre', 'color_nombre', 'cantidad', 'unidad_medida_id', 'unidad_nombre', 'equivalencia', 'unidades', 'precio_cent', 'subtotal_cent'])),
    movimientos: movimientos.map(movimiento),
  }
}

async function subirImagen(sb, ruta, blob) {
  const { error } = await sb.storage.from(BUCKET).upload(ruta, blob, { upsert: true, contentType: blob.type || 'image/jpeg' })
  fallar(error, 'subir foto')
  return sb.storage.from(BUCKET).getPublicUrl(ruta).data.publicUrl
}

async function enviarProducto(sb, id) {
  const p = await db.productos.get(id)
  if (!p) return
  const [colores, fotos, presentaciones, cat] = await Promise.all([
    db.producto_colores.where('producto_id').equals(id).toArray(),
    db.producto_fotos.where('producto_id').equals(id).toArray(),
    db.producto_presentaciones.where('producto_id').equals(id).toArray(),
    p.categoria_id ? db.categorias.get(p.categoria_id) : null,
  ])
  // Las fotos subidas desde el celular viajan primero a Storage; en el dispositivo la foto pasa de "blob" a su dirección pública.
  for (const f of fotos) {
    if (!f.blob) continue
    f.ruta = await subirImagen(sb, `${p.codigo}/${f.id}.jpg`, f.blob)
    await db.producto_fotos.update(f.id, { ruta: f.ruta, blob: undefined })
  }
  await rpc(sb, 'erp_guardar_producto', {
    ...pick(p, ['id', 'codigo', 'nombre', 'descripcion', 'precio_usd_cent', 'nuevo', 'activo']),
    categoria: cat ? pick(cat, ['id', 'nombre', 'orden']) : null,
    colores: colores.sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0)).map((c, orden) => ({ id: c.id, nombre: c.nombre, hex: c.hex, orden })),
    fotos: fotos.sort((a, b) => a.orden - b.orden).map((f, orden) => ({ id: f.id, orden, ruta: f.ruta })),
    presentaciones: presentaciones.sort((a, b) => a.orden - b.orden).map((x, orden) => ({ id: x.id, unidad_medida_id: x.unidad_medida_id, precio_usd_cent: x.precio_usd_cent ?? null, orden })),
  })
}

// Manda el estado actual de la transferencia (no el del momento en que se encoló): si se cambió dos veces, va lo último.
// El archivo se sube con el id que le dio el dispositivo: reenviar no crea otro, y si mientras subía se eligió
// otro comprobante, ese queda en el dispositivo para el próximo envío.
async function enviarComprobante(sb, id) {
  const v = await db.ventas.get(id)
  if (!v) return
  const completado = v.comprobante_completado !== false
  let ruta = completado ? (v.comprobante_ruta ?? null) : null
  const subido = completado && v.comprobante_blob ? v.comprobante_local_id : null
  if (subido) {
    ruta = `${id}/${subido}.${v.comprobante_blob.type === 'application/pdf' ? 'pdf' : 'jpg'}`
    const { error } = await sb.storage.from(BUCKET_COMPROBANTES).upload(ruta, v.comprobante_blob, { upsert: true, contentType: v.comprobante_blob.type || 'image/jpeg' })
    fallar(error, 'subir comprobante')
  }
  const r = await rpc(sb, 'erp_completar_transferencia', { id, completado, ruta })
  if (subido) {
    await db.transaction('rw', db.ventas, async () => {
      const ahora = await db.ventas.get(id)
      if (ahora?.comprobante_local_id === subido) await db.ventas.update(id, { comprobante_ruta: ruta, comprobante_blob: undefined, comprobante_local_id: undefined })
    })
  }
  // Si falla, el archivo anterior queda sin uso en el bucket: no rompe nada.
  if (r?.ruta_anterior) await sb.storage.from(BUCKET_COMPROBANTES).remove([r.ruta_anterior]).catch(() => {})
}

async function enviarMovimiento(sb, id) {
  const m = await db.movimientos_stock.get(id)
  if (!m) return
  const { error } = await sb.from('erp_movimientos_stock').upsert(pick(m, ['id', 'producto_id', 'color_id', 'tipo', 'delta', 'motivo', 'usuario_id', 'venta_id', 'creado_en']), { onConflict: 'id', ignoreDuplicates: true })
  // 23503: el producto (o la nota) se eliminó en el servidor mientras esto esperaba. No hay a qué cargarle el stock.
  if (error?.code === '23503') return
  fallar(error, 'movimiento de stock')
}

async function enviarConfig(sb, clave) {
  const fila = await db.config.get(clave)
  if (!fila) return
  let valor = fila.valor
  if (clave === 'logo' && valor?.blob) {
    const ext = { 'image/png': 'png', 'image/svg+xml': 'svg' }[valor.blob.type] ?? 'jpg'
    valor = { ruta: await subirImagen(sb, `_config/logo.${ext}`, valor.blob) }
    await db.config.put({ clave, valor })
  }
  const { error } = await sb.from('erp_config').upsert({ clave, valor }, { onConflict: 'clave' })
  fallar(error, `ajuste ${clave}`)
}

async function enviarPerfil(sb, id) {
  const p = await db.perfiles.get(id)
  if (!p) return
  const { error } = await sb.from('erp_perfiles').update(pick(p, ['nombre', 'telefono', 'activo'])).eq('id', id)
  fallar(error, 'perfil')
}

async function enviarCategoria(sb, id) {
  const c = await db.categorias.get(id)
  if (!c) return
  const { error } = await sb.from('erp_categorias').upsert(pick(c, ['id', 'nombre', 'orden']), { onConflict: 'id' })
  fallar(error, 'categoría')
}

export async function enviarRemoto(sb, item) {
  switch (`${item.entidad}/${item.operacion}`) {
    case 'venta/crear':
      return rpc(sb, 'erp_registrar_venta', armarVenta(item.payload))
    case 'venta/anular':
      return rpc(sb, 'erp_anular_venta', { id: item.entidad_id, motivo: item.payload.motivo, anulada_en: item.payload.anulada_en, movimientos: item.payload.movimientos.map(movimiento) })
    case 'venta/descuento':
      return rpc(sb, 'erp_descontar_venta', item.payload)
    case 'venta/comision':
      return rpc(sb, 'erp_actualizar_comision_venta', item.payload)
    case 'venta/comprobante':
      return enviarComprobante(sb, item.entidad_id)
    case 'producto/guardar':
      return enviarProducto(sb, item.entidad_id)
    case 'movimiento/registrar':
      return enviarMovimiento(sb, item.entidad_id)
    case 'config/guardar':
      return enviarConfig(sb, item.entidad_id)
    case 'perfil/actualizar':
      return enviarPerfil(sb, item.entidad_id)
    case 'categoria/guardar':
      return enviarCategoria(sb, item.entidad_id)
    case 'unidad/guardar':
      return rpc(sb, 'erp_guardar_unidad', pick(item.payload, ['id', 'nombre', 'equivalencia', 'eliminado']))
    default:
      throw new Error(`Operación desconocida en la cola: ${item.entidad}/${item.operacion}`)
  }
}

// ───────────────────────────── BAJADA ─────────────────────────────

const urlFoto = (sb, ruta) => (/^(https?:)?\/\//.test(ruta) || ruta.startsWith('/') ? ruta : sb.storage.from(BUCKET).getPublicUrl(ruta).data.publicUrl)

async function pendientes() {
  const items = await db.cola_sync.where('estado').anyOf('pendiente', 'error').toArray()
  return new Set(items.map((i) => `${i.entidad}:${i.entidad_id}`))
}

// orden: columna por la que se pagina ('updated_at' para lo incremental; venta_items no la tiene y se ordena por id).
async function traer(sb, tabla, { desde, orden = 'updated_at', filtros = (q) => q } = {}) {
  const filas = []
  for (let desdeFila = 0; ; desdeFila += PAGINA) {
    let q = sb.from(tabla).select('*')
    if (desde) q = q.gt('updated_at', desde)
    const { data, error } = await filtros(q).order(orden, { ascending: true }).range(desdeFila, desdeFila + PAGINA - 1)
    fallar(error, `descargar ${tabla}`)
    filas.push(...data)
    if (data.length < PAGINA) return filas
  }
}

const maximo = (filas, previo) => filas.reduce((m, f) => (f.updated_at > m ? f.updated_at : m), previo ?? '')
const conSolape = (iso) => (iso ? new Date(new Date(iso).getTime() - SOLAPE_MS).toISOString() : null)

// Producto eliminado en el servidor: se quita del dispositivo con su stock, y lo que esperaba enviarse de él se descarta.
export async function borrarProductosDelDispositivo(ids) {
  await db.transaction('rw', [db.productos, db.producto_colores, db.producto_fotos, db.producto_presentaciones, db.movimientos_stock, db.cola_sync], async () => {
    const movs = await db.movimientos_stock.where('producto_id').anyOf(ids).primaryKeys()
    await db.cola_sync.filter((c) => (c.entidad === 'producto' && ids.includes(c.entidad_id)) || (c.entidad === 'movimiento' && movs.includes(c.entidad_id))).delete()
    await db.movimientos_stock.bulkDelete(movs)
    await db.producto_presentaciones.where('producto_id').anyOf(ids).delete()
    await db.producto_colores.where('producto_id').anyOf(ids).delete()
    await db.producto_fotos.where('producto_id').anyOf(ids).delete()
    await db.productos.bulkDelete(ids)
  })
}

// Limpiezas hechas en el servidor (productos eliminados, notas e historial borrados). Lo afectado se borra del dispositivo
// y, para notas e historial, se vuelve a bajar entero (así queda idéntico al servidor). Nunca se toca lo que está por enviarse.
async function aplicarLimpiezas(sb, meta, nuevo, bloqueados) {
  const limpiezas = await traer(sb, 'erp_limpiezas', { desde: conSolape(meta.limpiezas) })
  const vistas = new Set(meta.limpiezas_vistas ?? [])
  nuevo.limpiezas = maximo(limpiezas, meta.limpiezas)
  nuevo.limpiezas_vistas = limpiezas.map((l) => l.id)
  // Un dispositivo que todavía no bajó nada ya va a recibir los datos limpios.
  if (!meta.productos && !meta.movimientos && !meta.ventas) return

  for (const l of limpiezas.filter((x) => !vistas.has(x.id))) {
    if (l.tipo === 'productos') {
      await borrarProductosDelDispositivo(l.ids)
    } else if (l.tipo === 'ventas') {
      await db.transaction('rw', db.ventas, db.venta_items, async () => {
        const ids = await db.ventas.filter((v) => v.sync_status === 'synced' && !bloqueados.has(`venta:${v.id}`)).primaryKeys()
        await db.venta_items.where('venta_id').anyOf(ids).delete()
        await db.ventas.bulkDelete(ids)
      })
      delete nuevo.ventas
    } else if (l.tipo === 'movimientos') {
      await db.movimientos_stock
        .filter((m) => !bloqueados.has(`movimiento:${m.id}`) && !(m.venta_id && bloqueados.has(`venta:${m.venta_id}`)))
        .delete()
      delete nuevo.movimientos
    }
  }
}

export async function descargar(sb) {
  const bloqueados = await pendientes()
  const meta = (await db.config.get('sync_ultima'))?.valor ?? {}
  const nuevo = { ...meta }
  const resumen = {}
  await aplicarLimpiezas(sb, meta, nuevo, bloqueados)

  // Perfiles y categorías son pocos: se bajan completos. Lo que ya no está en el servidor (borrado por la administración)
  // se quita del dispositivo, salvo lo que espera subirse. Una respuesta vacía no borra nada (nunca queda sin equipo).
  const perfilesServidor = await traer(sb, 'erp_perfiles')
  const perfiles = perfilesServidor.filter((p) => !bloqueados.has(`perfil:${p.id}`))
  await db.perfiles.bulkPut(perfiles.map((p) => pick(p, ['id', 'nombre', 'iniciales', 'rol', 'telefono', 'activo', 'usuario'])))
  if (perfilesServidor.length) {
    const enServidor = new Set(perfilesServidor.map((p) => p.id))
    await db.perfiles.filter((p) => !enServidor.has(p.id) && !bloqueados.has(`perfil:${p.id}`)).delete()
  }
  resumen.perfiles = perfiles.length

  const categorias = await traer(sb, 'erp_categorias')
  await db.transaction('rw', db.categorias, db.productos, async () => {
    for (const c of categorias) {
      // Si este dispositivo tenía la misma categoría con otro id, se unifica.
      const igual = await db.categorias.where('nombre').equals(c.nombre).first()
      if (igual && igual.id !== c.id) {
        await db.productos.where('categoria_id').equals(igual.id).modify({ categoria_id: c.id })
        await db.categorias.delete(igual.id)
      }
      await db.categorias.put(pick(c, ['id', 'nombre', 'orden']))
    }
    // Categorías borradas en el servidor: fuera, salvo las que esperan subirse o que usa algún producto del dispositivo.
    const enServidor = new Set(categorias.map((c) => c.id))
    const usadas = new Set(await db.productos.orderBy('categoria_id').uniqueKeys())
    await db.categorias.filter((c) => !enServidor.has(c.id) && !bloqueados.has(`categoria:${c.id}`) && !usadas.has(c.id)).delete()
  })
  resumen.categorias = categorias.length

  const config = (await traer(sb, 'erp_config')).filter((c) => !SOLO_LOCAL.test(c.clave) && !bloqueados.has(`config:${c.clave}`))
  await db.config.bulkPut(config.map((c) => ({ clave: c.clave, valor: c.valor })))
  resumen.config = config.length

  // Unidades de medida: son pocas, se bajan completas. Las eliminadas se quitan del dispositivo.
  const unidadesMedida = (await traer(sb, 'erp_unidades_medida')).filter((u) => !bloqueados.has(`unidad:${u.id}`))
  await db.transaction('rw', db.unidades_medida, async () => {
    await db.unidades_medida.bulkDelete(unidadesMedida.filter((u) => u.eliminado).map((u) => u.id))
    await db.unidades_medida.bulkPut(unidadesMedida.filter((u) => !u.eliminado).map((u) => pick(u, ['id', 'nombre', 'equivalencia'])))
  })
  resumen.unidades = unidadesMedida.length

  // Productos con sus colores, fotos y presentaciones: si cambió algo de un producto, se baja el producto completo.
  const productos = (await traer(sb, 'erp_productos', { desde: conSolape(nuevo.productos) })).filter((p) => !bloqueados.has(`producto:${p.id}`))
  for (const lote of por(productos, LOTE_IN)) {
    const ids = lote.map((p) => p.id)
    const [colores, fotos, presentaciones] = await Promise.all([
      traer(sb, 'erp_producto_colores', { filtros: (q) => q.in('producto_id', ids).eq('eliminado', false) }),
      traer(sb, 'erp_producto_fotos', { filtros: (q) => q.in('producto_id', ids) }),
      traer(sb, 'erp_producto_presentaciones', { filtros: (q) => q.in('producto_id', ids) }),
    ])
    await db.transaction('rw', [db.productos, db.producto_colores, db.producto_fotos, db.producto_presentaciones], async () => {
      await db.producto_colores.where('producto_id').anyOf(ids).delete()
      await db.producto_fotos.where('producto_id').anyOf(ids).delete()
      await db.producto_presentaciones.where('producto_id').anyOf(ids).delete()
      await db.productos.bulkPut(lote.map((p) => pick(p, ['id', 'codigo', 'nombre', 'categoria_id', 'descripcion', 'precio_usd_cent', 'nuevo', 'activo', 'creado_en'])))
      await db.producto_colores.bulkPut(colores.map((c) => pick(c, ['id', 'producto_id', 'nombre', 'hex', 'orden'])))
      await db.producto_fotos.bulkPut(fotos.map((f) => ({ id: f.id, producto_id: f.producto_id, orden: f.orden, ruta: urlFoto(sb, f.ruta) })))
      await db.producto_presentaciones.bulkPut(presentaciones.map((x) => ({ ...pick(x, ['id', 'producto_id', 'unidad_medida_id', 'orden']), precio_usd_cent: x.precio_usd_cent ?? null })))
    })
  }
  nuevo.productos = maximo(productos, nuevo.productos)
  resumen.productos = productos.length

  // Movimientos de stock (las ventas y anulaciones de todos los dispositivos). Mismo id local y remoto: no se duplican.
  const movimientos = await traer(sb, 'erp_movimientos_stock', { desde: conSolape(nuevo.movimientos) })
  for (const lote of por(movimientos, 500)) await db.movimientos_stock.bulkPut(lote.map((m) => pick(m, ['id', 'producto_id', 'color_id', 'tipo', 'delta', 'motivo', 'usuario_id', 'venta_id', 'creado_en'])))
  nuevo.movimientos = maximo(movimientos, nuevo.movimientos)
  resumen.movimientos = movimientos.length

  // Ventas (solo las que este usuario puede ver) con sus ítems.
  const ventas = (await traer(sb, 'erp_ventas', { desde: conSolape(nuevo.ventas) })).filter((v) => !bloqueados.has(`venta:${v.id}`))
  for (const lote of por(ventas, LOTE_IN)) {
    const ids = lote.map((v) => v.id)
    const items = await traer(sb, 'erp_venta_items', { orden: 'id', filtros: (q) => q.in('venta_id', ids) })
    await db.transaction('rw', db.ventas, db.venta_items, async () => {
      await db.venta_items.where('venta_id').anyOf(ids).delete()
      await db.ventas.bulkPut(lote.map((v) => ({ ...pick(v, ['id', 'numero', 'vendedor_id', 'vendedor_nombre', 'moneda', 'metodo_pago', 'cliente_nombre', 'cliente_telefono', 'cliente_email', 'cliente_direccion', 'metodo_entrega', 'retira_nombre', 'estado', 'anulada_en', 'anulacion_motivo', 'creada_en']), tipo_cambio: Number(v.tipo_cambio), total_cent: Number(v.total_cent), descuento_modo: v.descuento_modo ?? null, descuento_porcentaje: v.descuento_porcentaje == null ? null : Number(v.descuento_porcentaje), descuento_cent: Number(v.descuento_cent) || 0, descuento_por: v.descuento_por ?? null, descuento_por_nombre: v.descuento_por_nombre ?? '', descuento_en: v.descuento_en ?? null, comision_pagada: !!v.comision_pagada, comision_pagada_en: v.comision_pagada_en ?? null, comision_oculta: !!v.comision_oculta, comision_oculta_en: v.comision_oculta_en ?? null, comprobante_completado: v.comprobante_completado !== false, comprobante_completado_en: v.comprobante_completado_en ?? null, comprobante_ruta: v.comprobante_ruta ?? null, sync_status: 'synced' })))
      await db.venta_items.bulkPut(items.map((i) => ({ ...pick(i, ['id', 'venta_id', 'producto_id', 'color_id', 'codigo', 'nombre', 'color_nombre', 'unidades']), unidad_medida_id: i.unidad_medida_id ?? null, unidad_nombre: i.unidad_nombre ?? 'unidad', equivalencia: Number(i.equivalencia) || 1, cantidad: Number(i.cantidad), precio_cent: Number(i.precio_cent), subtotal_cent: Number(i.subtotal_cent) })))
    })
  }
  nuevo.ventas = maximo(ventas, nuevo.ventas)
  resumen.ventas = ventas.length

  await db.config.put({ clave: 'sync_ultima', valor: nuevo })
  return resumen
}
