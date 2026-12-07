import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Check, MessageCircle, Minus, Plus, SearchX, WifiOff } from 'lucide-react'
import { EmptyState, Skeleton } from '../../../components/ui/index.js'
import { useProducto } from '../data/catalogo.js'
import { avisarAgregado, rectDe } from '../data/avisosCarrito.js'
import { guardarCarrito, useCarrito } from '../data/carritoStore.js'
import { supabaseUrl } from '../data/clientePublico.js'
import { enlaceWhatsApp, useAjustesTienda } from '../contexto.js'
import { formatear } from '../../../lib/moneda.js'
import { normalizarCantidad, textoConUnidad } from '../../../lib/unidades.js'
import { agregarLinea, opcionesTienda } from '../lib/carrito.js'
import { precioPublico } from '../lib/precioPublico.js'
import { fotosDe } from '../lib/fotos.js'
import { RUTA_CATALOGO } from '../rutas.js'
import PrecioBloque from './PrecioBloque.jsx'
import { useVolverArriba } from './useVolverArriba.js'

export default function ProductoPage() {
  useVolverArriba()
  const navigate = useNavigate()
  // Si se llegó desde el catálogo, "volver" es el botón atrás: recupera la búsqueda, la categoría y la posición.
  const vieneDelCatalogo = useLocation().key !== 'default'
  const { id } = useParams()
  const { producto, cargando, error } = useProducto(id)
  const { ajustes } = useAjustesTienda()
  const carrito = useCarrito()
  const [agregado, setAgregado] = useState(null)
  const [cantidad, setCantidad] = useState(1)
  // Presentación elegida (null = por unidad). Se guarda con el id del producto: al cambiar de producto vuelve a la unidad.
  const [eleccionUnidad, setEleccionUnidad] = useState({ id, unidadId: null })
  const reinicio = useRef(null)
  // La foto elegida es de un producto concreto: al cambiar de producto vuelve a la primera sin tocar estado en un efecto.
  const [eleccion, setEleccion] = useState({ id, i: 0 })
  const actual = eleccion.id === id ? eleccion.i : 0
  const setActual = (i) => setEleccion({ id, i })
  const fotos = fotosDe(producto, supabaseUrl)

  useEffect(() => {
    if (producto) document.title = `${producto.nombre} · ${producto.codigo}`
  }, [producto])

  const claseVolver = 't-suave inline-flex min-h-11 items-center gap-2 self-start text-sm hover:text-(--t-tinta)'
  const volver = vieneDelCatalogo ? (
    <button type="button" onClick={() => navigate(-1)} className={claseVolver}>
      <ArrowLeft size={16} aria-hidden /> Volver
    </button>
  ) : (
    <Link to={RUTA_CATALOGO} className={claseVolver}>
      <ArrowLeft size={16} aria-hidden /> Volver al catálogo
    </Link>
  )

  if (cargando) return <div className="flex flex-col gap-4">{volver}<Skeleton className="aspect-[3/4] max-w-md" /></div>
  if (error) return <div className="flex flex-col gap-4">{volver}<EmptyState icono={WifiOff} titulo="No pudimos cargar este modelo" texto="Revisá tu conexión e intentá de nuevo." /></div>
  if (!producto) return <div className="flex flex-col gap-4">{volver}<EmptyState icono={SearchX} titulo="Este modelo ya no está disponible" texto="Volvé al catálogo para ver los demás." /></div>

  const wa = enlaceWhatsApp(ajustes?.whatsapp_tienda, `Hola, quiero consultar por el modelo ${producto.codigo} - ${producto.nombre}`)
  const opciones = opcionesTienda(producto)
  const opcion = (eleccionUnidad.id === id && opciones.find((o) => o.id === eleccionUnidad.unidadId)) || opciones[0]
  const elegir = (unidadId) => {
    setEleccionUnidad({ id, unidadId })
    setCantidad(1)
  }

  return (
    <article className="flex flex-col gap-6">
      {volver}
      <div className="grid gap-8 md:grid-cols-2">
        <div className="flex flex-col gap-3">
          <div className="aspect-[3/4] overflow-hidden rounded-2xl bg-superficie">
            {fotos[actual] ? (
              <img src={fotos[actual]} alt={`${producto.nombre}, foto ${actual + 1}`} width="900" height="1200" className="size-full object-cover" />
            ) : (
              <span className="flex size-full items-center justify-center text-sm text-texto-suave">Sin foto</span>
            )}
          </div>
          {fotos.length > 1 && (
            <ul className="flex gap-2 overflow-x-auto" aria-label="Fotos del modelo">
              {fotos.map((f, i) => (
                <li key={f}>
                  <button type="button" onClick={() => setActual(i)} aria-label={`Ver foto ${i + 1}`} aria-current={i === actual} className={`block size-16 overflow-hidden rounded-xl bg-superficie ${i === actual ? 'ring-2 ring-tinta' : ''}`}>
                    <img src={f} alt="" loading="lazy" width="64" height="64" className="size-full object-cover" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1">
            <p className="text-xs uppercase tracking-wide text-texto-suave">{producto.codigo}{producto.categoria ? ` · ${producto.categoria}` : ''}</p>
            <h1 className="text-3xl tracking-tight md:text-4xl">{producto.nombre}</h1>
          </div>
          {producto.descripcion && <p className="whitespace-pre-line text-texto-suave">{producto.descripcion}</p>}
          {opciones.length > 1 && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-semibold">¿Cómo lo querés?</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {opciones.map((o) => {
                  // Precio de cada presentación en USD (o "a consultar" si los precios están ocultos).
                  const usd = precioPublico({ precioUsdCent: o.precio_usd_cent, ajustes }).monedas[0]
                  return (
                    <label key={o.id ?? 'unidad'} className="flex cursor-pointer flex-col rounded-xl border border-(--t-borde) bg-white px-3 py-2.5 transition-colors hover:border-(--t-primario)/50 has-checked:border-(--t-primario) has-checked:bg-(--t-tinte)/35 has-focus-visible:outline-2 has-focus-visible:outline-(--t-primario)">
                      <input type="radio" name="presentacion" checked={o.id === opcion.id} onChange={() => elegir(o.id)} className="sr-only" />
                      <span className="text-sm font-semibold first-letter:uppercase">{o.nombre}</span>
                      <span className="t-suave text-xs">{o.equivalencia > 1 ? `${o.equivalencia} unidades` : 'suelta'}</span>
                      <span className="mt-1 text-sm font-medium tabular-nums">{usd ? formatear(usd.unidad, usd.moneda) : 'A consultar'}</span>
                    </label>
                  )
                })}
              </div>
            </fieldset>
          )}
          <PrecioBloque producto={producto} ajustes={ajustes} opcion={opcion} />
          <p className="text-sm text-texto-suave">
            {opciones.length === 1 ? 'Se vende por unidad.' : opcion.equivalencia > 1 ? `1 ${opcion.nombre} = ${opcion.equivalencia} unidades.` : 'Por unidad suelta.'}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center rounded-full border border-(--t-borde) bg-white">
              <button type="button" aria-label={`Restar 1 ${opcion.nombre}`} disabled={cantidad <= 1} onClick={() => setCantidad((n) => normalizarCantidad(n - 1))} className="inline-flex size-12 items-center justify-center rounded-full hover:bg-(--t-borde)/50 disabled:opacity-40">
                <Minus size={16} aria-hidden />
              </button>
              <span className="min-w-14 text-center text-sm font-semibold tabular-nums" aria-live="polite" aria-label={textoConUnidad(cantidad, opcion)}>{cantidad}</span>
              <button type="button" aria-label={`Sumar 1 ${opcion.nombre}`} onClick={() => setCantidad((n) => normalizarCantidad(n + 1))} className="inline-flex size-12 items-center justify-center rounded-full hover:bg-(--t-borde)/50">
                <Plus size={16} aria-hidden />
              </button>
            </div>
            <button
              type="button"
              onClick={(e) => {
                guardarCarrito(agregarLinea(carrito, producto, cantidad, opcion))
                // El marco de la tienda hace volar la foto hasta el ícono del pedido y muestra el aviso.
                avisarAgregado({ nombre: producto.nombre, cantidad, unidad: opcion.nombre, foto: fotos[0], desde: rectDe(e.currentTarget) })
                setAgregado(true)
                clearTimeout(reinicio.current)
                reinicio.current = setTimeout(() => setAgregado(null), 1600)
              }}
              className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-pildora px-5 text-sm font-medium transition-colors ${agregado ? 'bg-whatsapp text-sobre-tinta' : 'bg-tinta text-sobre-tinta'}`}
            >
              {agregado ? <><Check size={16} aria-hidden /> Agregado</> : `Agregar ${textoConUnidad(cantidad, opcion)}`}
            </button>
          </div>
          {wa && (
            <a href={wa} rel="noopener noreferrer" target="_blank" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-pildora bg-whatsapp px-6 font-medium text-sobre-tinta shadow-boton hover:brightness-95">
              <MessageCircle size={18} strokeWidth={1.75} aria-hidden /> Consultar por WhatsApp
            </a>
          )}
        </div>
      </div>
    </article>
  )
}
