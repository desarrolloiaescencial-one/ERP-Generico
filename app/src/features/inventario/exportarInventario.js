// Excel de inventario: stock por producto (con estado coloreado), en unidades. El color es informativo.
import { textoStock, textoUnidades, unidadesDelProducto } from '../../lib/unidades.js'
import { contiene } from '../../lib/excel.js'
import { estadoStock } from '../../lib/stock.js'
import { MARCA } from '../../lib/marca.js'

const ESTADO = { agotado: 'Agotado', bajo: 'Stock bajo', ok: 'Normal' }
const TONO = { Agotado: 'error', 'Stock bajo': 'alerta', Normal: 'exito' }

// stock: { producto_id: unidades } · filtros: { categoria_id, estado: ''|'agotado'|'bajo'|'ok', texto }
export function libroInventario({ productos, stock, categorias, umbral, filtros = {}, filtrosTexto = [] }) {
  const nombreCat = new Map(categorias.map((c) => [c.id, c.nombre]))
  const filas = productos
    .filter((p) => (!filtros.categoria_id || p.categoria_id === filtros.categoria_id) && contiene(filtros.texto, p.codigo, p.nombre))
    .map((p) => {
      const unidades = stock[p.id] ?? 0
      const clave = estadoStock(unidades, umbral).clave
      const desglose = unidadesDelProducto(p).length > 1 && unidades > 0 ? textoStock(unidades, unidadesDelProducto(p)) : ''
      return { codigo: p.codigo, producto: p.nombre, categoria: nombreCat.get(p.categoria_id) ?? '', color: p.colores[0]?.nombre ?? '', unidades, desglose, estado: ESTADO[clave], clave }
    })
    .filter((f) => !filtros.estado || f.clave === filtros.estado)

  return {
    titulo: `${MARCA.nombre} · Inventario`,
    filtros: [...filtrosTexto, ['Stock bajo', `${textoUnidades(umbral, { corto: false })} o menos`]],
    hojas: [
      {
        nombre: 'Stock',
        columnas: [
          { titulo: 'Código', clave: 'codigo', ancho: 10 },
          { titulo: 'Producto', clave: 'producto', ancho: 32 },
          { titulo: 'Categoría', clave: 'categoria', ancho: 18 },
          { titulo: 'Color', clave: 'color', ancho: 16 },
          { titulo: 'Unidades', clave: 'unidades', tipo: 'entero', ancho: 10 },
          { titulo: 'En presentaciones', clave: 'desglose', ancho: 26 },
          { titulo: 'Estado', clave: 'estado', ancho: 12, tono: (f) => TONO[f.estado] },
        ],
        filas,
      },
    ],
  }
}
