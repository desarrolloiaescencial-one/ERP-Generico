import { useEffect, useReducer, useState } from 'react'
import { nuevoId } from '../../lib/id.js'
import { agregarLinea, normalizarCantidad, unidadDeLinea } from './calculos.js'

// descuento: null o { modo: 'porcentaje' | 'monto', valor } (% o centavos en la moneda de la venta).
const VACIO = { moneda: 'usd', lineas: [], cliente_nombre: '', cliente_telefono: '', cliente_email: '', cliente_direccion: '', metodo_pago: 'efectivo', metodo_entrega: null, retira_nombre: '', descuento: null }

// Líneas: { key, productoId, colorId (informativo), unidadId (presentación: unidad, docena…), cantidad (de esa presentación), manualCent }.
// Una línea por producto y presentación. Solo ids: nombres, fotos y precios se leen del catálogo.
function reductor(estado, accion) {
  switch (accion.tipo) {
    case 'moneda':
      // Al cambiar de moneda se vuelve a los precios de lista: un precio manual era de la otra moneda. Lo mismo un descuento de monto fijo.
      return {
        ...estado,
        moneda: accion.moneda,
        lineas: estado.lineas.map((l) => ({ ...l, manualCent: null })),
        descuento: accion.moneda !== estado.moneda && estado.descuento?.modo === 'monto' ? null : estado.descuento,
      }
    case 'agregar':
      return { ...estado, lineas: agregarLinea(estado.lineas, { key: nuevoId(), manualCent: null, ...accion.linea }) }
    case 'cantidad':
      return { ...estado, lineas: estado.lineas.map((l) => (l.key === accion.key ? { ...l, cantidad: normalizarCantidad(accion.cantidad) } : l)) }
    case 'unidad': {
      // Otra presentación: vuelve al precio de lista (un precio manual era de la otra). Si ya hay una línea del producto
      // en esa presentación, se juntan.
      const linea = estado.lineas.find((l) => l.key === accion.key)
      if (!linea || unidadDeLinea(linea) === accion.unidadId) return estado
      const otra = estado.lineas.find((l) => l.key !== linea.key && l.productoId === linea.productoId && unidadDeLinea(l) === accion.unidadId)
      if (!otra) return { ...estado, lineas: estado.lineas.map((l) => (l.key === linea.key ? { ...l, unidadId: accion.unidadId, manualCent: null } : l)) }
      return {
        ...estado,
        lineas: estado.lineas.filter((l) => l.key !== linea.key).map((l) => (l.key === otra.key ? { ...l, cantidad: normalizarCantidad(l.cantidad + linea.cantidad) } : l)),
      }
    }
    case 'precio_manual':
      return { ...estado, lineas: estado.lineas.map((l) => (l.key === accion.key ? { ...l, manualCent: accion.cent } : l)) }
    case 'quitar': {
      const lineas = estado.lineas.filter((l) => l.key !== accion.key)
      return { ...estado, lineas, descuento: lineas.length ? estado.descuento : null }
    }
    case 'campo':
      return { ...estado, [accion.campo]: accion.valor }
    case 'vaciar':
      return VACIO
    default:
      return estado
  }
}

const clave = (usuarioId) => `erp.borrador.${usuarioId}`

function leerBorrador(usuarioId) {
  try {
    const b = JSON.parse(localStorage.getItem(clave(usuarioId)) ?? 'null')
    return b && Array.isArray(b.lineas) ? { ...VACIO, ...b } : null
  } catch {
    return null
  }
}

// Carrito de la venta en curso. Se guarda como borrador en el dispositivo: si se cierra la app a mitad, se recupera.
export function useCarrito(usuarioId) {
  const [estado, despachar] = useReducer(reductor, usuarioId, (id) => leerBorrador(id) ?? VACIO)
  // ¿Había un borrador al abrir la pantalla? Se calcula una sola vez.
  const [recuperado] = useState(() => !!leerBorrador(usuarioId)?.lineas.length)

  useEffect(() => {
    try {
      const vacio = estado.lineas.length === 0 && !estado.cliente_nombre && !estado.cliente_telefono && !estado.cliente_email && !estado.cliente_direccion && !estado.retira_nombre
      if (vacio) localStorage.removeItem(clave(usuarioId))
      else localStorage.setItem(clave(usuarioId), JSON.stringify(estado))
    } catch {
      /* sin almacenamiento: no hay borrador */
    }
  }, [estado, usuarioId])

  return { estado, despachar, recuperado }
}

export const borrarBorrador = (usuarioId) => {
  try {
    localStorage.removeItem(clave(usuarioId))
  } catch {
    /* nada */
  }
}
