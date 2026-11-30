import { useEffect, useRef, useState } from "react";
import { Monitor, Circle, Square, ExternalLink } from "lucide-react";

export function youtubeLink(value: string) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return;
    let id: string | null = null;
    if (url.hostname === "youtu.be") id = url.pathname.split("/")[1];
    if (
      ["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)
    ) {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      if (url.pathname.startsWith("/shorts/")) id = url.pathname.split("/")[2];
    }
    if (id && /^[\w-]{11}$/.test(id))
      return "https://www.youtube.com/watch?v=" + id;
  } catch {
    return;
  }
}
export function Capture({ add }: { add: (file: File) => void }) {
  const [mode, setMode] = useState<"screen" | "youtube">("screen");
  const [stream, setStream] = useState<MediaStream>();
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [file, setFile] = useState<File>();
  const [choosing, setChoosing] = useState(false);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const preview = useRef<HTMLVideoElement>(null);
  const recorder = useRef<MediaRecorder | undefined>(undefined);
  const live = useRef<MediaStream | undefined>(undefined);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      live.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);
  useEffect(() => {
    if (preview.current) preview.current.srcObject = stream ?? null;
  }, [stream]);
  useEffect(() => {
    if (!recording) return;
    const start = performance.now();
    const timer = setInterval(
      () => setElapsed((performance.now() - start) / 1000),
      100,
    );
    return () => clearInterval(timer);
  }, [recording]);
  const supported =
    window.isSecureContext &&
    !!navigator.mediaDevices?.getDisplayMedia &&
    typeof MediaRecorder !== "undefined";
  async function share() {
    setError("");
    setChoosing(true);
    try {
      const source = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      if (!mounted.current) {
        source.getTracks().forEach((track) => track.stop());
        return;
      }
      live.current = source;
      setStream(source);
      source
        .getVideoTracks()[0]
        .addEventListener("ended", stopShare, { once: true });
    } catch (error) {
      setError(
        "画面共有を開始できませんでした。ブラウザの権限を確認するか、動画ファイルを選択してください。 " +
          (error instanceof Error ? error.name : ""),
      );
    } finally {
      setChoosing(false);
    }
  }
  function stopShare() {
    if (recorder.current?.state === "recording") recorder.current.stop();
    live.current?.getTracks().forEach((track) => track.stop());
    live.current = undefined;
    setStream(undefined);
  }
  function start() {
    if (!stream || recorder.current?.state === "recording") return;
    setError("");
    try {
      const capture = new MediaRecorder(stream);
      recorder.current = capture;
      const chunks: Blob[] = [];
      let failed = false;
      capture.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      capture.onerror = () => {
        failed = true;
        setError(
          "録画中にエラーが発生しました。画面共有から再試行してください。",
        );
        setRecording(false);
      };
      capture.onstop = () => {
        if (!mounted.current) return;
        setRecording(false);
        if (failed) return;
        if (!chunks.length) {
          setError("録画データがありません。再度録画してください。");
          return;
        }
        const mime = capture.mimeType || chunks[0].type;
        setFile(
          new File(
            chunks,
            "画面録画." + (mime.includes("mp4") ? "mp4" : "webm"),
            { type: mime },
          ),
        );
      };
      capture.start();
      setFile(undefined);
      setElapsed(0);
      setRecording(true);
    } catch {
      setError("このブラウザでは共有画面の録画を開始できませんでした。");
    }
  }
  return (
    <div className="capture">
      <div className="row">
        <button
          className={mode === "screen" ? "selected" : ""}
          onClick={() => setMode("screen")}
        >
          <Monitor size={16} />
          画面キャプチャ
        </button>
        <button
          className={mode === "youtube" ? "selected" : ""}
          onClick={() => setMode("youtube")}
        >
          YouTube URL
        </button>
      </div>
      {mode === "youtube" && (
        <div className="youtube">
          <label>
            YouTube 動画の URL
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
            />
          </label>
          {youtubeLink(url) && (
            <a href={youtubeLink(url)} target="_blank" rel="noreferrer">
              YouTube を別タブで開く <ExternalLink size={14} />
            </a>
          )}
          {url && !youtubeLink(url) && (
            <p>有効な YouTube 動画 URL を入力してください。</p>
          )}
          <p>
            録画が許可されている動画を開き、共有対象にそのタブを選択します。再生直前に録画を開始し、対象動作の直後に停止してください。
          </p>
        </div>
      )}
      {!supported ? (
        <p>
          画面キャプチャには HTTPS
          と対応ブラウザが必要です。この端末では、撮影済みの動画ファイルを選択してください。
        </p>
      ) : (
        <>
          <p>共有対象を選択し、プレビューで確認してから録画を開始します。</p>
          {stream && (
            <video
              className="preview"
              ref={preview}
              muted
              autoPlay
              playsInline
            />
          )}
          <div className="row">
            <button onClick={share} disabled={!!stream || choosing}>
              共有対象を選択
            </button>
            <button onClick={start} disabled={!stream || recording}>
              <Circle size={15} />
              録画開始
            </button>
            <button
              onClick={() =>
                recorder.current?.state === "recording" &&
                recorder.current.stop()
              }
              disabled={!recording}
            >
              <Square size={15} />
              録画停止
            </button>
            {stream && <button onClick={stopShare}>共有終了</button>}
            {(recording || file) && (
              <output aria-label="録画時間">{elapsed.toFixed(1)} 秒</output>
            )}
            {file && (
              <button
                onClick={() => {
                  add(file);
                  setFile(undefined);
                }}
              >
                録画を解析対象に追加
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
