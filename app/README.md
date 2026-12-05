# app

PWA del sistema (React 19 + Vite + Tailwind v4 + Dexie + Supabase). Visión general y puesta en marcha: [`../README.md`](../README.md).

| Comando | Qué hace |
|---|---|
| `npm run dev` | Servidor de desarrollo (necesita `.env.local` con un proyecto de Supabase) |
| `npm run demo` | Demostración local sin Supabase: compila en `dist-demo` y levanta `scripts/servidor-demo.mjs` en `http://localhost:4300` |
| `npm test` | Pruebas (incluye los esquemas SQL sobre un Postgres en memoria) |
| `npm run build` | Compilación de producción en `dist` |
| `npm run lint` | Oxlint |

- Diseño: [`DESIGN.md`](DESIGN.md) · Base de datos: [`SUPABASE-REGLAS.md`](SUPABASE-REGLAS.md) y [`supabase/README.md`](supabase/README.md)
- `scripts/`: aplicar y verificar esquemas, alta masiva de usuarios, carga inicial de la tienda, demostración local y herramientas de línea base (`scripts/herramientas/`).
