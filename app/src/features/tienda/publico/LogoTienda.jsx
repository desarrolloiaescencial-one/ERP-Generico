import { cn } from '../../../lib/cn.js'

const PROPIO = { md: 'size-10 rounded-[0.75rem]', lg: 'size-20 rounded-[1.1rem] md:size-24' }
const FABRICA = { md: 'h-9 w-auto', lg: 'h-20 w-auto md:h-24' }

// El mismo logo del sistema (el que se carga en Ajustes y se ve en el panel), con el mismo marco. src: URL o nada;
// sin logo propio, el ícono de fábrica (app/public/brand).
export default function LogoTienda({ src, tamano = 'md', className }) {
  if (src) {
    return (
      <span aria-hidden className={cn('flex shrink-0 items-center justify-center overflow-hidden bg-white p-0.5 ring-1 ring-(--t-borde)', PROPIO[tamano], className)}>
        <img src={src} alt="" width="96" height="96" className="max-h-full max-w-full object-contain" />
      </span>
    )
  }
  return <img src="/brand/isotipo.svg" width="64" height="64" alt="" className={cn('shrink-0', FABRICA[tamano], className)} />
}
