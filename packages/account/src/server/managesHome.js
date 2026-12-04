import { hasPermission } from "@jskit-ai/kernel/shared/support";

/**
 * Whether the person is one of the home's owners and admins, who manage it (`workspace.settings.update`, config/roles.js).
 * @param {{ permissions?: string[] } | null | undefined} holder a request, or a call's context: what carries the person's
 *   permissions in the home
 */
export const managesHome = (holder) => hasPermission(holder?.permissions, "workspace.settings.update");
