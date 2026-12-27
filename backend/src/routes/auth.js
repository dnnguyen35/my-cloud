import { randomBytes, createHash } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { z } from 'zod'
import { rateLimit } from 'express-rate-limit'
import { requireThat, verifySession } from '../services/policy.js'
const random = () => randomBytes(32).toString('base64url')
const days = 86400
export function authRoutes(api, { config, users, access, drive }) {
  const secret = Buffer.from(config.SESSION_SECRET)
  const cookie = {
    httpOnly: true,
    secure: config.FRONTEND_ORIGIN.startsWith('https:'),
    sameSite: 'lax',
    path: '/',
  }
  const issue = (data, type, ttl) =>
    new SignJWT(data)
      .setProtectedHeader({ alg: 'HS256' })
      .setAudience(type)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + ttl)
      .sign(secret)
  async function read(value, audience) {
    try {
      return (await jwtVerify(value, secret, { algorithms: ['HS256'], audience })).payload
    } catch {
      requireThat(false, 401, 'Vui lòng đăng nhập lại.')
    }
  }
  async function session(res, user, csrf = random()) {
    const token = await issue(
      { sub: String(user.id), auth_version: String(user.authVersion), root: drive.root, csrf },
      'session',
      30 * days,
    )
    res.cookie('session', token, { ...cookie, maxAge: 30 * days * 1000 })
  }
  const pending = new Map()
  api.use('/auth', rateLimit({ windowMs: 60000, limit: 20 }))
  api.get('/auth/google', async (req, res) => {
    const state = random(),
      nonce = random(),
      verifier = random()
    for (const [key, time] of pending) if (time < Date.now()) pending.delete(key)
    requireThat(pending.size < 1000, 503)
    pending.set(state, Date.now() + 300000)
    res.cookie('login', await issue({ state, nonce, verifier }, 'login', 300), {
      ...cookie,
      maxAge: 300000,
    })
    res.redirect(
      drive.login.generateAuthUrl({
        scope: ['openid', 'email'],
        prompt: 'select_account',
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }),
    )
  })
  api.get('/auth/google/callback', async (req, res) => {
    try {
      const { state, verifier, nonce } = await read(req.cookies.login, 'login')
      requireThat(
        state === req.query.state && pending.delete(state) && typeof req.query.code === 'string',
      )
      res.clearCookie('login', cookie)
      const { tokens } = await drive.login.getToken({ code: req.query.code, codeVerifier: verifier })
      const ticket = await drive.login.verifyIdToken({
        idToken: tokens.id_token,
        audience: config.GOOGLE_CLIENT_ID,
      })
      const claims = ticket.getPayload()
      requireThat(claims.nonce === nonce && claims.email)
      const user = await users.bind(claims)
      await session(res, user)
      res.redirect('/')
    } catch {
      res.redirect('/?login=denied')
    }
  })
  api.use(async (req, res, next) => {
    const claims = await read(req.cookies.session, 'session')
    const user = await users.byId(claims.sub)
    requireThat(claims.root === drive.root, 401, 'Kho lưu trữ đã thay đổi. Vui lòng đăng nhập lại.')
    verifySession(user, claims)
    if (!['GET', 'HEAD'].includes(req.method)) {
      requireThat(
        req.get('origin') === config.FRONTEND_ORIGIN &&
          claims.csrf &&
          req.get('x-csrf-token') === claims.csrf,
      )
    }
    if (claims.exp - Date.now() / 1000 < 15 * days) await session(res, user, claims.csrf)
    req.user = user
    req.csrf = claims.csrf
    next()
  })
  // Failed sessions share an IP budget without consuming a signed-in user's quota.
  const rejectedSessionLimit = rateLimit({ windowMs: 60000, limit: 300 })
  api.use((error, req, res, next) => {
    if (error.status !== 401) return next(error)
    return rejectedSessionLimit(req, res, (failure) => next(failure ?? error))
  })
  api.use(
    rateLimit({
      windowMs: 60000,
      limit: 240,
      keyGenerator: (req) => String(req.user.id),
    }),
  )
  api.get('/me', (req, res) =>
    res.json({
      id: req.user.id,
      email: req.user.email,
      role: req.user.role,
      csrf: req.csrf,
      root: drive.root,
      sharing: config.PUBLIC_LINKS_ENABLED,
    }),
  )
  api.post('/logout', async (req, res) => {
    await users.revoke(req.user.id)
    res.clearCookie('session', cookie).sendStatus(204)
  })
  api.use('/admin', (req, res, next) => {
    requireThat(req.user.role === 'admin')
    next()
  })
  api.get('/admin/users', async (req, res) => res.json(await users.list()))
  api.post('/admin/users', async (req, res) => {
    const { email } = z
      .strictObject({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) })
      .parse(req.body)
    const user = await users.add(email)
    res.status(201).json({ message: await access.change(user, 'active') })
  })
  async function change(req, res) {
    const id = z
      .string()
      .regex(/^[1-9]\d{0,19}$/)
      .parse(req.params.id)
    const status =
      req.method === 'DELETE'
        ? 'removed'
        : z.strictObject({ status: z.enum(['active', 'blocked']) }).parse(req.body).status
    res.json({ message: await access.change(await users.byId(id), status) })
  }
  api.patch('/admin/users/:id', change)
  api.delete('/admin/users/:id', change)
}
