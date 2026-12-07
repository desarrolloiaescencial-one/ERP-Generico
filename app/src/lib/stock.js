import { textoStock, textoUnidades } from './unidades.js'

// Estado de stock de un producto (unidades y umbral en unidades). Nunca solo por color: lleva texto.
// unidadesProducto: sus unidades de medida (unidad, docena…); si tiene más de una, se muestra el desglose
// ("2 cajas + 3 unidades · 51 u.").
export function estadoStock(unidades, umbral, unidadesProducto = []) {
  if (unidades <= 0) return { clave: 'agotado', texto: 'Agotado' }
  const desglose = unidadesProducto.some((u) => u.equivalencia > 1) && unidades >= Math.min(...unidadesProducto.filter((u) => u.equivalencia > 1).map((u) => u.equivalencia))
  const texto = desglose ? `${textoStock(unidades, unidadesProducto)} · ${textoUnidades(unidades)}` : textoUnidades(unidades)
  if (unidades <= umbral) return { clave: 'bajo', texto: `Quedan ${texto}` }
  return { clave: 'ok', texto }
}
