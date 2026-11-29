import { routes, type VercelConfig } from '@vercel/config/v1'

const branch = (process.env.VERCEL_GIT_COMMIT_REF || 'feature/frontend-api')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '')

const apiOrigin = process.env.VERCEL_ENV === 'production'
  ? 'https://mak-e3un.vercel.app'
  : `https://mak-e3un-git-${branch}-maz-ad7d.vercel.app`

const spaRoutes = [
  '/about',
  '/services',
  '/doctors',
  '/doctors/:id',
  '/contacts',
  '/login',
  '/privacy',
  '/patient',
  '/patient/appointments/new',
  '/patient/appointments',
  '/patient/results',
  '/doctor',
  '/doctor/patients',
  '/admin',
  '/admin/appointments',
  '/admin/doctors',
  '/admin/schedule',
  '/admin/services',
  '/admin/access',
]

export const config: VercelConfig = {
  rewrites: [
    routes.rewrite('/api/:path*', `${apiOrigin}/api/:path*`),
    ...spaRoutes.map((path) => routes.rewrite(path, '/index.html')),
  ],
}
