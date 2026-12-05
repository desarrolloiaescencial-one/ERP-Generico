// Cálculos de una venta en curso. Todo en centavos enteros; el precio de lista está en USD por unidad.
import { subtotal } from '../../lib/unidades.js'
import { convertirDesdeUsd } from '../../lib/moneda.js'

export { CANTIDAD_MAXIMA, esCantidadValida, normalizarCantidad, subtotal, textoCantidad, textoUnidades } from '../../lib/unidades.js'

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


export function totalDeLineas(lineas) {
  return lineas.reduce((t, l) => t + subtotal(l.cantidad, l.precioCent), 0)
}

// Suma una línea; si ya está el mismo producto, junta las cantidades.
export function agregarLinea(lineas, nueva) {
  const i = lineas.findIndex((l) => l.productoId === nueva.productoId)
  if (i === -1) return [...lineas, nueva]
  return lineas.map((l, k) => (k === i ? { ...l, cantidad: l.cantidad + nueva.cantidad } : l))
}

// Líneas que piden más de lo que hay del producto (stockPorProducto: { producto_id: unidades }).
export function lineasSinStock(lineas, stockPorProducto) {
  return lineas.filter((l) => l.cantidad > (stockPorProducto[l.productoId] ?? 0))
}
