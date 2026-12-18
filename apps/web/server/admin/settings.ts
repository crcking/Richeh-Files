import type { z } from "zod";

import { getPrisma } from "@staaash/db/client";
import { scheduleFileTextRead } from "@staaash/db/file-text";
import { notifyUpdateStateChanged } from "@staaash/db/instance";

import {
  ownerOnboardingSettingsSchema,
  settingsSchema,
  toSettingsValues,
  type SettingsActionState,
  type SettingsField,
} from "@/server/admin/settings-schema";

// Validation, save and the follow-up jobs each setting change needs.
// fallow-ignore-next-line complexity
export async function saveSystemSettings(
  raw: Record<string, unknown>,
): Promise<SettingsActionState> {
  const parsed = settingsSchema.safeParse(raw);

  if (!parsed.success) {
    const fieldErrors: SettingsActionState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as SettingsField;
      fieldErrors[field] ??= issue.message;
    }
    return { fieldErrors };
  }

  const db = getPrisma();
  const previous = await db.systemSettings.findUnique({
    where: { id: "singleton" },
  });
  await db.systemSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", ...parsed.data },
    update: parsed.data,
  });

  // Open pages show the switch and channel too, and a check may never run.
  await notifyUpdateStateChanged();
  // New scan choices start scanning now instead of at the next run.
  if (
    previous?.ocrMode !== parsed.data.ocrMode ||
    previous?.ocrLanguages.join() !== parsed.data.ocrLanguages.join()
  ) {
    await scheduleFileTextRead();
  }

  return { success: true, values: toSettingsValues(parsed.data) };
}

export async function saveOwnerOnboardingSettings(
  input: z.input<typeof ownerOnboardingSettingsSchema>,
) {
  const data = ownerOnboardingSettingsSchema.parse(input);
  await getPrisma().systemSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton", ...data },
    update: data,
  });
}
