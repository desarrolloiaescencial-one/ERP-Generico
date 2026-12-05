// Comisión de vendedores: monto fijo en dólares por UNIDAD vendida, sin importar la moneda de la venta.
//   El monto se define en Ajustes (erp_config.comision_unidad_usd_cent). Las ventas anuladas no suman.
//   Se calcula por vendedor y por período.
export const COMISION_UNIDAD_USD_CENT_POR_DEFECTO = 10

// Monto por unidad cargado en Ajustes (centavos de USD); si falta o es inválido, el de fábrica.
export const montoComision = (cfg) => {
  const n = Number(cfg?.comision_unidad_usd_cent)
  return Number.isInteger(n) && n >= 0 ? n : COMISION_UNIDAD_USD_CENT_POR_DEFECTO
}

// Unidades vendidas en una lista de ítems.
export const unidadesDe = (items = []) => items.reduce((t, i) => t + (Number(i.unidades) || 0), 0)

export const comisionDeUnidades = (unidades, montoCent = COMISION_UNIDAD_USD_CENT_POR_DEFECTO) => Math.round(unidades * montoCent)

// ventas: con `items`. Devuelve [{ vendedor_id, ventas, unidades, comision_usd_cent }] sin las anuladas.
export function comisionesPorVendedor(ventas, montoCent = COMISION_UNIDAD_USD_CENT_POR_DEFECTO) {
  const m = new Map()
  for (const v of ventas) {
    if (v.estado === 'anulada') continue
    const f = m.get(v.vendedor_id) ?? { vendedor_id: v.vendedor_id, ventas: [], unidades: 0 }
    f.ventas.push(v)
    f.unidades += unidadesDe(v.items)
    m.set(v.vendedor_id, f)
  }
  return [...m.values()].map((f) => ({ ...f, comision_usd_cent: comisionDeUnidades(f.unidades, montoCent) }))
}
