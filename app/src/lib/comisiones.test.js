import { describe, expect, it } from 'vitest'
import { comisionDeUnidades, comisionesPorVendedor, COMISION_UNIDAD_USD_CENT_POR_DEFECTO, montoComision, unidadesDe } from './comisiones.js'
import { esCantidadValida, leerUnidades, normalizarCantidad, subtotal, textoUnidades } from './unidades.js'
import { estadoStock } from './stock.js'

const item = (unidades) => ({ unidad: 'unidad', cantidad: unidades, unidades })

describe('comisión por unidad', () => {
  it('monto fijo por unidad: 3 + 5 + 2 unidades a USD 0,10 = USD 1,00', () => {
    const items = [item(3), item(5), item(2)]
    expect(unidadesDe(items)).toBe(10)
    expect(comisionDeUnidades(unidadesDe(items))).toBe(100)
    expect(comisionDeUnidades(10, 25)).toBe(250)
  })

  it('es en dólares sin importar la moneda, por vendedor, y las anuladas no suman', () => {
    const r = comisionesPorVendedor(
      [
        { vendedor_id: 'a', moneda: 'bs', estado: 'activa', items: [item(4)] },
        { vendedor_id: 'a', moneda: 'usd', estado: 'activa', items: [item(1)] },
        { vendedor_id: 'a', moneda: 'usd', estado: 'anulada', items: [item(10)] },
        { vendedor_id: 'b', moneda: 'ars', estado: 'activa', items: [item(2)] },
      ],
      20,
    )
    expect(r.find((f) => f.vendedor_id === 'a')).toMatchObject({ unidades: 5, comision_usd_cent: 100 })
    expect(r.find((f) => f.vendedor_id === 'b')).toMatchObject({ unidades: 2, comision_usd_cent: 40 })
  })

  it('el monto sale de Ajustes; si falta o es inválido, el de fábrica', () => {
    expect(montoComision({ comision_unidad_usd_cent: 15 })).toBe(15)
    expect(montoComision({ comision_unidad_usd_cent: 0 })).toBe(0)
    expect(montoComision({})).toBe(COMISION_UNIDAD_USD_CENT_POR_DEFECTO)
    expect(montoComision({ comision_unidad_usd_cent: -1 })).toBe(COMISION_UNIDAD_USD_CENT_POR_DEFECTO)
    expect(montoComision(undefined)).toBe(COMISION_UNIDAD_USD_CENT_POR_DEFECTO)
  })
})

describe('todo en unidades', () => {
  it('solo cantidades enteras, mínimo 1', () => {
    expect(esCantidadValida(3)).toBe(true)
    expect(esCantidadValida(1.5)).toBe(false)
    expect(esCantidadValida(0)).toBe(false)
    expect(normalizarCantidad(1.4)).toBe(1)
    expect(normalizarCantidad(0)).toBe(1)
    expect(normalizarCantidad(5000)).toBe(999)
    expect(subtotal(3, 1999)).toBe(5997)
  })
  it('lee lo que escribe la persona', () => {
    expect(leerUnidades('12')).toEqual({ unidades: 12 })
    expect(leerUnidades('1,5').error).toMatch(/enteras/)
    expect(leerUnidades('0').error).toBeTruthy()
    expect(leerUnidades('0', { permitirCero: true })).toEqual({ unidades: 0 })
    expect(leerUnidades('-1').error).toBeTruthy()
    expect(leerUnidades('').error).toBeTruthy()
  })
  it('el stock se muestra en unidades', () => {
    expect(textoUnidades(18)).toBe('18 u.')
    expect(textoUnidades(1, { corto: false })).toBe('1 unidad')
    expect(textoUnidades(12, { corto: false })).toBe('12 unidades')
    expect(estadoStock(120, 24).texto).toBe('120 u.')
    expect(estadoStock(18, 24).texto).toBe('Quedan 18 u.')
  })
})
