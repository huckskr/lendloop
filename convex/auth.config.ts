// Convex validates Clerk-issued JWTs. CLERK_JWT_ISSUER_DOMAIN is set in the Convex dashboard
// (e.g. https://your-app.clerk.accounts.dev) and the Clerk JWT template is named "convex".
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
};
