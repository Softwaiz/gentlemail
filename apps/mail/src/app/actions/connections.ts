"use server";

import { requestInfo, serverAction } from "rwsdk/worker";
import { type ActionResult, fail, ok, signedIn } from "@/app/actions/guards";
import { ApiKeyMutation } from "@/data/api-keys/mutation";
import { t } from "@lingui/core/macro";

/** Disconnects an assistant connected by signing in: your own, or anyone's if you are an admin. */
export const disconnectAssistantAction = serverAction([
  signedIn,
  async (id: string): Promise<ActionResult> => {
    if (!(await ApiKeyMutation.disconnect(id, requestInfo.ctx.user!))) return fail(t({ id: "connections.already", message: "This assistant is already disconnected." }));
    return ok(t({ id: "connections.done", message: "Disconnected. The assistant is refused from its next request." }));
  },
]);
