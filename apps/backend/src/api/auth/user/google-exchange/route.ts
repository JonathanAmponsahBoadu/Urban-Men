import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import jwt from "jsonwebtoken";
import { roleOf } from "../../../../lib/rbac";

type GoogleJwtClaims = {
  auth_identity_id?: string;
  user_metadata?: { email?: string };
};

/**
 * POST /auth/user/google-exchange
 * Exchanges a Medusa-signed Google OAuth token (customer or user) for a staff `user` JWT
 * when the Google-verified email belongs to a registered Medusa admin/staff user.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const authHeader = req.headers.authorization ?? "";
  const rawToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!rawToken) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Missing authorization token.");
  }

  const config = req.scope.resolve(ContainerRegistrationKeys.CONFIG_MODULE) as {
    projectConfig?: { http?: { jwtSecret?: string; jwtExpiresIn?: string } };
  };
  const jwtSecret = config.projectConfig?.http?.jwtSecret ?? process.env.JWT_SECRET;
  if (!jwtSecret) {
    throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, "JWT secret is not configured.");
  }

  let claims: GoogleJwtClaims;
  try {
    claims = jwt.verify(rawToken, jwtSecret) as GoogleJwtClaims;
  } catch {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Invalid or expired sign-in token.");
  }

  if (!claims.auth_identity_id) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Token has no auth identity.");
  }

  const authService = req.scope.resolve(Modules.AUTH);
  const authIdentity = await authService.retrieveAuthIdentity(claims.auth_identity_id, {
    relations: ["provider_identities"],
  });

  const googleProvider = authIdentity.provider_identities?.find((p) => p.provider === "google");
  if (!googleProvider) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Only Google-verified identities can be exchanged.");
  }

  const meta = (googleProvider.user_metadata ?? claims.user_metadata ?? {}) as Record<string, unknown>;
  const email = typeof meta.email === "string" ? meta.email.trim().toLowerCase() : "";
  if (!email) {
    throw new MedusaError(MedusaError.Types.UNAUTHORIZED, "Google did not provide an email address.");
  }

  const userService = req.scope.resolve(Modules.USER);
  const matchingUsers = await userService.listUsers({ email });
  const staffUser = matchingUsers[0];
  if (!staffUser) {
    res.json({ token: null, user: null });
    return;
  }

  const expiresIn = (config.projectConfig?.http?.jwtExpiresIn ?? "7d") as jwt.SignOptions["expiresIn"];
  const adminToken = jwt.sign(
    {
      actor_id: staffUser.id,
      actor_type: "user",
      auth_identity_id: authIdentity.id,
      app_metadata: { user_id: staffUser.id },
    },
    jwtSecret,
    { expiresIn },
  );

  res.json({
    token: adminToken,
    user: {
      id: staffUser.id,
      email: staffUser.email,
      role: roleOf(staffUser),
    },
  });
}
