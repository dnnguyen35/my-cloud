import { eq, sql } from 'drizzle-orm'
import { appUsers as users, syncState } from '../db/schema.js'
import { verifyLogin, requireThat } from '../services/policy.js'

export function userStore(db) {
  const byId = async (id) =>
    (
      await db
        .select()
        .from(users)
        .where(eq(users.id, BigInt(id)))
    )[0]
  const update = async (id, values) =>
    db
      .update(users)
      .set(values)
      .where(eq(users.id, BigInt(id)))
  const revoke = (id, values = {}) => update(id, { ...values, authVersion: sql`${users.authVersion}+1` })
  const list = () =>
    db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        status: users.status,
        driveAccessState: users.driveAccessState,
      })
      .from(users)
      .orderBy(users.id)
  async function initialize(email) {
    await db
      .insert(syncState)
      .values({ id: 1 })
      .onDuplicateKeyUpdate({ set: { id: 1 } })
    return db.transaction(async (tx) => {
      const [admin] = await tx.select().from(users).where(eq(users.role, 'admin')).for('update')
      if (admin) {
        requireThat(admin.email === email)
        return admin
      }
      await tx.insert(users).values({ email, role: 'admin' })
      return (await tx.select().from(users).where(eq(users.role, 'admin')))[0]
    })
  }
  async function add(email) {
    const [result] = await db.insert(users).values({ email, status: 'blocked', role: 'member' })
    return byId(result.insertId)
  }
  function bind(claims) {
    return db.transaction(async (tx) => {
      const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.email, claims.email.trim().toLowerCase()))
        .for('update')
      verifyLogin(user, claims)
      if (!user.googleSub)
        await tx.update(users).set({ googleSub: claims.sub }).where(eq(users.id, user.id))
      return user
    })
  }
  return { initialize, byId, update, revoke, list, add, bind }
}
