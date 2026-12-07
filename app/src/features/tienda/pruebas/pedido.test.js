import { describe, expect, it } from 'vitest'
import { agregarLinea, cambiarCantidad, carritoVacio, normalizarCarrito, opcionesTienda, quitarLinea } from '../lib/carrito.js'
import { monedasDisponibles, resumirPedido, sinConfirmar } from '../lib/pedido.js'
import { armarEnvio, detallePedido, LIMITE_ENLACE } from '../lib/mensaje.js'

const AJ = { tipo_cambio_bs: 12, tipo_cambio_ars: 1590, tipo_cambio_es_ejemplo: false }
const prod = (id, codigo, usd, extra = {}) => ({ id, codigo, nombre: `Modelo ${codigo}`, precio_usd_cent: usd, ...extra })

describe('carrito', () => {
  it('un almacenamiento roto, viejo o manipulado da un carrito vacío', () => {
    for (const malo of [null, 'x', 5, {}, { v: 99, lineas: [] }, { v: 2, lineas: 'x' }]) expect(normalizarCarrito(malo)).toEqual(carritoVacio())
  })

  it('un carrito viejo (v1, en docenas) se descarta entero', () => {
    expect(normalizarCarrito({ v: 1, lineas: [{ id: 'a', codigo: 'A1', nombre: 'A', precioUsdCent: 1000, cantidad: 1.5 }] })).toEqual(carritoVacio())
  })

  it('descarta líneas inválidas y duplicadas y normaliza cantidades a unidades enteras', () => {
    const c = normalizarCarrito({
      v: 2,
      lineas: [
        { id: 'a', codigo: 'A1', nombre: 'A', precioUsdCent: 1000, cantidad: 1.3 },
        { id: 'a', codigo: 'A1', nombre: 'A', precioUsdCent: 1000, cantidad: 5 },
        { id: '', cantidad: 1 },
        { id: 'b', cantidad: 0 },
        { id: 'c', cantidad: -2 },
        { id: 'd', cantidad: 'mucho' },
        { id: 'e', codigo: 'E1', nombre: 'E', precioUsdCent: '99', cantidad: 2 },
        null,
      ],
    })
    expect(c.lineas.map((l) => l.id)).toEqual(['a', 'e'])
    expect(c.lineas[0].cantidad).toBe(1)
    expect(c.lineas[1].precioUsdCent).toBeNull()
  })

  it('agregar suma cantidades del mismo modelo y respeta el máximo', () => {
    let c = agregarLinea(carritoVacio(), prod('a', 'A1', 1000), 1)
    c = agregarLinea(c, prod('a', 'A1', 1200), 2)
    expect(c.lineas).toHaveLength(1)
    expect(c.lineas[0]).toMatchObject({ cantidad: 3, precioUsdCent: 1200 })
    c = agregarLinea(c, prod('a', 'A1', 1200), 5000)
    expect(c.lineas[0].cantidad).toBeLessThanOrEqual(999)
  })

  it('cantidad cero o menos quita la línea; quitar no toca las demás', () => {
    let c = agregarLinea(agregarLinea(carritoVacio(), prod('a', 'A1', 1), 1), prod('b', 'B1', 1), 1)
    expect(cambiarCantidad(c, 'a', 0).lineas.map((l) => l.id)).toEqual(['b'])
    expect(cambiarCantidad(c, 'a', 2).lineas[0].cantidad).toBe(2)
    expect(quitarLinea(c, 'b').lineas.map((l) => l.id)).toEqual(['a'])
    c = cambiarCantidad(c, 'a', 0.2)
    expect(c.lineas.find((l) => l.id === 'a').cantidad).toBe(1)
  })
})

describe('resumen del pedido', () => {
  const carrito = () => agregarLinea(agregarLinea(carritoVacio(), prod('a', 'A1', 12000), 1), prod('b', 'B1', 5000), 2)

  it('calcula líneas y total con el precio vigente', () => {
    const vigentes = new Map([['a', prod('a', 'A1', 12000)], ['b', prod('b', 'B1', 5000)]])
    const r = resumirPedido({ carrito: carrito(), vigentes, ajustes: AJ, moneda: 'bs' })
    expect(r.lineas.map((l) => l.subtotalCent)).toEqual([144000, 120000])
    expect(r.lineas.map((l) => l.unidadCent)).toEqual([144000, 60000])
    expect(r.totalCent).toBe(264000)
    expect(r.hayCambios).toBe(false)
  })

  it('un producto que ya no está deja el total en null (nunca un total que omita productos)', () => {
    const vigentes = new Map([['a', prod('a', 'A1', 12000)]])
    const r = resumirPedido({ carrito: carrito(), vigentes, ajustes: AJ, moneda: 'usd' })
    expect(r.hayNoDisponibles).toBe(true)
    expect(r.totalCent).toBeNull()
    expect(r.lineas[1].estado).toBe('no_disponible')
  })

  it('precio oculto deja el total en "a confirmar", sin ceros', () => {
    const vigentes = new Map([['a', prod('a', 'A1', 12000)], ['b', prod('b', 'B1', null)]])
    const r = resumirPedido({ carrito: carrito(), vigentes, ajustes: AJ, moneda: 'usd' })
    expect(r.totalCent).toBeNull()
    expect(r.lineas[1]).toMatchObject({ estado: 'precio_oculto', subtotalCent: null })
  })

  it('avisa si el precio cambió desde que se agregó', () => {
    const vigentes = new Map([['a', prod('a', 'A1', 13000)], ['b', prod('b', 'B1', 5000)]])
    const r = resumirPedido({ carrito: carrito(), vigentes, ajustes: AJ, moneda: 'usd' })
    expect(r.hayCambios).toBe(true)
    expect(r.lineas[0]).toMatchObject({ cambio: true, unidadCent: 13000 })
    expect(r.totalCent).toBe(13000 + 10000)
  })

  it('moneda sin tasa válida: sin importe en esa moneda', () => {
    const vigentes = new Map([['a', prod('a', 'A1', 12000)], ['b', prod('b', 'B1', 5000)]])
    const r = resumirPedido({ carrito: carrito(), vigentes, ajustes: { ...AJ, tipo_cambio_bs: 0 }, moneda: 'bs' })
    expect(r.totalCent).toBeNull()
    expect(r.lineas[0].estado).toBe('sin_moneda')
  })

  it('sin conexión: cantidades conservadas, precios a confirmar', () => {
    const r = sinConfirmar({ carrito: carrito(), moneda: 'usd' })
    expect(r.totalCent).toBeNull()
    expect(r.lineas.every((l) => l.estado === 'sin_confirmar' && l.subtotalCent === null)).toBe(true)
  })

  it('monedas disponibles según la tasa', () => {
    expect(monedasDisponibles(AJ)).toEqual(['usd', 'ars', 'bs'])
    expect(monedasDisponibles({ ...AJ, tipo_cambio_ars: null })).toEqual(['usd', 'bs'])
    expect(monedasDisponibles({ ...AJ, tipo_cambio_es_ejemplo: true })).toEqual(['usd'])
    expect(monedasDisponibles(null)).toEqual(['usd'])
  })
})

describe('mensaje de WhatsApp', () => {
  const vigentes = new Map([['a', prod('a', 'A1', 12000, { nombre: 'Blusa satín ñandú' })], ['b', prod('b', 'B1', 5000)]])
  const carrito = agregarLinea(agregarLinea(carritoVacio(), vigentes.get('a'), 1), vigentes.get('b'), 2)
  const resumen = resumirPedido({ carrito, vigentes, ajustes: AJ, moneda: 'usd' })
  const base = { resumen, vendedor: { nombre: 'Alex', telefono: '+591 7000-0000' }, pago: 'transferencia', entrega: { tipo: 'retiro', local: 'Local Centro' }, negocio: 'Mi Negocio' }

  it('arma un detalle completo, con tildes y sin perder líneas', () => {
    const t = detallePedido(base)
    expect(t).toContain('Hola Alex')
    expect(t).toContain('• A1 · Blusa satín ñandú: 1 unidad — US$ 120,00')
    expect(t).toContain('• B1 · Modelo B1: 2 unidades — US$ 100,00')
    expect(t).toContain('Total estimado: US$ 220,00')
    expect(t).toContain('Pago: transferencia')
    expect(t).toContain('Entrega: retiro en el local (Local Centro)')
  })

  it('no incluye modelos que ya no están y no inventa un total', () => {
    const r = resumirPedido({ carrito, vigentes: new Map([['a', vigentes.get('a')]]), ajustes: AJ, moneda: 'usd' })
    const t = detallePedido({ ...base, resumen: r })
    expect(t).not.toContain('B1')
    expect(t).toContain('Total: a confirmar')
  })

  it('un pedido corto sale completo en el enlace', () => {
    const e = armarEnvio({ detalle: detallePedido(base), telefono: '+591 7000-0000', nombre: 'Alex' })
    expect(e.largo).toBe(false)
    expect(e.enlace.startsWith('https://wa.me/59170000000?text=')).toBe(true)
    expect(decodeURIComponent(e.enlace.split('text=')[1])).toBe(e.detalle)
  })

  it('un pedido largo NO se recorta: sale un mensaje breve y el detalle queda completo para copiar', () => {
    const muchos = Array.from({ length: 40 }, (_, i) => prod(`m${i}`, `M${String(i).padStart(3, '0')}`, 9000))
    const v = new Map(muchos.map((p) => [p.id, p]))
    const c = muchos.reduce((acc, p) => agregarLinea(acc, p, 1), carritoVacio())
    const r = resumirPedido({ carrito: c, vigentes: v, ajustes: AJ, moneda: 'usd' })
    const detalle = detallePedido({ ...base, resumen: r })
    const e = armarEnvio({ detalle, telefono: '59170000000', nombre: 'Alex' })
    expect(e.largo).toBe(true)
    expect(e.enlace.length).toBeLessThanOrEqual(LIMITE_ENLACE)
    expect(decodeURIComponent(e.enlace.split('text=')[1])).toContain('muchos modelos')
    expect(e.detalle).toBe(detalle)
    for (let i = 0; i < 40; i++) expect(e.detalle).toContain(`M${String(i).padStart(3, '0')}`)
  })

  it('sin teléfono válido no hay enlace', () => {
    expect(armarEnvio({ detalle: 'x', telefono: '12', nombre: '' }).enlace).toBeNull()
    expect(armarEnvio({ detalle: 'x', telefono: null, nombre: '' }).enlace).toBeNull()
  })

  it('recibir en lugar de retirar', () => {
    expect(detallePedido({ ...base, entrega: { tipo: 'recibir' }, pago: 'efectivo' })).toMatch(/Pago: efectivo en el local[\s\S]*Entrega: quiero recibirlo/)
  })
})

describe('presentaciones (docena, caja…)', () => {
  const DOC = 'u-docena'
  const conDocena = (precioDocena = 10000) => prod('a', 'A1', 1000, { presentaciones: [{ id: DOC, unidad: 'docena', equivalencia: 12, precio_usd_cent: precioDocena }] })

  it('un carrito v2 (todo por unidad) se conserva como líneas por unidad', () => {
    const c = normalizarCarrito({ v: 2, lineas: [{ id: 'a', codigo: 'A1', nombre: 'A', precioUsdCent: 1000, cantidad: 3 }] })
    expect(c.v).toBe(3)
    expect(c.lineas[0]).toMatchObject({ clave: 'a', id: 'a', unidadId: null, unidad: 'unidad', equivalencia: 1, cantidad: 3 })
  })

  it('las opciones son la unidad y las presentaciones válidas; lo inválido se ignora', () => {
    const p = prod('a', 'A1', 1000, { presentaciones: [{ id: DOC, unidad: 'docena', equivalencia: 12, precio_usd_cent: null }, { id: 'x', unidad: 'rota', equivalencia: 1 }, null] })
    expect(opcionesTienda(p).map((o) => [o.id, o.nombre, o.equivalencia, o.precio_usd_cent])).toEqual([[null, 'unidad', 1, 1000], [DOC, 'docena', 12, null]])
  })

  it('el mismo modelo por unidad y por docena son líneas distintas', () => {
    const p = conDocena()
    const [unidad, docena] = opcionesTienda(p)
    let c = agregarLinea(carritoVacio(), p, 2, docena)
    c = agregarLinea(c, p, 3, unidad)
    c = agregarLinea(c, p, 1, docena)
    expect(c.lineas.map((l) => [l.clave, l.cantidad, l.precioUsdCent])).toEqual([[`a|${DOC}`, 3, 10000], ['a', 3, 1000]])
    expect(cambiarCantidad(c, `a|${DOC}`, 0).lineas.map((l) => l.clave)).toEqual(['a'])
    // Pasa por el almacenamiento sin perder la presentación.
    expect(normalizarCarrito(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })

  it('resume con el precio vigente de la presentación y lo dice en el mensaje ("2 docenas")', () => {
    const p = conDocena(10000)
    const c = agregarLinea(carritoVacio(), p, 2, opcionesTienda(p)[1])
    const r = resumirPedido({ carrito: c, vigentes: new Map([['a', conDocena(9000)]]), ajustes: AJ, moneda: 'usd' })
    expect(r.lineas[0]).toMatchObject({ estado: 'ok', unidadCent: 9000, subtotalCent: 18000, cambio: true, unidad: 'docena', equivalencia: 12 })
    expect(r.totalCent).toBe(18000)
    expect(detallePedido({ resumen: r, pago: 'efectivo', entrega: { tipo: 'retiro' } })).toContain('A1 · Modelo A1: 2 docenas (24 u.) — US$ 180,00')
  })

  it('si la presentación dejó de venderse, la línea no se puede enviar', () => {
    const p = conDocena()
    const c = agregarLinea(carritoVacio(), p, 1, opcionesTienda(p)[1])
    const r = resumirPedido({ carrito: c, vigentes: new Map([['a', prod('a', 'A1', 1000)]]), ajustes: AJ, moneda: 'usd' })
    expect(r.lineas[0].estado).toBe('sin_presentacion')
    expect(r.hayNoDisponibles).toBe(true)
    expect(r.totalCent).toBeNull()
  })
})
