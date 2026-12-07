// Repositorio de ventas.
//   crear(datos) · anular(id, { motivo, usuario_id }) · obtener(id) · listar(filtros) · listarConItems(filtros)
//   marcarComision(ids, { pagada, oculta }) · completarTransferencia(id, { comprobante }) · reabrirTransferencia(id)
//   descontar(id, { descuento, usuario_id })
// Crear una venta es UNA transacción: nota + ítems + descuento de stock + cola de sincronización.
// Si algo falla no queda nada a medias. Las ventas se anulan; solo el superadmin borra notas viejas (limpieza.js).
import { z } from 'zod'
import { db } from '../../db.js'
import { nuevoId } from '../../../lib/id.js'
import { calcularDescuento, hayDescuento, subtotalDe } from '../../../lib/descuentos.js'
import { aUnidades, esCantidadValida, subtotal, UNIDAD_BASE, UNIDAD_BASE_ID } from '../../../lib/unidades.js'
import { METODOS_ENTREGA } from '../../../lib/entrega.js'
import { MONEDAS } from '../../../lib/moneda.js'
import { transferenciaPendiente } from '../../../lib/transferencias.js'
import { encolar } from '../../sync/cola.js'
import { insertarMovimiento } from './stock.js'

// valor: % (hasta dos decimales) en modo porcentaje, centavos en modo monto. null: sin descuento.
const esquemaDescuento = z
  .discriminatedUnion('modo', [
    z.object({ modo: z.literal('porcentaje'), valor: z.number().positive('El descuento debe ser mayor a 0.').max(100, 'El descuento no puede pasar de 100%.').transform((n) => Math.round(n * 100) / 100) }),
    z.object({ modo: z.literal('monto'), valor: z.number().int().positive('El descuento debe ser mayor a 0.') }),
  ])
  .nullable()
  .default(null)

// Los campos del descuento de una venta (cent ya calculado). por/en: quién lo aplicó y cuándo.
const camposDescuento = (descuento, cent, por, en) => {
  const con = cent > 0
  return {
    descuento_modo: con ? descuento.modo : null,
    descuento_porcentaje: con && descuento.modo === 'porcentaje' ? descuento.valor : null,
    descuento_cent: cent,
    descuento_por: con ? por.id : null,
    descuento_por_nombre: con ? (por.nombre ?? '') : '',
    descuento_en: con ? en : null,
  }
}

const esquemaVenta = z.object({
  vendedor_id: z.string().min(1, 'Falta el vendedor.'),
  moneda: z.enum(MONEDAS),
  tipo_cambio: z.number().positive('El tipo de cambio debe ser mayor a 0.'),
  metodo_pago: z.enum(['efectivo', 'transferencia']),
  cliente_nombre: z.string().trim().default(''),
  cliente_telefono: z.string().trim().default(''),
  cliente_email: z
    .string()
    .trim()
    .default('')
    .refine((s) => s === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s), 'El correo está mal escrito (debe ser como nombre@gmail.com). Si el cliente no tiene correo, dejá el campo vacío.'),
  cliente_direccion: z.string().trim().default(''),
  metodo_entrega: z.enum(Object.keys(METODOS_ENTREGA)).nullable().default(null),
  retira_nombre: z.string().trim().default(''),
  // Solo encargadas y administración (lo controla la pantalla y lo exige el servidor).
  descuento: esquemaDescuento,
  items: z
    .array(
      z.object({
        producto_id: z.string().min(1),
        // El color es el del producto (informativo, opcional): en la venta no se elige.
        color_id: z.string().min(1).nullable().default(null),
        // Cantidad entera de la presentación (2 docenas); unidad_medida_id: en qué se vende (la unidad suelta si no viene).
        cantidad: z.number().positive('La cantidad debe ser mayor a 0.').refine(esCantidadValida, 'La cantidad va en números enteros.'),
        unidad_medida_id: z.string().min(1).default(UNIDAD_BASE_ID),
        // Precio de UNA presentación, en la moneda de la venta.
        precio_cent: z.number().int().min(0),
      }),
    )
    .min(1, 'Agregá al menos un producto.'),
})

async function config(clave, porDefecto) {
  const f = await db.config.get(clave)
  return f ? f.valor : porDefecto
}

// El correlativo sigue desde la nota más alta de esa persona que haya en el dispositivo: en un celular nuevo
// (o después de cerrar sesión) las ventas propias se descargan del servidor y la numeración no vuelve a 0001.
async function siguienteNumero(vendedor_id) {
  const clave = `correlativo:${vendedor_id}`
  const perfil = await db.perfiles.get(vendedor_id)
  const prefijo = `NV-${perfil?.iniciales ?? 'XX'}-`
  // numeros_borrados: la nota más alta de cada prefijo que se borró en una limpieza (para no volver a usar esos números).
  let ultimo = Math.max(await config(clave, 0), (await config('numeros_borrados', {}))[prefijo] ?? 0)
  await db.ventas.where('vendedor_id').equals(vendedor_id).each((v) => {
    if (v.numero?.startsWith(prefijo)) ultimo = Math.max(ultimo, Number.parseInt(v.numero.slice(prefijo.length), 10) || 0)
  })
  const n = ultimo + 1
  await db.config.put({ clave, valor: n })
  return `${prefijo}${String(n).padStart(4, '0')}`
}

export const ventas = {
  async crear(datos) {
    const d = esquemaVenta.parse(datos)
    const idVenta = nuevoId()
    await db.transaction('rw', [db.ventas, db.venta_items, db.movimientos_stock, db.config, db.cola_sync, db.perfiles, db.productos, db.producto_colores, db.unidades_medida, db.producto_presentaciones], async () => {
      // Se guarda una copia del nombre, color y presentación: la nota debe seguir diciendo lo mismo aunque el producto cambie después.
      const items = []
      for (const i of d.items) {
        const prod = await db.productos.get(i.producto_id)
        if (!prod) throw new Error('Uno de los productos ya no existe.')
        // Si no viene, se usa el color del producto (si tiene).
        const color = i.color_id
          ? await db.producto_colores.get(i.color_id)
          : await db.producto_colores.where('producto_id').equals(prod.id).first()
        if (i.color_id && color?.producto_id !== prod.id) throw new Error(`El color no corresponde a ${prod.codigo}.`)
        const unidad = i.unidad_medida_id === UNIDAD_BASE_ID ? UNIDAD_BASE : await db.unidades_medida.get(i.unidad_medida_id)
        const seVende = unidad && (unidad === UNIDAD_BASE || (await db.producto_presentaciones.where({ producto_id: prod.id }).filter((x) => x.unidad_medida_id === unidad.id).count()) > 0)
        if (!seVende) throw new Error(`${prod.codigo} ya no se vende${unidad ? ` por ${unidad.nombre}` : ' en esa presentación'}. Quitalo y agregalo de nuevo.`)
        items.push({
          ...i,
          color_id: color?.id ?? null,
          id: nuevoId(),
          venta_id: idVenta,
          codigo: prod.codigo,
          nombre: prod.nombre,
          color_nombre: color?.nombre ?? '',
          unidad_medida_id: unidad.id,
          unidad_nombre: unidad.nombre,
          equivalencia: unidad.equivalencia,
          unidades: aUnidades(i.cantidad, unidad.equivalencia),
          subtotal_cent: subtotal(i.cantidad, i.precio_cent),
        })
      }
      const subtotalVenta = items.reduce((t, i) => t + i.subtotal_cent, 0)
      const descuento_cent = calcularDescuento(subtotalVenta, d.descuento)
      if (descuento_cent > subtotalVenta) throw new Error('El descuento no puede ser mayor que el total de la venta.')
      const { items: _omitidos, descuento: _descuento, ...cabecera } = d
      const vendedor = await db.perfiles.get(d.vendedor_id)
      const creadaEn = new Date().toISOString()
      const venta = {
        ...cabecera,
        vendedor_nombre: vendedor?.nombre ?? '',
        id: idVenta,
        numero: await siguienteNumero(d.vendedor_id),
        total_cent: subtotalVenta - descuento_cent,
        // Un porcentaje que no llega a un centavo no es un descuento. Lo aplica quien registra la venta.
        ...camposDescuento(d.descuento, descuento_cent, { id: d.vendedor_id, nombre: vendedor?.nombre }, creadaEn),
        // Transferencia: queda pendiente hasta que se complete (con o sin comprobante). Ver completarTransferencia.
        comprobante_completado: false,
        comprobante_completado_en: null,
        comprobante_ruta: null,
        estado: 'activa',
        sync_status: 'pending',
        creada_en: creadaEn,
      }
      await db.ventas.add(venta)
      await db.venta_items.bulkAdd(items)
      const movimientos = []
      for (const i of items) {
        movimientos.push(await insertarMovimiento({
          producto_id: i.producto_id,
          color_id: i.color_id,
          tipo: 'venta',
          delta: -i.unidades,
          motivo: venta.numero,
          usuario_id: d.vendedor_id,
          venta_id: idVenta,
        }))
      }
      // Los movimientos viajan con la nota y con sus mismos ids: así al descargar no se cuentan dos veces.
      await encolar({ operacion: 'crear', entidad: 'venta', entidad_id: idVenta, payload: { venta, items, movimientos } })
    })
    return ventas.obtener(idVenta)
  },

  async anular(id, { motivo, usuario_id }) {
    if (!String(motivo ?? '').trim()) throw new Error('Indicá el motivo de la anulación.')
    await db.transaction('rw', db.ventas, db.venta_items, db.movimientos_stock, db.cola_sync, db.productos, async () => {
      const venta = await db.ventas.get(id)
      if (!venta) throw new Error('La venta no existe.')
      if (venta.estado === 'anulada') throw new Error('La venta ya está anulada.')
      const items = await db.venta_items.where('venta_id').equals(id).toArray()
      const anuladaEn = new Date().toISOString()
      const movimientos = []
      for (const i of items) {
        // Producto eliminado: no hay stock al que devolverle las unidades.
        if (!i.producto_id || !(await db.productos.get(i.producto_id))) continue
        movimientos.push(await insertarMovimiento({
          producto_id: i.producto_id,
          color_id: i.color_id,
          tipo: 'anulacion',
          delta: i.unidades,
          motivo: `Anulación ${venta.numero}: ${motivo}`,
          usuario_id,
          venta_id: id,
        }))
      }
      await db.ventas.update(id, { estado: 'anulada', anulada_en: anuladaEn, anulacion_motivo: motivo, sync_status: 'pending' })
      await encolar({ operacion: 'anular', entidad: 'venta', entidad_id: id, payload: { motivo, usuario_id, anulada_en: anuladaEn, movimientos } })
    })
    return ventas.obtener(id)
  },

  // Poner, cambiar o quitar (descuento null) el descuento de una nota activa, aunque sea de otra persona.
  // Encargadas y administración: lo controla la pantalla y lo exige el servidor. La comisión no cambia (es por unidad).
  async descontar(id, { descuento, usuario_id }) {
    const d = esquemaDescuento.parse(descuento)
    await db.transaction('rw', db.ventas, db.cola_sync, db.perfiles, async () => {
      const v = await db.ventas.get(id)
      if (!v) throw new Error('La venta no existe.')
      if (v.estado === 'anulada') throw new Error('La venta está anulada.')
      const sub = subtotalDe(v)
      const cent = calcularDescuento(sub, d)
      if (cent > sub) throw new Error('El descuento no puede ser mayor que el total de la venta.')
      const quien = await db.perfiles.get(usuario_id)
      const campos = camposDescuento(d, cent, { id: usuario_id, nombre: quien?.nombre }, new Date().toISOString())
      await db.ventas.update(id, { ...campos, total_cent: sub - cent, sync_status: 'pending' })
      const { descuento_por: _por, descuento_por_nombre: _nombre, ...payload } = campos
      await encolar({ operacion: 'descuento', entidad: 'venta', entidad_id: id, payload: { id, ...payload } })
    })
    return ventas.obtener(id)
  },

  async obtener(id) {
    const venta = await db.ventas.get(id)
    if (!venta) return undefined
    return { ...venta, items: await db.venta_items.where('venta_id').equals(id).toArray() }
  },

  // transferencia: 'pendiente' | 'completada' (solo ventas por transferencia).
  async listar({ vendedor_id, moneda, metodo_pago, sync_status, estado, desde, hasta, comision_pagada, comision_oculta, con_descuento, transferencia } = {}) {
    let lista = await db.ventas.toArray()
    if (vendedor_id) lista = lista.filter((v) => v.vendedor_id === vendedor_id)
    if (moneda) lista = lista.filter((v) => v.moneda === moneda)
    if (metodo_pago) lista = lista.filter((v) => v.metodo_pago === metodo_pago)
    if (sync_status) lista = lista.filter((v) => v.sync_status === sync_status)
    if (estado) lista = lista.filter((v) => v.estado === estado)
    if (desde) lista = lista.filter((v) => v.creada_en >= desde)
    if (hasta) lista = lista.filter((v) => v.creada_en <= hasta)
    if (comision_pagada !== undefined) lista = lista.filter((v) => !!v.comision_pagada === comision_pagada)
    if (comision_oculta !== undefined) lista = lista.filter((v) => !!v.comision_oculta === comision_oculta)
    if (con_descuento) lista = lista.filter(hayDescuento)
    if (transferencia) lista = lista.filter((v) => v.metodo_pago === 'transferencia' && transferenciaPendiente(v) === (transferencia === 'pendiente'))
    return lista.sort((a, b) => b.creada_en.localeCompare(a.creada_en))
  },
  // Para exportar: cada venta con sus ítems.
  async listarConItems(filtros) {
    const lista = await ventas.listar(filtros)
    const items = await db.venta_items.where('venta_id').anyOf(lista.map((v) => v.id)).toArray()
    return lista.map((v) => ({ ...v, items: items.filter((i) => i.venta_id === v.id) }))
  },
  // Comisión pagada / oculta de la pantalla (no toca la nota ni el stock). Una entrada de cola por venta,
  // así cada una vuelve a 'synced' por su cuenta y la descarga no pisa las que están por enviarse.
  async marcarComision(ids, { pagada, oculta } = {}) {
    const lista = Array.isArray(ids) ? ids : [ids]
    if (!lista.length) return
    const ahora = new Date().toISOString()
    const cambios = { sync_status: 'pending' }
    const payload = {}
    if (pagada !== undefined) {
      payload.comision_pagada = !!pagada
      Object.assign(cambios, { comision_pagada: !!pagada, comision_pagada_en: pagada ? ahora : null })
    }
    if (oculta !== undefined) {
      payload.comision_oculta = !!oculta
      Object.assign(cambios, { comision_oculta: !!oculta, comision_oculta_en: oculta ? ahora : null })
    }
    await db.transaction('rw', db.ventas, db.cola_sync, async () => {
      for (const id of lista) {
        await db.ventas.update(id, cambios)
        await encolar({ operacion: 'comision', entidad: 'venta', entidad_id: id, payload: { id, ...payload } })
      }
    })
  },

  // Completa una transferencia. comprobante: Blob (foto ya comprimida o PDF) o nada (se lo mostraron en persona).
  // Ya completada: con comprobante lo reemplaza; sin él deja el que tenía.
  // El archivo queda en el dispositivo y se sube al sincronizar (sync/remoto.js); con el id se sabe si cambió mientras tanto.
  async completarTransferencia(id, { comprobante } = {}) {
    await cambiarTransferencia(id, (v) => ({
      comprobante_completado: true,
      comprobante_completado_en: v.comprobante_completado_en ?? new Date().toISOString(),
      ...(comprobante && { comprobante_blob: comprobante, comprobante_local_id: nuevoId() }),
    }))
  },

  // Vuelve a pendientes y quita el comprobante.
  async reabrirTransferencia(id) {
    await cambiarTransferencia(id, () => ({
      comprobante_completado: false,
      comprobante_completado_en: null,
      comprobante_ruta: null,
      comprobante_blob: undefined,
      comprobante_local_id: undefined,
    }))
  },
}

async function cambiarTransferencia(id, cambios) {
  await db.transaction('rw', db.ventas, db.cola_sync, async () => {
    const v = await db.ventas.get(id)
    if (!v) throw new Error('La venta no existe.')
    if (v.metodo_pago !== 'transferencia') throw new Error('La venta no es por transferencia.')
    if (v.estado === 'anulada') throw new Error('La venta está anulada.')
    await db.ventas.update(id, { ...cambios(v), sync_status: 'pending' })
    // El envío lee el estado actual de la venta: si se cambia dos veces sin conexión, va lo último.
    await encolar({ operacion: 'comprobante', entidad: 'venta', entidad_id: id, payload: { id } })
  })
}
