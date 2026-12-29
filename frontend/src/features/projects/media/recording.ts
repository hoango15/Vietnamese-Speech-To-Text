export interface RecordingState {
  phase: "idle" | "requesting" | "recording" | "stopping" | "stopped";
  text: string;
  interim: string;
  seconds: number;
  file: File | null;
  error: string;
  speechError: string;
  speechCanRetry?: boolean;
  sourceNotice?: string;
}
interface SpeechResult { isFinal: boolean; [index: number]: { transcript: string } }
interface Speech {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(audioTrack?: MediaStreamTrack): void;
  stop(): void;
  abort(): void;
}
function speechConstructor(): (new () => Speech) | undefined {
  const browser = globalThis as typeof globalThis & { SpeechRecognition?: new () => Speech; webkitSpeechRecognition?: new () => Speech };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}
function recordingMime() {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]
    .find(type => globalThis.MediaRecorder?.isTypeSupported(type));
}
export function recordingSupported(browserSpeech = true) {
  return !!(globalThis.isSecureContext && typeof globalThis.navigator?.mediaDevices?.getUserMedia === "function" && (!browserSpeech || speechConstructor()) && recordingMime());
}
export function meetingRecordingSupported() {
  return !!(globalThis.isSecureContext && typeof globalThis.navigator?.mediaDevices?.getDisplayMedia === "function" && recordingMime());
}
export function meetingCaptionsSupported() {
  const agent = globalThis.navigator?.userAgent ?? "";
  const chrome = /\bChrome\/(\d+)/.exec(agent);
  return !!(speechConstructor() && chrome && Number(chrome[1]) >= 135 && !/\b(?:Edg|OPR)\//.test(agent));
}

type RecordingSource = { kind: "microphone" } | { kind: "meeting"; microphone: boolean };
export type CaptionRequest = (audio: Blob, signal: AbortSignal) => Promise<string>;
export class RecordingSession {
  private state: RecordingState = { phase: "idle", text: "", interim: "", seconds: 0, file: null, error: "", speechError: "" };
  private tracks = new Set<MediaStreamTrack>();
  private audioContext?: AudioContext;
  private meetingTrack?: MediaStreamTrack;
  private recorder?: MediaRecorder;
  private speech?: Speech;
  private chunks: Blob[] = [];
  private bytes = 0;
  private disposed = false;
  private speechFailed = false;
  private restarts = 0;
  private networkRetries = 0;
  private prefix = "";
  private timer?: ReturnType<typeof setInterval>;
  private restart?: ReturnType<typeof setTimeout>;
  private speechTimeout?: ReturnType<typeof setTimeout>;
  private previewRecorder?: MediaRecorder;
  private previewTimer?: ReturnType<typeof setTimeout>;
  private previewRequest?: AbortController;

  constructor(private language: string, private maxBytes: number, private changed: (state: RecordingState) => void,
    private source: RecordingSource = { kind: "microphone" }, private captionRequest?: CaptionRequest) {}
  private update(patch: Partial<RecordingState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.changed(this.state);
  }
  private requesting() { return this.state.phase === "requesting"; }
  private keepTrack(track: MediaStreamTrack) {
    this.tracks.add(track);
    track.onended = () => {
      this.update({ error: this.source.kind === "meeting" ? "Nguồn âm thanh cuộc họp đã ngắt." : "Micro đã ngắt kết nối. Bản thu đã được dừng." });
      this.stop();
    };
  }
  private acceptStream(stream: MediaStream) {
    if (this.disposed || !this.requesting()) {
      stream.getTracks().forEach(track => track.stop());
      return false;
    }
    stream.getTracks().forEach(track => this.keepTrack(track));
    return true;
  }
  private async meetingStream(mix: AudioContext | undefined) {
    let tab: MediaStream;
    try {
      tab = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "browser" }, audio: true });
    } catch (error) {
      const name = (error as Error).name;
      if (name === "NotAllowedError") throw new Error("Chưa được cấp quyền chia sẻ tab hoặc hộp thoại đã bị hủy. Bấm Ghi tab cuộc họp, chọn tab Meet và bật Chia sẻ âm thanh của thẻ.");
      if (name === "InvalidStateError") throw new Error("Hãy mở lại Thanh Âm trong tab đang hoạt động rồi bấm Ghi tab cuộc họp.");
      if (name === "NotReadableError" || name === "AbortError") throw new Error("Trình duyệt hoặc hệ điều hành không đọc được tab đã chọn. Mở cuộc họp trong một tab Chrome riêng và chọn lại tab đó.");
      throw new Error("Trình duyệt không mở được trình chia sẻ tab. Hãy thử từ Chrome trên máy tính, tại localhost hoặc HTTPS.");
    }
    if (!this.acceptStream(tab)) return;
    const surface = tab.getVideoTracks()[0]?.getSettings().displaySurface;
    if (surface && surface !== "browser") throw new Error("Hãy chọn một tab trình duyệt thay vì cửa sổ hoặc toàn bộ màn hình.");
    const [audio] = tab.getAudioTracks();
    if (!audio) throw new Error("Chọn tab cuộc họp và bật Chia sẻ âm thanh của thẻ.");
    const tabAudio = new MediaStream([audio]);
    if (!mix) return tabAudio;
    let mic: MediaStream | undefined;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!this.acceptStream(mic)) return;
      if (mix.state !== "running") throw new Error("Audio mixer is unavailable");
      const destination = mix.createMediaStreamDestination();
      mix.createMediaStreamSource(tabAudio).connect(destination);
      mix.createMediaStreamSource(mic).connect(destination);
      return destination.stream;
    } catch {
      if (this.disposed || !this.requesting()) return;
      mic?.getTracks().forEach(track => {
        track.onended = null;
        this.tracks.delete(track);
        track.stop();
      });
      this.update({ sourceNotice: "Không thu được micro của bạn. Bản thu tiếp tục với âm thanh từ tab cuộc họp." });
      return tabAudio;
    }
  }
  async start() {
    if (this.disposed || this.state.phase !== "idle") return;
    const meeting = this.source.kind === "meeting";
    if (!(meeting ? meetingRecordingSupported() : recordingSupported(!this.captionRequest))) {
      this.update({ phase: "stopped", error: "Thu âm có chữ trực tiếp cần Chrome/Edge, micro và localhost hoặc HTTPS." });
      return;
    }
    this.update({ phase: "requesting" });
    try {
      let stream: MediaStream | undefined;
      if (this.source.kind === "meeting") {
        if (this.source.microphone) {
          try {
            this.audioContext = new AudioContext();
            void this.audioContext.resume().catch(() => {});
          } catch {
            this.update({ sourceNotice: "Trình duyệt không hỗ trợ trộn micro. Bản thu sẽ dùng âm thanh từ tab cuộc họp." });
          }
        }
        stream = await this.meetingStream(this.audioContext);
        if (!stream || !this.acceptStream(stream)) return;
        this.meetingTrack = stream.getAudioTracks()[0];
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!this.acceptStream(stream)) return;
      }
      const recorder = this.recorder = new MediaRecorder(stream, { mimeType: recordingMime(), audioBitsPerSecond: 64000 });
      recorder.ondataavailable = event => {
        if (this.disposed || !event.data.size) return;
        this.chunks.push(event.data);
        this.bytes += event.data.size;
        if (this.bytes >= this.maxBytes && this.state.phase === "recording") {
          this.update({ error: "Đã đạt giới hạn dung lượng. Hãy tải bản thu xuống; chia nhỏ nếu vượt giới hạn máy chủ." });
          this.stop();
        }
      };
      recorder.onstop = () => {
        if (this.disposed) return;
        if (this.state.phase === "recording") this.stop();
        this.releaseTracks();
        const mime = recorder.mimeType;
        const extension = mime.startsWith("audio/webm") ? "weba" : mime.startsWith("audio/ogg") ? "ogg" : "m4a";
        const file = this.bytes ? new File(this.chunks, `${meeting ? "cuoc-hop" : "thu-am"}-${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`, { type: mime }) : null;
        this.chunks = [];
        this.update({ phase: "stopped", file, ...(!file ? { error: "Không có dữ liệu âm thanh. Kiểm tra micro rồi thu lại." } : {}) });
      };
      recorder.onerror = () => {
        this.update({ error: "Trình duyệt gặp lỗi khi ghi âm. Kiểm tra bản thu trước khi sử dụng." });
        this.stop();
      };
      recorder.start(1000);
      this.update({ phase: "recording" });
      const started = Date.now();
      this.timer = setInterval(() => {
        const seconds = Math.floor((Date.now() - started) / 1000);
        this.update({ seconds });
        if (seconds >= 3600) {
          this.update({ error: "Đã đạt giới hạn 60 phút. Bản thu đã được dừng." });
          this.stop();
        }
      }, 1000);
      if (this.captionRequest) this.captureCaptionSegment(stream);
      else if (!meeting || meetingCaptionsSupported()) this.startSpeech();
      else this.update({ speechError: "Dùng Chrome 135 trở lên để hiện chữ từ tab. Âm thanh vẫn đang được thu." });
    } catch (error) {
      this.releaseTracks();
      if (this.disposed || !this.requesting()) return;
      const name = (error as Error).name;
      if (meeting) {
        this.update({ phase: "stopped", error: name === "Error" ? (error as Error).message
          : "Trình duyệt đã chia sẻ nguồn nhưng không khởi động được bộ ghi âm. Hãy thử lại trong Chrome." });
        return;
      }
      this.update({ phase: "stopped", error: name === "NotAllowedError"
        ? "Chưa được cấp quyền micro. Cho phép micro trong cài đặt trang rồi thử lại."
        : name === "NotFoundError" ? "Không tìm thấy micro. Kết nối micro rồi thử lại."
        : "Không mở được micro. Đóng ứng dụng đang dùng micro rồi thử lại." });
    }
  }
  private captureCaptionSegment(stream: MediaStream) {
    if (this.disposed || this.state.phase !== "recording" || !this.captionRequest) return;
    const chunks: Blob[] = [];
    try {
      const recorder = this.previewRecorder = new MediaRecorder(stream, { mimeType: recordingMime(), audioBitsPerSecond: 32000 });
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        this.stopCaptionSegments();
        this.update({ speechError: "Không thể đọc âm thanh để hiện chữ. Bản thu chính vẫn tiếp tục." });
      };
      recorder.onstop = () => {
        if (this.disposed || this.state.phase !== "recording" || this.previewRecorder !== recorder) return;
        if (chunks.length && !this.previewRequest) {
          void this.sendCaptionSegment(new Blob(chunks, { type: recorder.mimeType }));
        }
        this.captureCaptionSegment(stream);
      };
      recorder.start();
      this.previewTimer = setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 10000);
    } catch {
      this.stopCaptionSegments();
      this.update({ speechError: "Không khởi động được phần hiện chữ. Bản thu chính vẫn tiếp tục." });
    }
  }
  private async sendCaptionSegment(audio: Blob) {
    if (!this.captionRequest) return;
    const request = this.previewRequest = new AbortController();
    try {
      const text = (await this.captionRequest(audio, request.signal)).trim();
      if (!request.signal.aborted) {
        this.update({ text: [this.state.text, text].filter(Boolean).join(" "), speechError: "" });
      }
    } catch {
      if (!request.signal.aborted) this.update({ speechError: "Chưa nhận dạng kịp đoạn vừa thu. Hệ thống sẽ thử đoạn tiếp theo, bản thu chính vẫn tiếp tục." });
    } finally {
      if (this.previewRequest === request) this.previewRequest = undefined;
    }
  }
  private stopCaptionSegments() {
    clearTimeout(this.previewTimer);
    this.previewRequest?.abort();
    const recorder = this.previewRecorder;
    this.previewRecorder = undefined;
    if (!recorder) return;
    recorder.onstop = recorder.ondataavailable = recorder.onerror = null;
    if (recorder.state !== "inactive") recorder.stop();
  }
  private startSpeech() {
    if (this.disposed || this.speechFailed || this.state.phase !== "recording") return;
    const Constructor = speechConstructor();
    if (!Constructor) return;
    this.prefix = [this.state.text, this.state.interim].filter(Boolean).join(" ");
    this.update({ text: this.prefix, interim: "" });
    let speech: Speech;
    try { speech = this.speech = new Constructor(); }
    catch {
      this.failSpeech("Không khởi động được nhận dạng trực tiếp; âm thanh vẫn đang được thu.");
      return;
    }
    speech.lang = this.language;
    speech.continuous = true;
    speech.interimResults = true;
    speech.onresult = event => {
      if (this.disposed || this.speech !== speech || this.speechFailed) return;
      const final: string[] = [], interim: string[] = [];
      for (const result of Array.from(event.results)) {
        (result.isFinal ? final : interim).push(result[0].transcript.trim());
      }
      if (final.length || interim.length) {
        this.restarts = 0;
        this.networkRetries = 0;
      }
      this.update({ text: [this.prefix, ...final].filter(Boolean).join(" "), interim: interim.join(" "),
        ...(final.length || interim.length ? { speechError: "", speechCanRetry: false } : {}) });
    };
    speech.onerror = event => {
      if (this.disposed || this.speech !== speech || this.state.phase !== "recording") return;
      // A silent recognition cycle may end normally; restart is bounded in onend.
      if (event.error === "no-speech" || event.error === "aborted") return;
      if (event.error === "network") {
        this.reconnectSpeech();
        return;
      }
      this.failSpeech(event.error === "not-allowed" || event.error === "service-not-allowed"
          ? "Dịch vụ nhận dạng chưa được cấp quyền; âm thanh vẫn đang được thu."
          : "Dịch vụ nhận dạng đã ngừng; âm thanh vẫn đang được thu.");
    };
    speech.onend = () => {
      if (this.disposed || this.speech !== speech || this.speechFailed || this.state.phase !== "recording") return;
      this.detachSpeech();
      if (++this.restarts > 3) {
        this.failSpeech("Không duy trì được nhận dạng trực tiếp; âm thanh vẫn đang được thu.");
      } else this.restart = setTimeout(() => this.startSpeech(), 250);
    };
    try {
      if (this.meetingTrack) speech.start(this.meetingTrack);
      else speech.start();
    }
    catch { this.failSpeech("Không khởi động được nhận dạng trực tiếp; âm thanh vẫn đang được thu."); }
  }
  private reconnectSpeech() {
    this.detachSpeech();
    if (this.networkRetries >= 3) {
      this.failSpeech("Chưa kết nối được dịch vụ nhận dạng trực tiếp. Bạn có thể thử lại hoặc tải bản thu lên để nhận dạng sau.", true);
      return;
    }
    const delay = 1000 * 2 ** this.networkRetries++;
    this.update({ interim: "", speechError: "Mất kết nối mạng với dịch vụ hiện chữ. Đang thử kết nối lại, bản thu vẫn tiếp tục." });
    this.restart = setTimeout(() => this.startSpeech(), delay);
  }
  retrySpeech() {
    if (this.disposed || this.state.phase !== "recording" || !this.state.speechCanRetry) return;
    this.speechFailed = false;
    this.networkRetries = 0;
    this.restarts = 0;
    this.update({ speechCanRetry: false, speechError: "Đang kết nối lại dịch vụ hiện chữ…" });
    this.startSpeech();
  }
  private failSpeech(speechError: string, speechCanRetry = false) {
    this.speechFailed = true;
    this.update({ speechError, speechCanRetry });
    this.detachSpeech();
  }
  private detachSpeech() {
    const speech = this.speech;
    this.speech = undefined;
    if (!speech) return;
    speech.onresult = speech.onerror = speech.onend = null;
    try { speech.abort(); } catch { /* Already ended. */ }
  }
  private releaseTracks() {
    this.tracks.forEach(track => { track.onended = null; track.stop(); });
    this.tracks.clear();
    this.meetingTrack = undefined;
    if (this.audioContext) void this.audioContext.close().catch(() => {});
    this.audioContext = undefined;
  }
  stop() {
    if (this.disposed || !["recording", "requesting"].includes(this.state.phase)) return;
    const requesting = this.state.phase === "requesting";
    this.update({ phase: requesting ? "stopped" : "stopping" });
    clearInterval(this.timer);
    clearTimeout(this.restart);
    this.stopCaptionSegments();
    try { this.speech?.stop(); } catch { this.detachSpeech(); }
    // Allow the service's final result after stop, then release its connection.
    this.speechTimeout = setTimeout(() => this.detachSpeech(), 1000);
    try {
      if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
      else this.update({ phase: "stopped" });
    } catch {
      this.update({ phase: "stopped", error: "Không hoàn tất được bản thu. Hãy kiểm tra micro rồi thử lại." });
    }
    this.releaseTracks();
  }
  dispose() {
    this.disposed = true;
    clearInterval(this.timer); clearTimeout(this.restart); clearTimeout(this.speechTimeout);
    this.stopCaptionSegments();
    this.detachSpeech();
    if (this.recorder) {
      this.recorder.ondataavailable = this.recorder.onstop = this.recorder.onerror = null;
      try { if (this.recorder.state !== "inactive") this.recorder.stop(); } catch { /* Already stopped. */ }
    }
    this.releaseTracks(); this.chunks = [];
  }
}
