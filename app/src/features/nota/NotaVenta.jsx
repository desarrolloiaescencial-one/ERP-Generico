import { QRCodeSVG } from 'qrcode.react'
import { urlDeImagen } from '../../lib/blobUrl.js'
import { etiquetaDescuento, hayDescuento, subtotalDe } from '../../lib/descuentos.js'
import { unidadesDe } from '../../lib/comisiones.js'
import { nombreUnidad, textoCantidad, unidadDeItem } from '../../lib/unidades.js'
import { METODOS_ENTREGA } from '../../lib/entrega.js'
import { fechaLarga } from '../../lib/fechas.js'
import { formatear } from '../../lib/moneda.js'
import './nota.css'
import { MARCA } from '../../lib/marca.js'

const PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia' }

// Nota de venta A5. Es solo presentación: recibe la venta ya guardada (con copia de nombres) y la configuración.
// Teléfonos del pie: vendedores y encargada de tienda, tomados de los perfiles (Ajustes).
export default function NotaVenta({ venta, cfg, equipo }) {
  const vendedores = equipo.filter((p) => p.rol === 'vendedor')
  const tienda = equipo.filter((p) => p.rol === 'enc_tienda')
  const contacto = (p) => <li key={p.id}>{p.nombre}{p.telefono && `: ${p.telefono}`}</li>
  const logo = urlDeImagen(cfg.logo)
  const nombre = cfg.negocio?.nombre ?? MARCA.nombre
  const url = cfg.url_catalogo
  const unidades = unidadesDe(venta.items)

  return (
    <div className={venta.estado === 'anulada' ? 'nota nota--anulada' : 'nota'}>
      <table className="nota-tabla">
        <thead>
          <tr>
            <td>
              <div className="nota-cab">
                {logo ? <img className="nota-logo" src={logo} alt={nombre} /> : <div className="nota-marca">{nombre}</div>}
                {url && (
                  <div className="nota-qr">
                    <QRCodeSVG value={url} size={256} level="M" marginSize={2} title="Código QR del catálogo" />
                    <span>Escaneá y mirá el catálogo</span>
                  </div>
                )}
              </div>
            </td>
          </tr>
        </thead>

        <tbody>
          <tr>
            <td className="nota-cuerpo">
              <div className="nota-titulo">
                <h1>NOTA DE VENTA</h1>
                <p>
                  <span className="nota-numero">{venta.numero}</span>
                  <br />
                  {fechaLarga(venta.creada_en)}
                </p>
              </div>

              <div className="nota-datos-fila">
              <dl className="nota-datos">
                <div><dt>Cliente: </dt><dd>{venta.cliente_nombre || '—'}</dd></div>
                {venta.cliente_telefono && <div><dt>Teléfono: </dt><dd>{venta.cliente_telefono}</dd></div>}
                {venta.cliente_email && <div><dt>Correo: </dt><dd>{venta.cliente_email}</dd></div>}
                {venta.cliente_direccion && <div><dt>Dirección: </dt><dd>{venta.cliente_direccion}</dd></div>}
                <div><dt>Vendedor/a: </dt><dd>{venta.vendedor_nombre || '—'}</dd></div>
                <div><dt>Pago: </dt><dd>{PAGO[venta.metodo_pago]}</dd></div>
                {venta.metodo_entrega && <div><dt>Entrega: </dt><dd>{METODOS_ENTREGA[venta.metodo_entrega]}</dd></div>}
                {venta.retira_nombre && <div><dt>Retira: </dt><dd>{venta.retira_nombre}</dd></div>}
                {venta.estado === 'anulada' && <div><dt>Estado: </dt><dd>ANULADA</dd></div>}
              </dl>
              {/* Espacio reservado para el QR del catálogo (dirección en Ajustes). */}
              <div className="nota-qr-reservado" aria-hidden />
              </div>

              <table className="nota-items">
                <thead>
                  <tr>
                    <th>Cód.</th>
                    <th>Descripción</th>
                    <th className="num">Cant.</th>
                    <th className="num">Precio</th>
                    <th className="num">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {venta.items.map((i) => {
                    // Por unidad: solo el número. Otra presentación: "2 docenas (24 u.)" y el precio es por docena.
                    const u = unidadDeItem(i)
                    return (
                      <tr key={i.id}>
                        <td className="cod">{i.codigo}</td>
                        <td>
                          {i.nombre}
                          <span className="color">{i.color_nombre}</span>
                        </td>
                        <td className="num">
                          {textoCantidad(i.cantidad)}
                          {u.equivalencia > 1 && <> {nombreUnidad(u, i.cantidad)}<span className="color">{textoCantidad(i.cantidad * u.equivalencia)} u.</span></>}
                        </td>
                        <td className="num">
                          {formatear(i.precio_cent, venta.moneda)}
                          {u.equivalencia > 1 && <span className="color">c/{u.nombre}</span>}
                        </td>
                        <td className="num">{formatear(i.subtotal_cent, venta.moneda)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>

              {hayDescuento(venta) && (
                <dl className="nota-descuento">
                  <div><dt>Subtotal</dt><dd>{formatear(subtotalDe(venta), venta.moneda)}</dd></div>
                  <div><dt>{etiquetaDescuento({ modo: venta.descuento_modo, porcentaje: venta.descuento_porcentaje })}</dt><dd>− {formatear(venta.descuento_cent, venta.moneda)}</dd></div>
                </dl>
              )}
              <div className="nota-total">
                <div>
                  <span>TOTAL</span>
                  <small>{textoCantidad(unidades)} {unidades === 1 ? 'unidad' : 'unidades'}</small>
                </div>
                <strong>{formatear(venta.total_cent, venta.moneda)}</strong>
              </div>
            </td>
          </tr>
        </tbody>

        <tfoot>
          <tr>
            <td>
              <div className="nota-pie">
                {vendedores.length > 0 && (
                  <div>
                    <h2>Vendedores</h2>
                    <ul>{vendedores.map(contacto)}</ul>
                  </div>
                )}
                {tienda.length > 0 && (
                  <div>
                    <h2>Encargada de tienda</h2>
                    <ul>{tienda.map(contacto)}</ul>
                  </div>
                )}
                <p className="nota-gracias">¡Gracias por tu compra!</p>
              </div>
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
