import type { ApiClient } from "../../../shared/api/client";
import type { Upload } from "../../../shared/types";

function connectionInterrupted(error: unknown) {
  const status = (error as { status?: number } | null)?.status;
  return error instanceof TypeError || status === 502 || status === 503 || status === 504;
}

export class UploadSessionClosedError extends Error {}

function retryDelay(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function uploadChunks(
  api: Pick<ApiClient, "request">,
  id: string,
  file: Blob,
  signal: AbortSignal,
  progress: (n: number) => void,
  size = 5 * 1024 * 1024,
): Promise<void> {
  signal.throwIfAborted();
  const path = `/uploads/${id}`;
  const readSession = () => api.request<Upload>(path, { signal });
  let session = await readSession();
  let retries = 0;
  function checkSession() {
    if (["EXPIRED", "FAILED", "CANCELED"].includes(session.upload_status_code))
      throw new UploadSessionClosedError("Phiên tải đã đóng hoặc hết hạn. Hãy chọn tệp để tải lại.");
    if (session.upload_status_code !== "COMPLETED" &&
        (!Number.isSafeInteger(session.uploaded_size_bytes) || session.uploaded_size_bytes < 0 ||
         session.uploaded_size_bytes > file.size || session.expected_size_bytes !== file.size))
      throw new Error("Trạng thái phiên tải không hợp lệ hoặc dung lượng không khớp tệp.");
  }
  checkSession();
  while (session.upload_status_code !== "COMPLETED" && session.uploaded_size_bytes < file.size) {
    signal.throwIfAborted();
    const offset = session.uploaded_size_bytes;
    try {
      session = await api.request<Upload>(path, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/octet-stream",
          "Upload-Offset": String(offset),
        },
        body: file.slice(offset, offset + size),
        signal,
      });
      if (session.uploaded_size_bytes <= offset)
        throw new Error(
          "Máy chủ không nhận thêm dữ liệu. Hãy tiếp tục tải lại.",
        );
      retries = 0;
    } catch (error) {
      const interrupted = connectionInterrupted(error);
      if (!interrupted && (error as { status?: number } | null)?.status !== 409) throw error;
      for (;;) {
        signal.throwIfAborted();
        if (++retries > 3) {
          if (!interrupted) throw error;
          throw new Error("Mất kết nối khi tải tệp. Phần đã tải được giữ lại. Bấm Tiếp tục để tải phần còn lại.");
        }
        if (interrupted) await retryDelay(350 * retries, signal);
        signal.throwIfAborted();
        try {
          session = await readSession();
          if (session.uploaded_size_bytes > offset) retries = 0;
          break;
        } catch (readError) {
          if (!connectionInterrupted(readError)) throw readError;
        }
      }
    }
    checkSession();
    progress(session.upload_status_code === "COMPLETED" ? 100 : Math.min(100, Math.round((session.uploaded_size_bytes / file.size) * 100)));
  }
  progress(100);
}
