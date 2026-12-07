// Excel de ventas: notas, detalle de ítems y resumen por moneda (las monedas nunca se suman entre sí).
import { comisionDeUnidades, COMISION_UNIDAD_USD_CENT_POR_DEFECTO, unidadesDe } from '../../lib/comisiones.js'
import { descuentosPorMoneda, hayDescuento, subtotalDe } from '../../lib/descuentos.js'
import { METODOS_ENTREGA } from '../../lib/entrega.js'
import { crearLibro } from '../../lib/excel.js'
import { META_MONEDA, totalesPorMoneda } from '../../lib/moneda.js'
import { MARCA } from '../../lib/marca.js'
import { unidadDeItem } from '../../lib/unidades.js'

const PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia' }
const SYNC = { pending: 'Pendiente', synced: 'Sincronizada', error: 'Con problema' }
const anulada = (f) => (f.estado === 'Anulada' ? 'error' : null)
const tipoDescuento = (v) => (!hayDescuento(v) ? '' : v.descuento_modo === 'porcentaje' ? `${String(v.descuento_porcentaje).replace('.', ',')}%` : 'Monto fijo')

export function libroVentas(ventas, filtros = [], montoComision = COMISION_UNIDAD_USD_CENT_POR_DEFECTO) {
  const filasVentas = ventas.map((v) => ({
    numero: v.numero,
    fecha: v.creada_en,
    vendedor: v.vendedor_nombre,
    cliente: v.cliente_nombre,
    telefono: v.cliente_telefono ?? '',
    email: v.cliente_email ?? '',
    direccion: v.cliente_direccion ?? '',
    moneda: META_MONEDA[v.moneda].corto,
    total: v.total_cent / 100,
    descuento: (Number(v.descuento_cent) || 0) / 100,
    descuento_tipo: tipoDescuento(v),
    descuento_por: hayDescuento(v) ? (v.descuento_por_nombre || v.vendedor_nombre || '') : '',
    subtotal: subtotalDe(v) / 100,
    unidades: unidadesDe(v.items),
    pago: PAGO[v.metodo_pago],
    entrega: METODOS_ENTREGA[v.metodo_entrega] ?? '',
    retira: v.retira_nombre ?? '',
    tc: v.tipo_cambio,
    estado: v.estado === 'anulada' ? 'Anulada' : 'Activa',
    sync: SYNC[v.sync_status] ?? '',
  }))
  const filasDetalle = ventas.flatMap((v) =>
    (v.items ?? []).map((i) => ({
      numero: v.numero,
      fecha: v.creada_en,
      codigo: i.codigo,
      nombre: i.nombre,
      color: i.color_nombre,
      cantidad: Number(i.cantidad),
      presentacion: unidadDeItem(i).nombre,
      unidades: Number(i.unidades) || Number(i.cantidad) * unidadDeItem(i).equivalencia,
      moneda: META_MONEDA[v.moneda].corto,
      precio: i.precio_cent / 100,
      subtotal: i.subtotal_cent / 100,
      estado: v.estado === 'anulada' ? 'Anulada' : 'Activa',
    })),
  )
  const activas = ventas.filter((v) => v.estado !== 'anulada')
  const descuentos = descuentosPorMoneda(activas)
  const filasResumen = totalesPorMoneda(activas).map((t) => {
    const deLaMoneda = activas.filter((v) => v.moneda === t.moneda)
    const unidades = deLaMoneda.reduce((s, v) => s + unidadesDe(v.items), 0)
    const descuento = descuentos.find((d) => d.moneda === t.moneda)
    return { moneda: META_MONEDA[t.moneda].nombre, ventas: deLaMoneda.length, unidades, total: t.total_cent / 100, descuentos: (descuento?.cent ?? 0) / 100, con_descuento: descuento?.ventas ?? 0, comision: comisionDeUnidades(unidades, montoComision) / 100 }
  })

  return {
    titulo: `${MARCA.nombre} · Ventas`,
    filtros,
    hojas: [
      {
        nombre: 'Ventas',
        columnas: [
          { titulo: 'Nota', clave: 'numero', ancho: 14 },
          { titulo: 'Fecha', clave: 'fecha', tipo: 'fecha', ancho: 17 },
          { titulo: 'Vendedor/a', clave: 'vendedor', ancho: 20 },
          { titulo: 'Cliente', clave: 'cliente', ancho: 22 },
          { titulo: 'Teléfono', clave: 'telefono', ancho: 15 },
          { titulo: 'Moneda', clave: 'moneda', ancho: 9 },
          { titulo: 'Total', clave: 'total', tipo: 'dinero', ancho: 13 },
          { titulo: 'Descuento', clave: 'descuento', tipo: 'dinero', ancho: 13 },
          { titulo: 'Tipo de descuento', clave: 'descuento_tipo', ancho: 13 },
          { titulo: 'Descuento aplicado por', clave: 'descuento_por', ancho: 18 },
          { titulo: 'Subtotal sin descuento', clave: 'subtotal', tipo: 'dinero', ancho: 13 },
          { titulo: 'Unidades', clave: 'unidades', tipo: 'entero', ancho: 10 },
          { titulo: 'Pago', clave: 'pago', ancho: 14 },
          { titulo: 'Entrega', clave: 'entrega', ancho: 11 },
          { titulo: 'Retira', clave: 'retira', ancho: 20 },
          { titulo: 'Estado', clave: 'estado', ancho: 10, tono: anulada },
          { titulo: 'Envío', clave: 'sync', ancho: 13, tono: (f) => (f.sync === 'Con problema' ? 'error' : f.sync === 'Pendiente' ? 'alerta' : null) },
          { titulo: 'Tipo de cambio', clave: 'tc', tipo: 'decimal', ancho: 13 },
          { titulo: 'Correo', clave: 'email', ancho: 24 },
          { titulo: 'Dirección', clave: 'direccion', ancho: 28 },
        ],
        filas: filasVentas,
      },
      {
        nombre: 'Detalle',
        columnas: [
          { titulo: 'Nota', clave: 'numero', ancho: 14 },
          { titulo: 'Fecha', clave: 'fecha', tipo: 'fecha', ancho: 17 },
          { titulo: 'Código', clave: 'codigo', ancho: 10 },
          { titulo: 'Producto', clave: 'nombre', ancho: 32 },
          { titulo: 'Color', clave: 'color', ancho: 14 },
          { titulo: 'Cantidad', clave: 'cantidad', tipo: 'entero', ancho: 10 },
          { titulo: 'Se vendió por', clave: 'presentacion', ancho: 13 },
          { titulo: 'Unidades', clave: 'unidades', tipo: 'entero', ancho: 10 },
          { titulo: 'Moneda', clave: 'moneda', ancho: 9 },
          { titulo: 'Precio (de lo vendido)', clave: 'precio', tipo: 'dinero', ancho: 18 },
          { titulo: 'Subtotal', clave: 'subtotal', tipo: 'dinero', ancho: 13 },
          { titulo: 'Estado', clave: 'estado', ancho: 10, tono: anulada },
        ],
        filas: filasDetalle,
      },
      {
        nombre: 'Resumen por moneda',
        columnas: [
          { titulo: 'Moneda', clave: 'moneda', ancho: 16 },
          { titulo: 'Ventas activas', clave: 'ventas', tipo: 'entero', ancho: 15 },
          { titulo: 'Unidades', clave: 'unidades', tipo: 'entero', ancho: 12 },
          { titulo: 'Total vendido', clave: 'total', tipo: 'dinero', ancho: 16 },
          { titulo: 'Descuentos', clave: 'descuentos', tipo: 'dinero', ancho: 14 },
          { titulo: 'Ventas con descuento', clave: 'con_descuento', tipo: 'entero', ancho: 15 },
          { titulo: 'Comisión (USD)', clave: 'comision', tipo: 'dinero', ancho: 15 },
        ],
        filas: filasResumen,
      },
    ],
  }
}

export const crearExcelVentas = (ventas, filtros, montoComision) => crearLibro(libroVentas(ventas, filtros, montoComision))
