import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Copy, Eye, EyeOff, KeyRound } from 'lucide-react'
import { cn } from '../../lib/cn.js'

const BOTON = 'flex size-10 shrink-0 items-center justify-center rounded-control text-texto-suave hover:bg-superficie-2 hover:text-texto'

// Contraseña de una persona, solo para el superadmin: oculta, con Ver y Copiar.
// estado: 'cargando' | 'listo' | 'error' (sin conexión: no se guarda en el dispositivo). info: { clave, vigente } o nada.
export default function ClaveVisible({ estado, info, nombre, className }) {
  const [ver, setVer] = useState(false)
  const [copiada, setCopiada] = useState(false)
  useEffect(() => {
    if (!copiada) return
    const t = setTimeout(() => setCopiada(false), 1500)
    return () => clearTimeout(t)
  }, [copiada])

  const fila = (contenido) => (
    <div className={cn('flex min-h-10 items-center gap-2 text-sm', className)}>
      <KeyRound size={15} strokeWidth={1.75} aria-hidden className="shrink-0 text-texto-tenue" />
      {contenido}
    </div>
  )

  if (estado === 'cargando') return fila(<span className="text-texto-suave">Contraseña…</span>)
  if (estado === 'error') return fila(<span className="text-texto-suave">Contraseña: se ve con conexión</span>)
  if (!info) return fila(<span className="text-texto-suave">Contraseña sin guardar: restablecela para poder verla</span>)
  if (!info.vigente) {
    return fila(
      <span className="flex items-start gap-1.5 text-alerta">
        <AlertTriangle size={15} strokeWidth={1.75} aria-hidden className="mt-0.5 shrink-0" />
        La contraseña ya no es la guardada (se cambió por fuera de la app). Restablecela.
      </span>,
    )
  }

  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(info.clave)
      setCopiada(true)
    } catch {
      setVer(true) // sin portapapeles: al menos que se vea para copiarla a mano
    }
  }
  return fila(
    <>
      <span className="text-texto-suave">Contraseña:</span>
      <span className={cn('min-w-0 flex-1 truncate font-medium', ver ? 'select-all font-mono' : 'tracking-widest')}>{ver ? info.clave : '•'.repeat(8)}</span>
      <button type="button" onClick={() => setVer(!ver)} aria-pressed={ver} aria-label={ver ? `Ocultar la contraseña de ${nombre}` : `Ver la contraseña de ${nombre}`} className={BOTON}>
        {ver ? <EyeOff size={17} strokeWidth={1.75} aria-hidden /> : <Eye size={17} strokeWidth={1.75} aria-hidden />}
      </button>
      <button type="button" onClick={copiar} aria-label={`Copiar la contraseña de ${nombre}`} className={BOTON}>
        {copiada ? <Check size={17} strokeWidth={2} aria-hidden className="text-exito" /> : <Copy size={17} strokeWidth={1.75} aria-hidden />}
      </button>
      <span role="status" className="sr-only">{copiada ? 'Contraseña copiada' : ''}</span>
    </>,
  )
}
