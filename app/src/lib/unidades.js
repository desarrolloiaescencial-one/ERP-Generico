// Todo se vende, se carga y se cuenta por UNIDAD (prendas enteras). El stock se guarda en unidades.
export const CANTIDAD_MAXIMA = 999
export const normalizarCantidad = (n) => Math.min(CANTIDAD_MAXIMA, Math.max(1, Math.round(Number(n) || 0)))
export const esCantidadValida = (n) => Number.isInteger(n) && n > 0

const formato = new Intl.NumberFormat('es-BO', { maximumFractionDigits: 0 })
export const textoCantidad = (n) => formato.format(n)

// Unidades como texto: "12 u." (corto) / "1 unidad" / "12 unidades".
export const textoUnidades = (n, { corto = true } = {}) => {
  if (corto) return `${textoCantidad(n)} u.`
  return `${textoCantidad(n)} ${Math.abs(n) === 1 ? 'unidad' : 'unidades'}`
}

// Lo que escribe la persona ("5", "12") → unidades enteras, o error. permitirCero: para un conteo real (ajuste).
export function leerUnidades(texto, { permitirCero = false } = {}) {
  const t = String(texto ?? '').trim().replace(',', '.')
  const n = Number(t)
  if (t === '' || !Number.isFinite(n) || n < 0) return { error: 'Ingresá la cantidad en unidades (ej. 1, 5, 12).' }
  if (!Number.isInteger(n)) return { error: 'Solo unidades enteras (ej. 1, 5, 12).' }
  if (n === 0 && !permitirCero) return { error: 'La cantidad debe ser mayor a 0.' }
  return { unidades: n }
}

export const subtotal = (cantidad, precioCent) => Math.round(cantidad * precioCent)
