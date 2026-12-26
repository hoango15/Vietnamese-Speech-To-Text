import { api } from "../../../shared/api/client";
import type { Minutes } from "../../../shared/types";

export function downloadMinutes(minutes: Pick<Minutes, "minutes_id" | "version_no">) {
  return api.download(
    "/minutes/" + encodeURIComponent(minutes.minutes_id) + "/download",
    `bien-ban-v${minutes.version_no}.docx`,
  );
}
