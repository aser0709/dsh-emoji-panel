export const inject = ['webServer']

export function apply(ctx) {
  // Only authenticated DSH clients can request this one in-memory resource.
  // Keep the system picker usable even when a linked checkout lacks dependencies.
  let pending
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/emoji-panel/apple-15.1.2-v1.ttf', auth: 'required',
    async resource() {
      try {
        pending ??= import('./font.js').then(({ buildFont }) => buildFont())
        return new Response(await pending, { headers: {
          'Content-Type': 'font/ttf', 'Cache-Control': 'private, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
        } })
      } catch (error) {
        pending = undefined
        console.warn('[emoji-panel] Font unavailable:', error.message)
        return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })
      }
    },
  }), 'emoji-panel: local font')
}
