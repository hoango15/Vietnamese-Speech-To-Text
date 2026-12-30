// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { RecordingSession, recordingSupported, type RecordingState } from "./recording";
import { browserRecording } from "./recording.test-helpers";

const sessions: RecordingSession[] = [];
afterEach(() => {
  sessions.forEach(session => session.dispose()); sessions.length = 0;
  vi.useRealTimers(); vi.unstubAllGlobals();
});
function session(maxBytes = 100000, meeting = false, microphone = false) {
  let state: RecordingState;
  const current = new RecordingSession("vi-VN", maxBytes, next => { state = next; },
    meeting ? { kind: "meeting", microphone } : undefined);
  sessions.push(current);
  return { current, state: () => state! };
}
it("records the shared tab, passes its audio track to live recognition and stops screen sharing", async () => {
  const browser = browserRecording(), { current, state } = session(100000, true);
  const audio = { stop: vi.fn(), onended: null };
  const video = { stop: vi.fn(), onended: null, getSettings: () => ({ displaySurface: "browser" }) };
  const display = vi.fn().mockResolvedValue({
    getTracks: () => [audio, video], getAudioTracks: () => [audio], getVideoTracks: () => [video],
  });
  vi.stubGlobal("navigator", { userAgent: "Chrome/135.0.0.0", mediaDevices: { getDisplayMedia: display, getUserMedia: browser.microphone } });
  vi.stubGlobal("MediaStream", class {
    constructor(private tracks: unknown[]) {}
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks; }
  });
  await current.start();
  expect(display).toHaveBeenCalledWith({ video: { displaySurface: "browser" }, audio: true });
  expect(browser.microphone).not.toHaveBeenCalled();
  expect(browser.Speech.instances[0].start).toHaveBeenCalledWith(audio);
  browser.Speech.instances[0].result([["bắt đầu cuộc họp", true]]);
  expect(state().text).toBe("bắt đầu cuộc họp");
  current.stop();
  expect(state().file?.name).toMatch(/^cuoc-hop-.*\.weba$/);
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(video.stop).toHaveBeenCalledOnce();
});

it("rejects a shared tab with no audio and releases its video track", async () => {
  const browser = browserRecording(), { current, state } = session(100000, true);
  const video = { stop: vi.fn(), onended: null, getSettings: () => ({ displaySurface: "browser" }) };
  vi.stubGlobal("navigator", { mediaDevices: { getDisplayMedia: vi.fn().mockResolvedValue({
    getTracks: () => [video], getAudioTracks: () => [], getVideoTracks: () => [video],
  }) } });
  await current.start();
  expect(state().phase).toBe("stopped");
  expect(state().error).toContain("Chia sẻ âm thanh");
  expect(video.stop).toHaveBeenCalledOnce();
  expect(browser.Recorder.instances).toHaveLength(0);
});
it("keeps recording the tab when optional microphone access is denied", async () => {
  const browser = browserRecording(), { current, state } = session(100000, true, true);
  const audio = { stop: vi.fn(), onended: null };
  const video = { stop: vi.fn(), onended: null, getSettings: () => ({ displaySurface: "browser" }) };
  browser.microphone.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
  vi.stubGlobal("navigator", { userAgent: "Chrome/135.0.0.0", mediaDevices: {
    getUserMedia: browser.microphone,
    getDisplayMedia: vi.fn().mockResolvedValue({
      getTracks: () => [audio, video], getAudioTracks: () => [audio], getVideoTracks: () => [video],
    }),
  } });
  vi.stubGlobal("AudioContext", class {
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
  });
  vi.stubGlobal("MediaStream", class {
    constructor(private tracks: unknown[]) {}
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks; }
  });
  await current.start();
  expect(state().phase).toBe("recording");
  expect(state().sourceNotice).toContain("Không thu được micro");
  expect(browser.Speech.instances[0].start).toHaveBeenCalledWith(audio);
  current.stop();
  expect(state().file?.size).toBeGreaterThan(0);
});
it("shows server captions while keeping the main recorder active", async () => {
  vi.useFakeTimers();
  const browser = browserRecording();
  vi.stubGlobal("SpeechRecognition", undefined);
  const preview = vi.fn().mockResolvedValue("nội dung cuộc họp");
  let state: RecordingState;
  const current = new RecordingSession("vi-VN", 100000, next => { state = next; }, undefined, preview);
  sessions.push(current);
  await current.start();
  await vi.advanceTimersByTimeAsync(10000);
  expect(preview).toHaveBeenCalledOnce();
  expect(state!.text).toBe("nội dung cuộc họp");
  expect(browser.Recorder.instances[0].state).toBe("recording");
  current.stop();
  expect(state!.file?.size).toBeGreaterThan(0);
});
it("replaces interim results, deduplicates finals and retains them across speech sessions", async () => {
  vi.useFakeTimers();
  const browser = browserRecording(), { current, state } = session();
  await current.start();
  const speech = browser.Speech.instances[0];
  speech.result([["xin", false]]);
  expect(state().interim).toBe("xin");
  speech.result([["xin chào", true], ["các", false]]);
  speech.result([["xin chào", true], ["các bạn", false]], 1);
  expect(state().text).toBe("xin chào");
  expect(state().interim).toBe("các bạn");
  speech.onend?.();
  await vi.advanceTimersByTimeAsync(300);
  browser.Speech.instances.at(-1)!.result([["hôm nay", true]]);
  expect(state().text).toBe("xin chào các bạn hôm nay");
  current.stop();
  expect(state().phase).toBe("stopped");
  expect(state().file?.name).toMatch(/\.weba$/);
  expect(await state().file!.text()).toBe("recorded-audio");
  expect(browser.tracks[0].stop).toHaveBeenCalled();
});
it("stops a microphone granted after cancellation without creating a recorder", async () => {
  const browser = browserRecording();
  let resolve!: (stream: MediaStream) => void;
  browser.microphone.mockReturnValue(new Promise<MediaStream>(done => { resolve = done; }));
  const { current, state } = session();
  const start = current.start(); current.stop(); resolve(browser.stream); await start;
  expect(state().phase).toBe("stopped");
  expect(state().file).toBeNull();
  expect(browser.tracks[0].stop).toHaveBeenCalledOnce();
  expect(browser.Recorder.instances).toHaveLength(0);
});
it("keeps audio and confirmed text when recognition loses network", async () => {
  const browser = browserRecording(), { current, state } = session();
  await current.start();
  browser.Speech.instances[0].result([["nội dung", true]]);
  browser.Speech.instances[0].onerror?.({ error: "network" });
  expect(state().speechError).toContain("mạng");
  expect(state().phase).toBe("recording");
  current.stop();
  expect(state().text).toBe("nội dung");
  expect(state().file!.size).toBeGreaterThan(0);
});
it("limits network retries and resumes captions without opening another recorder", async () => {
  vi.useFakeTimers();
  const browser = browserRecording(), { current, state } = session();
  await current.start();
  browser.Speech.instances[0].result([["đã xác nhận", true], ["chữ tạm", false]]);
  for (const delay of [1000, 2000, 4000]) {
    browser.Speech.instances.at(-1)!.onerror?.({ error: "network" });
    await vi.advanceTimersByTimeAsync(delay);
  }
  browser.Speech.instances.at(-1)!.onerror?.({ error: "network" });
  await vi.advanceTimersByTimeAsync(8000);
  expect(browser.Speech.instances).toHaveLength(4);
  expect(state().speechCanRetry).toBe(true);
  current.retrySpeech();
  browser.Speech.instances.at(-1)!.result([["đã kết nối", true]]);
  expect(state().text).toBe("đã xác nhận đã kết nối");
  expect(state().speechError).toBe("");
  expect(browser.Recorder.instances).toHaveLength(1);
  current.stop();
  expect(state().file?.size).toBeGreaterThan(0);
});
it("bounds silent speech restarts and stops at the recording time limit", async () => {
  vi.useFakeTimers();
  const browser = browserRecording(), { current, state } = session();
  await current.start();
  for (let i = 0; i < 5; i++) {
    browser.Speech.instances.at(-1)!.onend?.();
    await vi.advanceTimersByTimeAsync(300);
  }
  expect(state().speechError).toContain("nhận dạng");
  expect(browser.Speech.instances.length).toBeLessThanOrEqual(4);
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  expect(state().phase).toBe("stopped");
  expect(state().error).toContain("giới hạn");
});
it("stops when chunks reach the byte limit and ignores callbacks after disposal", async () => {
  vi.useFakeTimers();
  const browser = browserRecording(), { current, state } = session(3);
  await current.start();
  browser.Recorder.instances[0].ondataavailable?.({ data: new Blob(["1234"]) });
  expect(state().phase).toBe("stopped");
  expect(state().error).toContain("dung lượng");
  const previous = state(), late = browser.Speech.instances[0].onresult;
  current.dispose();
  late?.({ resultIndex: 0, results: [{ 0: { transcript: "late" }, isFinal: true, length: 1 }] });
  await vi.advanceTimersByTimeAsync(5000);
  expect(state()).toBe(previous);
  expect(vi.getTimerCount()).toBe(0);
});
it("reports denied microphone permission and unsupported browsers", async () => {
  const browser = browserRecording(), { current, state } = session();
  browser.microphone.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
  await current.start();
  expect(state().phase).toBe("stopped");
  expect(state().error).toContain("quyền micro");
  vi.stubGlobal("SpeechRecognition", undefined);
  expect(recordingSupported()).toBe(false);
});
it("ends recognition and timers if MediaRecorder stops without a user click", async () => {
  vi.useFakeTimers();
  const browser = browserRecording(), { current, state } = session();
  await current.start();
  browser.Recorder.instances[0].stop();
  const stopped = state();
  await vi.advanceTimersByTimeAsync(5000);
  expect(state().phase).toBe("stopped");
  expect(state().seconds).toBe(stopped.seconds);
  expect(vi.getTimerCount()).toBe(0);
  expect(browser.Speech.instances[0].onresult).toBeNull();
});
it("keeps recording if constructing the speech service fails", async () => {
  const browser = browserRecording();
  vi.stubGlobal("SpeechRecognition", class { constructor() { throw new Error("service unavailable"); } });
  const { current, state } = session();
  await current.start();
  expect(state().phase).toBe("recording");
  expect(state().speechError).toContain("nhận dạng");
  expect(browser.tracks[0].stop).not.toHaveBeenCalled();
  current.stop();
  expect(state().file!.size).toBeGreaterThan(0);
});
