import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { forgetStaffUser, loadStaffUser } from "../../../../lib/enforce-role";
import { canModifyUser, isRootEmail, roleOf } from "../../../../lib/rbac";

/** DELETE /admin/staff/:id: remove a staff user. Administrators and root owner only; root owner cannot be removed. */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const actor = await loadStaffUser(req.scope, req.auth_context.actor_id);
  const target = await loadStaffUser(req.scope, req.params.id);
  if (!actor || !target) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Staff member not found");
  if (isRootEmail(target.email) || !canModifyUser({ id: actor.id, role: roleOf(actor) }, target)) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, "Only the root owner can change the root owner's account.");
  }
  const users = req.scope.resolve(Modules.USER);
  await users.deleteUsers([target.id]);
  forgetStaffUser(target.id);
  res.json({ id: target.id, deleted: true });
}
