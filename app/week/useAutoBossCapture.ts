"use client";

import { useEffect, useRef, useState } from "react";
import { BOSS_CAPTURE_REGIONS, BossScreenTracker, readBossScreen, WILL_REWARD_SIZE, type ScreenRecognition } from "../../lib/ui/auto-boss-screen";
import type { BossMeasurement } from "../../lib/ui/auto-boss-measurement";

const SAMPLE_MS = 1000;

type CaptureStatus = "off" | "connecting" | "watching" | "obscured" | "error";
type Capture = { cleanup?: () => void };

function createCrop(
  video: HTMLVideoElement,
  region: typeof BOSS_CAPTURE_REGIONS[keyof typeof BOSS_CAPTURE_REGIONS],
  size: { width: number; height: number } = region,
) {
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Capture canvas unavailable");
  if (size !== region) context.imageSmoothingQuality = "high";
  return () => {
    const sx = video.videoWidth / 2560;
    const sy = video.videoHeight / 1440;
    context.drawImage(video, region.x * sx, region.y * sy, region.width * sx, region.height * sy,
      0, 0, size.width, size.height);
    return context.getImageData(0, 0, size.width, size.height).data;
  };
}

export function useAutoBossCapture(
  enabled: boolean,
  onMeasurement: (result: BossMeasurement) => void,
  onDiscard: (id: string) => void,
) {
  const [status, setStatus] = useState<CaptureStatus>("off");
  const [message, setMessage] = useState<string>();
  const [recognition, setRecognition] = useState<ScreenRecognition>();
  const active = useRef<Capture | null>(null);
  const receive = useRef({ onMeasurement, onDiscard });
  receive.current = { onMeasurement, onDiscard };

  useEffect(() => {
    if (!enabled) {
      setStatus("off");
      setMessage(undefined);
      setRecognition(undefined);
    }
    return () => {
      const capture = active.current;
      active.current = null;
      capture?.cleanup?.();
    };
  }, [enabled]);

  const finish = (status: CaptureStatus = "off", reason?: string) => {
    const capture = active.current;
    active.current = null;
    capture?.cleanup?.();
    setStatus(status);
    setMessage(reason);
    setRecognition(undefined);
  };

  async function toggle() {
    if (active.current) {
      finish();
      return;
    }
    if (!enabled) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      finish("error", "이 브라우저에서는 화면을 공유할 수 없습니다");
      return;
    }
    const capture: Capture = {};
    active.current = capture;
    setStatus("connecting");
    setMessage(undefined);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "monitor" }, audio: false });
      if (active.current !== capture) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      const track = stream.getVideoTracks()[0];
      let interval: ReturnType<typeof setInterval> | undefined;
      const ended = () => {
        if (active.current === capture) finish();
      };
      capture.cleanup = () => {
        clearInterval(interval);
        track?.removeEventListener("ended", ended);
        stream.getTracks().forEach((entry) => entry.stop());
        video.srcObject = null;
      };
      if (!track || track.readyState !== "live") throw new Error("Capture track unavailable");
      const surface = track.getSettings().displaySurface;
      if (surface && surface !== "monitor") {
        finish("error", "메이플이 있는 모니터 전체를 선택해 주세요");
        return;
      }
      track.addEventListener("ended", ended, { once: true });
      video.srcObject = stream;
      await video.play();
      if (active.current !== capture) return;

      const tracker = new BossScreenTracker();
      const timer = createCrop(video, BOSS_CAPTURE_REGIONS.timer);
      const map = createCrop(video, BOSS_CAPTURE_REGIONS.map);
      const practice = createCrop(video, BOSS_CAPTURE_REGIONS.practice);
      const willReward = createCrop(video, BOSS_CAPTURE_REGIONS.willReward, WILL_REWARD_SIZE);
      const sample = () => {
        if (active.current !== capture) return;
        const now = performance.timeOrigin + performance.now();
        if (track.muted || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) {
          tracker.observe({ time: now, remaining: null });
          setStatus("obscured");
          setRecognition(undefined);
          return;
        }
        if (Math.abs(video.videoWidth / video.videoHeight - 16 / 9) > 0.015) {
          setStatus("obscured");
          setRecognition(undefined);
          setMessage("메이플이 있는 16:9 화면을 공유해 주세요");
          return;
        }

        try {
          const result = tracker.observe(readBossScreen(now, timer(), map(), practice, willReward));
          setStatus(result.obscured ? "obscured" : "watching");
          setMessage(undefined);
          setRecognition(result.recognition);
          if (result.discard) receive.current.onDiscard(result.discard);
          if (result.measurement) receive.current.onMeasurement(result.measurement);
        } catch {
          finish("error", "공유 화면을 읽을 수 없습니다");
        }
      };
      setStatus("watching");
      interval = setInterval(sample, SAMPLE_MS);
      sample();
    } catch (error) {
      if (active.current !== capture) return;
      if (error instanceof DOMException && error.name === "NotAllowedError") finish();
      else finish("error", "화면 공유를 시작할 수 없습니다");
    }
  }

  return { status, message, recognition, toggle: () => { void toggle(); } };
}
