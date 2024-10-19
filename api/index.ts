import { Hono } from 'hono'
import { handle } from 'hono/vercel'
import { version } from '../package.json'

export const config = {
  runtime: 'edge'
}

const app = new Hono().basePath('/api')

app.get('/', (c) => {
  return c.json({ code: 200, version, message: `Lumisafe v${version.split('.')[0]} API. Access to it with a specific path or parameters.`, data: {} })
})

export default handle(app)
