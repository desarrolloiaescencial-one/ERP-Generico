import { nuevoId } from '../../../lib/id.js'
import { leerMonto } from '../../../lib/moneda.js'

// Fila del editor de presentaciones: { key, unidad_medida_id, modo: 'calculado' | 'propio', precio (texto, solo en modo propio) }.
export const filaNueva = (unidadId) => ({ key: nuevoId(), unidad_medida_id: unidadId, modo: 'calculado', precio: '' })

// Precio propio leído (centavos) o error. Vacío = error (en modo propio el precio es obligatorio).
export function leerPrecioPropio(texto) {
  if (!String(texto ?? '').trim()) return { error: 'Escribí el precio o elegí “Calculado”.' }
  const r = leerMonto(texto)
  return r.error ? { error: 'El precio no es un número válido.' } : r
}
