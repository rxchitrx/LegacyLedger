import { useEffect, useRef, useState } from "react";
import { Mic, Square } from "lucide-react";
import { api, ApiError } from "../api/client";
import { useI18n } from "../i18n";
import type { ResponseLanguage } from "../utils/languages";

interface VoiceInputProps {
  language: ResponseLanguage;
  disabled?: boolean;
  onStatusChange: (status: string) => void;
  onFinalTranscript: (text: string) => void;
}

interface RecordingSession {
  request: AbortController;
  recorder?: MediaRecorder;
  stream?: MediaStream;
  timer?: number;
}

const MIME_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"] as const;
const RECORDING_LIMIT_SECONDS = 45;

function releaseMicrophone(session: RecordingSession) {
  window.clearInterval(session.timer);
  session.stream?.getTracks().forEach((track) => track.stop());
}

function cancelSession(session: RecordingSession) {
  session.request.abort();
  if (session.recorder) {
    session.recorder.ondataavailable = session.recorder.onstop = session.recorder.onerror = null;
    if (session.recorder.state !== "inactive") session.recorder.stop();
  }
  releaseMicrophone(session);
}

export function VoiceInputButton({ language, disabled, onStatusChange, onFinalTranscript }: VoiceInputProps) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  const [error, setError] = useState("");
  const active = useRef<RecordingSession | null>(null);
  const supported = typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined";

  useEffect(() => () => {
    if (active.current) cancelSession(active.current);
    active.current = null;
  }, []);

  const stopRecording = (session: RecordingSession) => {
    if (session.recorder?.state !== "recording") return;
    session.recorder.stop();
    releaseMicrophone(session);
    setPhase("transcribing");
    onStatusChange(t("voice.transcribing"));
  };

  const toggleRecording = async () => {
    if (active.current) {
      stopRecording(active.current);
      return;
    }

    setError("");
    const session: RecordingSession = { request: new AbortController() };
    active.current = session;
    setPhase("starting");
    onStatusChange(t("voice.waitingMic"));

    const finish = () => {
      if (active.current !== session) return;
      cancelSession(session);
      active.current = null;
      setPhase("idle");
      onStatusChange("");
    };

    try {
      session.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active.current !== session) {
        releaseMicrophone(session);
        return;
      }

      const mimeType = MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(session.stream, mimeType ? { mimeType } : undefined);
      session.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = ({ data }) => {
        if (data.size) chunks.push(data);
      };
      recorder.onerror = () => {
        setError(t("voice.stoppedUnexpectedly"));
        finish();
      };
      recorder.onstop = async () => {
        releaseMicrophone(session);
        if (active.current !== session) return;
        setPhase("transcribing");
        onStatusChange(t("voice.transcribing"));
        const type = recorder.mimeType || chunks[0]?.type;
        const audio = new Blob(chunks, { type });
        if (!audio.size) {
          setError(t("voice.empty"));
          finish();
          return;
        }
        const extension = type?.includes("mp4") ? "mp4" : type?.includes("ogg") ? "ogg" : "webm";
        try {
          const { text } = await api.transcribeVoice(audio, `recording.${extension}`, language, session.request.signal);
          if (active.current === session) onFinalTranscript(text);
        } catch (err) {
          if (!session.request.signal.aborted) {
            setError(err instanceof ApiError ? err.detail : t("voice.failed"));
          }
        } finally {
          finish();
        }
      };

      recorder.start();
      const startedAt = Date.now();
      setPhase("recording");
      onStatusChange(t("voice.recording", { seconds: "00" }));
      session.timer = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        if (elapsed >= RECORDING_LIMIT_SECONDS) {
          stopRecording(session);
        } else {
          onStatusChange(t("voice.recording", { seconds: String(elapsed).padStart(2, "0") }));
        }
      }, 1000);
    } catch (err) {
      if (active.current !== session) return;
      const name = err instanceof Error ? err.name : "";
      const message = name === "NotAllowedError"
        ? t("voice.permissionDenied")
        : name === "NotFoundError" ? t("voice.noMic") : t("voice.startFailed");
      setError(message);
      finish();
    }
  };

  const recording = phase === "recording";
  const label = !supported ? t("voice.unavailable")
    : phase === "transcribing" ? t("voice.transcribing")
    : phase === "starting" ? t("voice.waitingMic")
    : recording ? t("voice.stop") : t("voice.start");

  return (
    <div className="relative self-start">
      <button
        type="button"
        className={`btn-secondary h-9 w-9 justify-center !p-0 ${recording ? "!text-red-700" : ""}`}
        onClick={() => void toggleRecording()}
        disabled={!supported || (!recording && (disabled || phase !== "idle"))}
        aria-label={label}
        aria-pressed={recording}
        title={label}
      >
        {recording
          ? <Square aria-hidden="true" className="h-4 w-4 fill-current motion-safe:animate-pulse" />
          : <Mic aria-hidden="true" className="h-4 w-4" />}
      </button>
      {error && (
        <p role="alert" className="absolute right-0 bottom-full z-10 mb-1 w-52 border border-red-200 bg-white p-2 text-xs text-red-800 shadow">
          {error}
        </p>
      )}
    </div>
  );
}
