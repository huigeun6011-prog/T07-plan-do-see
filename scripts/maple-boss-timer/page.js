import { BossTimer, isCombatMap, isRewardMap, readTimer, REGIONS } from "/boss-timer.js";

const boss = document.querySelector("#boss");
const start = document.querySelector("#start");
const stop = document.querySelector("#stop");
const status = document.querySelector("#status");
const preview = document.querySelector("#preview");
const remaining = document.querySelector("#remaining");
const map = document.querySelector("#map");
const result = document.querySelector("#result");
const samples = document.querySelector("#samples");
const rewardNames = { limbo: "해방된 나무 정상", karing: "빛을 되찾은 사계", hyungseong: "잠든 환상" };
const phases = {
  waiting: "보스 입장을 기다리는 중",
  combat: "전투 측정 중",
  unreadable: "화면 판독 대기 중",
  provisional: "퇴장 타이머 감지 · 보상방 확인 중",
  reward: "보상방에서 퇴장 타이머 확인 중",
  finished: "클리어 확인",
};

function crop(region) {
  const canvas = document.createElement("canvas");
  canvas.width = region.width;
  canvas.height = region.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return () => {
    const xScale = preview.videoWidth / 2560;
    const yScale = preview.videoHeight / 1440;
    context.drawImage(
      preview,
      region.x * xScale, region.y * yScale, region.width * xScale, region.height * yScale,
      0, 0, region.width, region.height,
    );
    return context.getImageData(0, 0, region.width, region.height).data;
  };
}

function stamp(seconds) {
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

const cropTimer = crop(REGIONS.timer);
const cropMap = crop(REGIONS.map);
let calibration;
let active;

function finish(message) {
  const capture = active;
  active = undefined;
  if (capture) {
    if (capture.callback !== undefined) preview.cancelVideoFrameCallback(capture.callback);
    capture.stream.getTracks().forEach((track) => track.stop());
  }
  preview.srcObject = null;
  status.textContent = message;
  start.disabled = false;
  stop.disabled = true;
  boss.disabled = false;
}

function watch(capture) {
  capture.callback = preview.requestVideoFrameCallback((now) => {
    if (active !== capture) return;
    if (now - capture.last >= 1000) {
      capture.last = now;
      const sourceRatio = preview.videoWidth / preview.videoHeight;
      if (Math.abs(sourceRatio - 16 / 9) > 0.015) {
        status.textContent = "화면 비율이 달라요. 메이플이 켜진 16:9 모니터 전체를 공유해 주세요.";
      } else {
        const timer = readTimer(cropTimer(), calibration);
        const mapPixels = cropMap();
        const reward = isRewardMap(mapPixels, calibration, boss.value);
        const combatMap = !reward && timer !== null && isCombatMap(mapPixels, calibration, boss.value);
        capture.tracker.observe({ time: now, remaining: timer, reward, combatMap });
        remaining.textContent = timer === null ? "—" : stamp(timer);
        map.textContent = reward ? rewardNames[boss.value] : "—";
        status.textContent = phases[capture.tracker.phase];
        samples.textContent = String(++capture.count);
        const clear = capture.tracker.result;
        result.textContent = clear ? "약 " + stamp(clear.seconds)
          + (clear.source === "reset" ? " · 전환 확인" : " · 보상방 역산") : "—";
      }
    }
    watch(capture);
  });
}

start.addEventListener("click", async () => {
  start.disabled = true;
  boss.disabled = true;
  status.textContent = "공유 창에서 메이플이 켜진 모니터를 선택하세요.";
  let capture;
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const track = stream.getVideoTracks()[0];
    capture = { stream, tracker: new BossTimer(), last: -Infinity, count: 0 };
    active = capture;
    const surface = track.getSettings().displaySurface;
    if (surface && surface !== "monitor") {
      finish("메이플이 켜진 모니터 전체를 선택해 주세요.");
      return;
    }
    track.addEventListener("ended", () => {
      if (active === capture) finish("화면 공유 종료");
    }, { once: true });
    preview.srcObject = stream;
    remaining.textContent = map.textContent = result.textContent = "—";
    samples.textContent = "0";
    status.textContent = "첫 화면을 기다리는 중";
    stop.disabled = false;
    await preview.play();
    if (active === capture) watch(capture);
  } catch (error) {
    if (capture && active !== capture) return;
    finish(error.name === "NotAllowedError"
      ? "화면 공유가 취소됐어요."
      : "화면 공유를 시작할 수 없어요 (" + error.name + ").");
  }
});
stop.addEventListener("click", () => finish("화면 공유 종료"));

if (!navigator.mediaDevices?.getDisplayMedia || !preview.requestVideoFrameCallback) {
  status.textContent = "이 브라우저는 화면 공유 또는 프레임 확인을 지원하지 않아요.";
} else {
  try {
    const response = await fetch("/calibration.json");
    if (!response.ok) throw new Error("Calibration unavailable");
    calibration = await response.json();
    status.textContent = "공유 대기 중";
    start.disabled = false;
  } catch {
    status.textContent = "인식 기준을 불러오지 못했어요.";
  }
}
