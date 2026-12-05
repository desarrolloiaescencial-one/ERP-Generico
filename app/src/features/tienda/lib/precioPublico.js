// Precio público de UNA unidad, en USD, Bs y ARS.
// Reutiliza la función del sistema de nota para heredar su redondeo exacto.
import { precioUnidad } from '../../ventas/calculos.js'

const tasaValida = (t) => typeof t === 'number' && Number.isFinite(t) && t > 0

/**
 * @param {{ precioUsdCent: number|null|undefined, ajustes?: {tipo_cambio_bs?: any, tipo_cambio_ars?: any, tipo_cambio_es_ejemplo?: boolean} }} p
 * @returns {{ oculto: boolean, monedas: {moneda: 'usd'|'ars'|'bs', unidad: number}[] }}
 */
export function precioPublico({ precioUsdCent, ajustes } = {}) {
  // Precio oculto o inválido: nunca se calcula nada ("a consultar"). Null no es cero.
  if (!Number.isInteger(precioUsdCent) || precioUsdCent < 0) return { oculto: true, monedas: [] }

  const tc = {
    bs: ajustes?.tipo_cambio_bs == null ? NaN : Number(ajustes.tipo_cambio_bs),
    ars: ajustes?.tipo_cambio_ars == null ? NaN : Number(ajustes.tipo_cambio_ars),
  }
  // Con una tasa de ejemplo no se muestran importes convertidos: solo USD.
  const convertir = !ajustes?.tipo_cambio_es_ejemplo
  const monedas = []
  for (const moneda of ['usd', 'ars', 'bs']) {
    if (moneda !== 'usd' && (!convertir || !tasaValida(tc[moneda]))) continue
    monedas.push({ moneda, unidad: precioUnidad({ precioUsdCent, moneda, tc }) })
  }
  return { oculto: false, monedas }
}
