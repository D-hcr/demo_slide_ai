// /lib/auth.ts
import NextAuth from "next-auth"
import Google from "next-auth/providers/google"
import { DrizzleAdapter } from "@auth/drizzle-adapter"
import { db, schema } from "@/db"
import { resolveAuthEnvironment } from "@/server/config/auth"

const authEnvironment = resolveAuthEnvironment()

export const { auth, handlers, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: schema.users,
    accountsTable: schema.accounts,
    sessionsTable: schema.sessions,
    verificationTokensTable: schema.verificationTokens,
  }),

  providers: [
    Google({
      clientId: authEnvironment.googleClientId,
      clientSecret: authEnvironment.googleClientSecret,
    }),
  ],

  secret: authEnvironment.secret,
  trustHost: authEnvironment.trustHost,

  session: { strategy: "database" },

  callbacks: {
    async session({ session, user }) {
      if (session.user) session.user.id = user.id
      return session
    },
  },

  pages: { signIn: "/login" },
})
