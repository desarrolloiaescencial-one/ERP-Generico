import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import { cargarFixture } from '../../test/fixture.js'
import { productos, stock } from '../../data/repos/index.js'
import { crearPlantillaStock, ejecutarStock, leerExcelStock, planificarStock } from './importarStock.js'

let lista
beforeAll(async () => {
  await cargarFixture()
  lista = await productos.listar()
})

describe('carga de stock por Excel (stock del producto, en unidades)', () => {
  it('la planilla con el stock actual vuelve sin cambios', async () => {
    const actual = await stock.resumen()
    const blob = await crearPlantillaStock(lista.slice(0, 5), actual)
    const filas = await leerExcelStock(await blob.arrayBuffer())
    expect(filas).toHaveLength(5)
    const plan = planificarStock(filas, lista, actual)
    expect(plan.every((p) => p.accion === 'sin_cambio')).toBe(true)
  })

  it('un conteo distinto (en unidades) genera un ajuste por la diferencia, con historial', async () => {
    const p = lista[10]
    const antes = await stock.stockDe(p.id)
    const plan = planificarStock([{ fila: 2, codigo: p.codigo.toLowerCase(), unidades: String(antes + 7) }], lista, { [p.id]: antes })
    expect(plan[0]).toMatchObject({ accion: 'ajustar', delta: 7, actual: antes })
    expect((await ejecutarStock(plan, 'p-monica')).ajustados).toBe(1)
    expect(await stock.stockDe(p.id)).toBe(antes + 7)
    const movs = await stock.movimientos(p.id)
    expect(movs.some((m) => m.tipo === 'ajuste' && m.delta === 7 && m.usuario_id === 'p-monica')).toBe(true)
  })

  it('marca errores por fila sin frenar las demás', () => {
    const p = lista[0]
    const plan = planificarStock(
      [
        { fila: 2, codigo: 'XX-999', unidades: '5' },
        { fila: 3, codigo: p.codigo, unidades: '-3' },
        { fila: 4, codigo: p.codigo, unidades: '2,5' },
        { fila: 5, codigo: p.codigo, unidades: '30' },
        { fila: 6, codigo: p.codigo, unidades: '3' },
      ],
      lista,
      {},
    )
    expect(plan.map((x) => x.accion)).toEqual(['error', 'error', 'error', 'ajustar', 'error'])
    expect(plan[2].errores[0]).toMatch(/enteras/)
    expect(plan[3]).toMatchObject({ nuevo: 30, delta: 30 })
    expect(plan[4].errores[0]).toMatch(/repetido/)
  })

  it('un stock negativo que no se toca vuelve sin cambio', () => {
    const p = lista[0]
    const plan = planificarStock([{ fila: 2, codigo: p.codigo, unidades: '-4' }], lista, { [p.id]: -4 })
    expect(plan[0].accion).toBe('sin_cambio')
  })

  it('acepta la columna "stock" o "cantidad" como unidades; sin esa columna avisa', async () => {
    const { default: ExcelJS } = await import('exceljs')
    const libro = async (cabecera) => {
      const wb = new ExcelJS.Workbook()
      const ws = wb.addWorksheet('Stock')
      ws.addRow(['codigo', 'producto', cabecera])
      ws.addRow([lista[0].codigo, 'x', 64])
      return wb.xlsx.writeBuffer()
    }
    expect(await leerExcelStock(await libro('stock'))).toEqual([{ fila: 2, codigo: lista[0].codigo, unidades: '64' }])
    await expect(leerExcelStock(await libro('docenas'))).rejects.toThrow(/unidades/)
  })
})
