"use client";

import {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  useEffect,
} from "react";
import { IconSend } from "@tabler/icons-react";
import MicButton from "./MicButton";
import InterimIndicator from "./InterimIndicator";
import VersionTimeline, { type VersionTimelineHandle } from "./VersionTimeline";
import { useDeepgram, type SpeechSpeed } from "@/hooks/editor/useDeepgram";
import type { ExcalidrawCanvasHandle } from "@/components/editor/ExcalidrawCanvas";
import type { GraphResponse } from "@/types/diagram";
import type { DiagramType } from "@/types/library";

export interface VoicePanelHandle {
  focusInput: () => void;
  navigatePrev: () => void;
  navigateNext: () => void;
  restorePreviewed: VersionTimelineHandle["restorePreviewed"];
  drawOverPreview: VersionTimelineHandle["drawOverPreview"];
}

interface VoicePanelProps {
  diagramId: string;
  diagramType: DiagramType;
  isLoading: boolean;
  onSilence: (transcript: string) => void;
  onMockSubmit?: (text: string) => void;
  onMicStart?: () => void;
  onMicStop?: () => void;
  canvasRef: React.RefObject<ExcalidrawCanvasHandle | null>;
  onRestored: (graph: GraphResponse | null) => void;
  pauseSave: () => Promise<boolean>;
  resumeSave: () => void;
  onError?: (msg: string) => void;
  onAddKey?: () => void;
}

const VoicePanel = forwardRef<VoicePanelHandle, VoicePanelProps>(
  function VoicePanel(
    {
      diagramId,
      diagramType,
      isLoading,
      onSilence,
      onMockSubmit,
      onMicStart,
      onMicStop,
      canvasRef,
      onRestored,
      pauseSave,
      resumeSave,
      onError,
      onAddKey,
    },
    ref,
  ) {
    const inputRef = useRef<HTMLInputElement>(null);
    const timelineRef = useRef<VersionTimelineHandle>(null);
    const [mockInput, setMockInput] = useState("");
    const [messages, setMessages] = useState<string[]>([]);
    const [speed, setSpeed] = useState<SpeechSpeed>(() => {
      // react-doctor-disable-next-line react-doctor/no-hydration-branch-on-browser-global -- only rendered after the diagram loads from IndexedDB
      if (typeof window === "undefined") return "normal";
      return (
        (localStorage.getItem("yapdraw-speech-speed") as SpeechSpeed) ??
        "normal"
      );
    });

    useEffect(() => {
      localStorage.setItem("yapdraw-speech-speed", speed);
    }, [speed]);

    useImperativeHandle(ref, () => ({
      focusInput() {
        inputRef.current?.focus();
      },
      navigatePrev() {
        timelineRef.current?.navigatePrev();
      },
      navigateNext() {
        timelineRef.current?.navigateNext();
      },
      async restorePreviewed() {
        const outcome = await timelineRef.current?.restorePreviewed();
        return outcome ?? "not-previewing";
      },
      async drawOverPreview(draw) {
        return (await timelineRef.current?.drawOverPreview(draw)) ?? false;
      },
    }));

    const handleSilence = (transcript: string) => {
      setMessages((prev) => [...prev, transcript]);
      onSilence(transcript);
    };

    const {
      isListening,
      interimTranscript,
      finalTranscript,
      start,
      stop,
      reset,
    } = useDeepgram(
      handleSilence,
      speed,
      diagramType === "system-architecture",
      onError,
      onMicStop,
    );

    const handleToggle = () => {
      if (isListening) {
        stop();
      } else {
        reset();
        onMicStart?.();
        start();
      }
    };

    const submitMock = () => {
      if (!mockInput.trim()) return;
      const text = mockInput.trim();
      setMessages((prev) => [...prev, text]);
      onMockSubmit?.(text);
      setMockInput("");
    };

    return (
      <div className="flex flex-col h-full bg-white text-foreground">
        <VersionTimeline
          ref={timelineRef}
          diagramId={diagramId}
          canvasRef={canvasRef}
          onRestored={onRestored}
          pauseSave={pauseSave}
          resumeSave={resumeSave}
          onError={onError}
        />

        <div className="flex flex-col items-center gap-2 pt-5 pb-3">
          <MicButton isListening={isListening} onClick={handleToggle} />
          <div className="flex flex-col items-center gap-0.5">
            <span className="text-subtle text-xs">
              {isListening
                ? "Listening — pause to generate"
                : isLoading
                  ? "Drawing..."
                  : "Click to start"}
            </span>
            <p className="text-placeholder text-xs">
              Just talk. Your diagram builds itself.
            </p>
          </div>
          <div className="flex items-center gap-1 text-xs mt-1">
            {(["fast", "normal", "slow"] as SpeechSpeed[]).map((s) => (
              <button
                key={s}
                onClick={() => setSpeed(s)}
                className={`px-2 py-0.5 rounded transition-colors ${
                  speed === s
                    ? "bg-primary text-white"
                    : "text-placeholder hover:text-muted"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          <div className="py-3 space-y-2 px-4">
            {messages.length === 0 && !finalTranscript && (
              <div className="hidden lg:contents">
                <p className="text-placeholder text-xs px-1 pb-1">
                  Try an example:
                </p>
                {[
                  {
                    label: "React → Node API → Postgres & Redis",
                    prompt:
                      "React frontend calls a Node API, which reads from Postgres and caches in Redis",
                  },
                  {
                    label: "Form validation flow",
                    prompt:
                      "User submits a form, it gets validated, if valid send a confirmation email, if not show an error",
                  },
                  {
                    label: "Order fulfillment process",
                    prompt:
                      "Customer places an order, warehouse picks and packs it, courier delivers it, customer confirms receipt",
                  },
                ].map(({ label, prompt }) => (
                  <button
                    key={label}
                    disabled={isLoading || isListening}
                    onClick={() => {
                      setMessages((prev) => [...prev, prompt]);
                      onMockSubmit?.(prompt);
                    }}
                    className="w-full text-left text-xs px-3 py-2 rounded-lg bg-surface text-muted hover:bg-primary/5 hover:text-primary transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {messages.map((msg, i) => (
              <p
                // biome-ignore lint/suspicious/noArrayIndexKey: messages repeat and are only ever appended
                key={i} // react-doctor-disable-line react-doctor/no-array-index-as-key
                className="text-foreground text-sm px-1 leading-relaxed whitespace-pre-wrap"
              >
                {msg}
              </p>
            ))}
            {finalTranscript && (
              <p className="text-foreground text-sm px-1 leading-relaxed whitespace-pre-wrap">
                {finalTranscript}
              </p>
            )}
            <InterimIndicator text={interimTranscript} />
          </div>
        </div>

        {onMockSubmit && (
          <div className="px-4 py-2 border-t border-border-subtle flex gap-2">
            <input
              ref={inputRef}
              className="flex-1 text-sm bg-surface border border-border rounded-lg px-3 py-2 text-foreground placeholder-placeholder focus:outline-none focus:ring-2 focus:ring-primary"
              placeholder="Or type a description…"
              aria-label="Diagram description"
              value={mockInput}
              onChange={(e) => setMockInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") submitMock();
              }}
            />
            <button
              onClick={submitMock}
              aria-label="Send"
              className="px-3 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover flex items-center justify-center"
            >
              <IconSend size={15} />
            </button>
          </div>
        )}
        {onAddKey && (
          <p className="px-4 pb-2 text-xs text-subtle text-center">
            Free AI is shared and limited.{" "}
            <button onClick={onAddKey} className="text-primary hover:underline">
              Add your own key
            </button>
          </p>
        )}
      </div>
    );
  },
);

export default VoicePanel;
