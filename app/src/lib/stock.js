import { textoUnidades } from './unidades.js'

// Estado de stock de un color (unidades y umbral en unidades). Nunca solo por color: lleva texto.
export function estadoStock(unidades, umbral) {
  if (unidades <= 0) return { clave: 'agotado', texto: 'Agotado' }
  if (unidades <= umbral) return { clave: 'bajo', texto: `Quedan ${textoUnidades(unidades)}` }
  return { clave: 'ok', texto: textoUnidades(unidades) }
}
