// Cálculos de una venta en curso. Todo en centavos enteros; el precio de lista está en USD: por unidad, o el de cada
// presentación (docena, caja…), calculado o propio. Cada línea se vende en una presentación (unidadId).
import { aUnidades, opcionDe, subtotal, UNIDAD_BASE_ID } from '../../lib/unidades.js'
import { convertirDesdeUsd } from '../../lib/moneda.js'

export { CANTIDAD_MAXIMA, esCantidadValida, normalizarCantidad, subtotal, textoCantidad, textoUnidades } from '../../lib/unidades.js'

// Presentación de la línea (una línea de un borrador viejo no tiene unidadId: es por unidad).
export const unidadDeLinea = (linea) => linea.unidadId ?? UNIDAD_BASE_ID

// Tipo de cambio que se guarda en la venta: 1 para USD, o cuántas unidades de esa moneda vale 1 USD.
export function tipoCambioDe(moneda, tc) {
  if (moneda === 'usd') return 1
  const tasa = tc?.[moneda]
  if (!tasa) throw new Error(`Falta cargar el tipo de cambio de ${moneda.toUpperCase()} en Ajustes.`)
  return tasa
}

// Precio de una unidad en la moneda de la venta; un precio manual (solo con permiso) tiene prioridad.
export function precioUnidad({ precioUsdCent, moneda, tc, manualCent = null }) {
  if (manualCent !== null && manualCent !== undefined) return manualCent
  return convertirDesdeUsd(precioUsdCent, moneda, tc)
}

// Precio de UNA presentación de la línea en la moneda de la venta (manual primero).
export const precioLinea = ({ producto, unidadId, moneda, tc, manualCent = null }) =>
  precioUnidad({ precioUsdCent: opcionDe(producto, unidadId).precio_usd_cent, moneda, tc, manualCent })


export function totalDeLineas(lineas) {
  return lineas.reduce((t, l) => t + subtotal(l.cantidad, l.precioCent), 0)
}

// Suma una línea; si ya está el mismo producto en la misma presentación, junta las cantidades.
export function agregarLinea(lineas, nueva) {
  const i = lineas.findIndex((l) => l.productoId === nueva.productoId && unidadDeLinea(l) === unidadDeLinea(nueva))
  if (i === -1) return [...lineas, nueva]
  return lineas.map((l, k) => (k === i ? { ...l, cantidad: l.cantidad + nueva.cantidad } : l))
}

// Unidades base que pide cada producto (sumando sus líneas: se puede vender por docena y suelto a la vez).
// equivalenciaDe(linea): cuántas unidades trae la presentación de la línea.
export function pedidoPorProducto(lineas, equivalenciaDe) {
  const pedido = {}
  for (const l of lineas) pedido[l.productoId] = (pedido[l.productoId] ?? 0) + aUnidades(l.cantidad, equivalenciaDe(l))
  return pedido
}

// Líneas cuyo producto pide más unidades de las que hay (stockPorProducto: { producto_id: unidades }).
export function lineasSinStock(lineas, stockPorProducto, equivalenciaDe = () => 1) {
  const pedido = pedidoPorProducto(lineas, equivalenciaDe)
  return lineas.filter((l) => pedido[l.productoId] > (stockPorProducto[l.productoId] ?? 0))
}
