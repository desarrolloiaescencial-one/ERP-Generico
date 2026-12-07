// Reglas de usuario y contraseña. Las contraseñas las guarda y verifica Supabase Auth (nunca la app).
export const CLAVE_MINIMA = 6

export function validarClave(clave) {
  if (!clave || clave.length < CLAVE_MINIMA) return `La contraseña debe tener al menos ${CLAVE_MINIMA} caracteres.`
  if (/^\s|\s$/.test(clave)) return 'La contraseña no puede empezar ni terminar con espacios.'
  return null
}

// Contraseña al azar, fácil de dictar y de escribir en el celular: palabra + guion + 4 números ("luna-4821").
// Sin tildes, ñ ni mayúsculas. ~120 palabras × 10.000 números: imposible de adivinar probando en el login (Supabase limita intentos).
const PALABRAS = (
  'alba ambar arena aurora avena azul brisa cacao cafe calma canela cedro cielo coco coral cristal dalia delta duna faro ' +
  'fresa gema girasol granito hiedra jade jazmin kiwi lago laurel lima limon lirio luna lluvia magnolia malva mango mar ' +
  'marfil menta miel mora musgo nacar nieve nogal nube oasis olivo onda oro palma pera perla pino plata pluma polen ' +
  'quinua rio roble roca rocio rosa ruby sabana salvia sauce selva sol tilo trigo trebol tulipan uva valle vela verde ' +
  'violeta yuca zafiro cerezo ciruela durazno higo mandarina naranja papaya sandia tomillo romero oregano albahaca ' +
  'colibri condor halcon puma llama vicuna tucan delfin ballena tortuga gacela zorro lince ardilla castor ceibo jacaranda'
).split(' ')
const azar = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n
export const generarClave = () => `${PALABRAS[azar(PALABRAS.length)]}-${String(azar(10000)).padStart(4, '0')}`

// La contraseña inicial de cada persona es su CI: solo el número, sin puntos ni complemento ("1.234.567-1A" → "1234567").
// Se toma el primer grupo de dígitos (los puntos del medio se ignoran): quitar todo lo que no sea número pegaría el complemento al número.
// Es un texto, no un número: un CI que empieza con 0 conserva el 0.
export const CI_MAXIMO = 12
export const normalizarCi = (s = '') => (/\d[\d.]*/.exec(String(s))?.[0] ?? '').replace(/\D/g, '')

export function validarCi(ci) {
  const n = normalizarCi(ci)
  if (n.length < CLAVE_MINIMA || n.length > CI_MAXIMO) return `El CI tiene entre ${CLAVE_MINIMA} y ${CI_MAXIMO} números. Escribilo sin puntos ni letras.`
  return null
}

// Qué contraseña sale del formulario de alta o de restablecer. modo 'ci': la contraseña es el CI y el CI se guarda;
// modo 'otra': contraseña libre (la superadmin o quien no use su CI) y no se toca el CI guardado.
export function resolverClave({ modo, ci = '', clave = '', repetir = '' }) {
  if (modo === 'ci') {
    const errCi = validarCi(ci)
    if (errCi) return { error: errCi }
    const n = normalizarCi(ci)
    return { clave: n, ci: n }
  }
  if (clave !== repetir) return { error: 'Las contraseñas no coinciden.' }
  const errClave = validarClave(clave)
  if (errClave) return { error: errClave }
  return { clave, ci: null }
}

// Restablecer: si ya hay un CI guardado y se lo usa, solo cambia la contraseña (ci: null = no hay nada nuevo que guardar).
export function resolverRestablecer({ usarGuardado = false, ciGuardado = null, ...resto }) {
  if (resto.modo === 'ci' && usarGuardado && ciGuardado) return { clave: normalizarCi(ciGuardado), ci: null }
  return resolverClave(resto)
}

// La contraseña se cambia primero y el CI se guarda después; si el segundo paso falla, ya entra con su CI y se puede reintentar.
export const avisoCiSinGuardar = (motivo) => `La contraseña ya es su CI, pero no se pudo guardar el CI (${motivo}). Abrí a la persona y cargalo de nuevo.`

// Cada colaborador ingresa con su nombre de usuario (solo el nombre, ej. "alex"). Sin mayúsculas, acentos ni espacios:
// "María" y "maria" son el mismo usuario.
export const normalizarUsuario = (s = '') =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase()

export function validarUsuario(usuario) {
  if (!usuario) return 'Ingresá el nombre de usuario.'
  if (!/^[a-z0-9._-]{3,30}$/.test(usuario)) return 'El usuario lleva entre 3 y 30 letras o números (sin espacios ni acentos). Ej.: alex'
  return null
}

// Correo interno de Supabase Auth para un usuario (el mismo que arma el servidor en erp_email_de_usuario).
export const emailDeUsuario = (usuario) => `${normalizarUsuario(usuario)}@usuarios.erp.internal`
