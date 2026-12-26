import { expect, it } from "vitest";
import { uploadChunks } from "./upload";

it("resumes from authoritative offset and reconciles duplicate chunk conflict", async () => {
  let offset = 3,
    conflicts = 0;
  const chunks: number[] = [];
  const file = new Blob(["abcdefghij"]);
  const api = {
    request: async (
      _path: string,
      options?: {
        method?: string;
        headers?: Record<string, string>;
        body?: unknown;
      },
    ) => {
      if (options?.method === "PATCH") {
        if (conflicts++ === 0) {
          offset = 5;
          throw { status: 409 };
        }
        expect(options.headers?.["Upload-Offset"]).toBe(String(offset));
        const body = options.body as Blob;
        chunks.push(body.size);
        offset += body.size;
      }
      return {
        upload_id: "id",
        uploaded_size_bytes: offset,
        expected_size_bytes: 10,
        upload_status_code: "UPLOADING",
      };
    },
  };
  const progress: number[] = [];
  await uploadChunks(
    api as never,
    "id",
    file,
    new AbortController().signal,
    (n) => progress.push(n),
    4,
  );
  expect(offset).toBe(10);
  expect(chunks).toEqual([4, 1]);
  expect(progress.at(-1)).toBe(100);
});
it("does not send chunks when paused", async () => {
  const abort = new AbortController();
  abort.abort();
  let calls = 0;
  await expect(
    uploadChunks(
      {
        request: async () => {
          calls++;
        },
      } as never,
      "id",
      new Blob(["abc"]),
      abort.signal,
      () => {},
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(calls).toBe(0);
});
it.each([false, true])("resumes a completed normalized upload without resending bytes (conflict: %s)", async conflict => {
  let reads = 0;
  const methods: string[] = [], progress: number[] = [];
  const api = { request: async (_path: string, options?: { method?: string }) => {
    methods.push(options?.method ?? "GET");
    if (options?.method === "PATCH") throw { status: 409 };
    const completed = !conflict || reads++ > 0;
    return { upload_id: "id", uploaded_size_bytes: completed ? 3 : 0,
      expected_size_bytes: completed ? 3 : 10, upload_status_code: completed ? "COMPLETED" : "UPLOADING" };
  } };
  await uploadChunks(api as never, "id", new Blob(["abcdefghij"]), new AbortController().signal, value => progress.push(value));
  expect(methods).toEqual(conflict ? ["GET", "PATCH", "GET"] : ["GET"]);
  expect(progress.at(-1)).toBe(100);
});

it.each([new TypeError("Failed to fetch"), { status: 502 }, { status: 503 }, { status: 504 }])("reconciles bytes accepted before a lost response: %j", async error => {
  let offset = 0; const sent: { offset: string; text: string }[] = [];
  const api = { request: async (_path: string, options?: { method?: string; headers?: Record<string, string>; body?: unknown }) => {
    if (options?.method === "PATCH") {
      const text = await (options.body as Blob).text(); sent.push({ offset: options.headers!["Upload-Offset"], text });
      offset += text.length;
      if (sent.length === 1) throw error;
    }
    return { upload_id: "id", uploaded_size_bytes: offset, expected_size_bytes: 6, upload_status_code: "UPLOADING" };
  } };
  await uploadChunks(api as never, "id", new Blob(["abcdef"]), new AbortController().signal, () => {}, 3);
  expect(sent).toEqual([{ offset: "0", text: "abc" }, { offset: "3", text: "def" }]);
});
it("retries a chunk only after confirming that its bytes were not accepted", async () => {
  let patches = 0, offset = 0; const methods: string[] = [];
  const api = { request: async (_path: string, options?: { method?: string }) => {
    methods.push(options?.method ?? "GET");
    if (options?.method === 'PATCH') { if (++patches === 1) throw { status: 503 }; offset = 3; }
    return { upload_id: 'id', uploaded_size_bytes: offset, expected_size_bytes: 3, upload_status_code: 'UPLOADING' };
  } };
  await uploadChunks(api as never, 'id', new Blob(['abc']), new AbortController().signal, () => {});
  expect(methods).toEqual(['GET', 'PATCH', 'GET', 'PATCH']);
});
it.each(['EXPIRED', 'FAILED', 'CANCELED'])("never reports a terminal %s session as uploaded", async status => {
  const progress: number[] = []; let patches = 0;
  const api = { request: async (_path: string, options?: { method?: string }) => {
    if (options?.method === 'PATCH') patches++;
    return { upload_id: 'id', uploaded_size_bytes: 3, expected_size_bytes: 3, upload_status_code: status };
  } };
  await expect(uploadChunks(api as never, 'id', new Blob(['abc']), new AbortController().signal, n => progress.push(n))).rejects.toThrow(/đóng|hết hạn/);
  expect(patches).toBe(0); expect(progress).not.toContain(100);
});
it("does not retry permission errors or hide the server error", async () => {
  const error = { status: 403, message: 'Access revoked' }; let calls = 0;
  const api = { request: async (_path: string, options?: { method?: string }) => { calls++;
    if (options?.method === 'PATCH') throw error;
    return { upload_id: 'id', uploaded_size_bytes: 0, expected_size_bytes: 3, upload_status_code: 'UPLOADING' };
  } };
  await expect(uploadChunks(api as never, 'id', new Blob(['abc']), new AbortController().signal, () => {})).rejects.toBe(error);
  expect(calls).toBe(2);
});
it("bounds retries when the network stays unavailable", async () => {
  let patches = 0, reads = 0;
  const api = { request: async (_path: string, options?: { method?: string }) => {
    if (options?.method === 'PATCH') { patches++; throw new TypeError('offline'); }
    if (++reads > 1) throw new TypeError('offline');
    return { upload_id: 'id', uploaded_size_bytes: 0, expected_size_bytes: 3, upload_status_code: 'UPLOADING' };
  } };
  await expect(uploadChunks(api as never, 'id', new Blob(['abc']), new AbortController().signal, () => {})).rejects.toThrow(/Mất kết nối|Tiếp tục/);
  expect(patches).toBe(1); expect(reads).toBe(4);
});
it("aborts reconciliation immediately while waiting to retry", async () => {
  const controller = new AbortController(); let reads = 0;
  const api = { request: async (_path: string, options?: { method?: string }) => {
    if (options?.method === 'PATCH') { queueMicrotask(() => controller.abort()); throw new TypeError('offline'); }
    reads++; return { upload_id: 'id', uploaded_size_bytes: 0, expected_size_bytes: 3, upload_status_code: 'UPLOADING' };
  } };
  await expect(uploadChunks(api as never, 'id', new Blob(['abc']), controller.signal, () => {})).rejects.toMatchObject({ name: 'AbortError' });
  expect(reads).toBe(1);
});
it("rejects a session that expires during offset reconciliation", async () => {
  let reads = 0; const progress: number[] = [];
  const api = { request: async (_path: string, options?: { method?: string }) => {
    if (options?.method === 'PATCH') throw { status: 409 };
    return { upload_id: 'id', uploaded_size_bytes: 0, expected_size_bytes: 3, upload_status_code: ++reads > 1 ? 'EXPIRED' : 'UPLOADING' };
  } };
  await expect(uploadChunks(api as never, 'id', new Blob(['abc']), new AbortController().signal, n => progress.push(n))).rejects.toThrow(/đóng|hết hạn/);
  expect(reads).toBe(2); expect(progress).not.toContain(100);
});
it.each([-1, NaN, 4, 0.5])("rejects invalid authoritative upload offset %s", async offset => {
  let patches = 0;
  const api = { request: async (_path: string, options?: { method?: string }) => {
    if (options?.method === 'PATCH') { patches++; throw new Error('Unexpected patch'); }
    return { upload_id: 'id', uploaded_size_bytes: offset, expected_size_bytes: 3, upload_status_code: 'UPLOADING' };
  } };
  await expect(uploadChunks(api as never, 'id', new Blob(['abc']), new AbortController().signal, () => {})).rejects.toThrow(/không hợp lệ|không khớp/);
  expect(patches).toBe(0);
});