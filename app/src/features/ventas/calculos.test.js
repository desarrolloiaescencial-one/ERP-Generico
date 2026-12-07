import { describe, expect, it } from 'vitest'
import { agregarLinea, lineasSinStock, precioLinea, precioUnidad, tipoCambioDe, totalDeLineas } from './calculos.js'

const tc = { bs: 6.96, ars: 1400 }

describe('precio y tipo de cambio', () => {
  it('USD no convierte y su tipo de cambio es 1', () => {
    expect(precioUnidad({ precioUsdCent: 1000, moneda: 'usd', tc })).toBe(1000)
    expect(tipoCambioDe('usd', tc)).toBe(1)
  })
  it('convierte a Bs y ARS con el tipo de cambio', () => {
    expect(precioUnidad({ precioUsdCent: 10000, moneda: 'bs', tc })).toBe(69600)
    expect(precioUnidad({ precioUsdCent: 10000, moneda: 'ars', tc })).toBe(14_000_000)
  })
  it('un precio manual gana sobre el de lista', () => {
    expect(precioUnidad({ precioUsdCent: 10000, moneda: 'bs', tc, manualCent: 5000 })).toBe(5000)
    expect(precioUnidad({ precioUsdCent: 10000, moneda: 'usd', tc, manualCent: 0 })).toBe(0)
  })
  it('sin tipo de cambio avisa qué falta', () => {
    expect(() => tipoCambioDe('bs', {})).toThrow(/BS/)
  })
})

describe('líneas', () => {
  it('junta el mismo producto en una sola línea', () => {
    let l = agregarLinea([], { productoId: 'p1', colorId: 'c1', cantidad: 1, precioCent: 100 })
    l = agregarLinea(l, { productoId: 'p2', colorId: null, cantidad: 1, precioCent: 100 })
    l = agregarLinea(l, { productoId: 'p1', colorId: 'c1', cantidad: 2, precioCent: 100 })
    expect(l).toHaveLength(2)
    expect(l.find((x) => x.productoId === 'p1').cantidad).toBe(3)
  })
  it('totaliza en enteros', () => {
    expect(totalDeLineas([{ cantidad: 2, precioCent: 1999 }, { cantidad: 1, precioCent: 1 }])).toBe(3999)
  })
  it('detecta líneas que superan el stock del producto', () => {
    const l = [{ productoId: 'p1', cantidad: 24 }, { productoId: 'p2', cantidad: 12 }]
    expect(lineasSinStock(l, { p1: 24, p2: 11 }).map((x) => x.productoId)).toEqual(['p2'])
    expect(lineasSinStock(l, { p1: 24, p2: 12 })).toEqual([])
    expect(lineasSinStock(l, { p1: 24 }).map((x) => x.productoId)).toEqual(['p2'])
  })
})

describe('presentaciones (docena, caja…)', () => {
  const docena = { id: 'u-docena', nombre: 'docena', equivalencia: 12 }
  const caja = { id: 'u-caja', nombre: 'caja', equivalencia: 24 }
  const producto = {
    precio_usd_cent: 1000,
    presentaciones: [
      { unidad_medida_id: docena.id, precio_usd_cent: null, unidad: docena },
      { unidad_medida_id: caja.id, precio_usd_cent: 20000, unidad: caja },
    ],
  }
  it('precio por unidad, calculado (equivalencia × unidad) o propio; convertido a la moneda de la venta', () => {
    expect(precioLinea({ producto, unidadId: undefined, moneda: 'usd', tc })).toBe(1000)
    expect(precioLinea({ producto, unidadId: docena.id, moneda: 'usd', tc })).toBe(12000)
    expect(precioLinea({ producto, unidadId: caja.id, moneda: 'bs', tc })).toBe(139200)
    expect(precioLinea({ producto, unidadId: caja.id, moneda: 'usd', tc, manualCent: 1 })).toBe(1)
    // Una presentación que el producto ya no tiene vuelve al precio por unidad.
    expect(precioLinea({ producto, unidadId: 'u-otra', moneda: 'usd', tc })).toBe(1000)
  })
  it('junta solo el mismo producto en la misma presentación', () => {
    let l = agregarLinea([], { productoId: 'p1', unidadId: docena.id, cantidad: 1 })
    l = agregarLinea(l, { productoId: 'p1', cantidad: 3 })
    l = agregarLinea(l, { productoId: 'p1', unidadId: docena.id, cantidad: 2 })
    expect(l.map((x) => [x.unidadId ?? 'unidad', x.cantidad])).toEqual([[docena.id, 3], ['unidad', 3]])
  })
  it('el stock se compara en unidades sumando todas las líneas del producto', () => {
    const l = [{ productoId: 'p1', unidadId: docena.id, cantidad: 2 }, { productoId: 'p1', cantidad: 1 }]
    const eq = (x) => (x.unidadId === docena.id ? 12 : 1)
    expect(lineasSinStock(l, { p1: 25 }, eq)).toEqual([])
    expect(lineasSinStock(l, { p1: 24 }, eq)).toHaveLength(2)
  })
})
