const preview = document.querySelector("#preview");
const emptyPreview = document.querySelector("#emptyPreview");
const startButton = document.querySelector("#startButton");
const stopButton = document.querySelector("#stopButton");
const connectionStatus = document.querySelector("#connectionStatus");
const liveStatus = document.querySelector("#liveStatus");
const viewerCount = document.querySelector("#viewerCount");
const hint = document.querySelector("#hint");

const streamName = getStreamName();
const whipUrl = `/srs/whip?app=live&stream=${encodeURIComponent(streamName)}`;

let captureStream;
let peer;
let resourceUrl = "";

connectionStatus.textContent = "SRS WHIP";
viewerCount.textContent = "-";
hint.textContent = `当前房间：${streamName}`;

startButton.addEventListener("click", startBroadcast);
stopButton.addEventListener("click", stopBroadcast);

async function startBroadcast() {
  startButton.disabled = true;
  hint.textContent = "正在请求屏幕共享权限";

  try {
    captureStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: 30,
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    });

    preview.srcObject = captureStream;
    emptyPreview.hidden = true;
    liveStatus.textContent = "协商中";
    hint.textContent = "正在推流到 SRS";

    peer = new RTCPeerConnection({ iceServers: [] });
    for (const track of captureStream.getTracks()) {
      peer.addTrack(track, captureStream);
    }

    peer.addEventListener("connectionstatechange", () => {
      if (peer.connectionState === "connected") {
        liveStatus.textContent = "直播中";
        hint.textContent = "已通过 SRS WHIP 推流";
      }
      if (["failed", "disconnected"].includes(peer.connectionState)) {
        liveStatus.textContent = "连接异常";
        hint.textContent = `WebRTC 状态：${peer.connectionState}`;
      }
    });

    captureStream.getVideoTracks()[0]?.addEventListener("ended", stopBroadcast);

    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await waitForIceGatheringComplete(peer);

    const response = await fetch(whipUrl, {
      method: "POST",
      headers: { "content-type": "application/sdp" },
      body: peer.localDescription.sdp
    });

    if (!response.ok) {
      throw new Error(`SRS WHIP 返回 ${response.status}`);
    }

    resourceUrl = response.headers.get("location") || "";
    const answer = await response.text();
    await peer.setRemoteDescription({ type: "answer", sdp: answer });

    liveStatus.textContent = "直播中";
    stopButton.disabled = false;
    hint.textContent = `已推流到 SRS：/watch/${streamName}`;
  } catch (error) {
    hint.textContent = error?.message || "无法启动 SRS 推流";
    stopBroadcast();
  }
}

async function stopBroadcast() {
  startButton.disabled = false;
  stopButton.disabled = true;

  if (resourceUrl) {
    fetch(resourceUrl, { method: "DELETE" }).catch(() => {});
    resourceUrl = "";
  }

  if (peer) {
    peer.close();
    peer = null;
  }

  for (const track of captureStream?.getTracks() || []) {
    track.stop();
  }

  captureStream = null;
  preview.srcObject = null;
  emptyPreview.hidden = false;
  liveStatus.textContent = "未开始";
}

function waitForIceGatheringComplete(rtcPeer) {
  if (rtcPeer.iceGatheringState === "complete") {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timeout = window.setTimeout(done, 1600);
    rtcPeer.addEventListener("icegatheringstatechange", () => {
      if (rtcPeer.iceGatheringState === "complete") {
        done();
      }
    });

    function done() {
      window.clearTimeout(timeout);
      resolve();
    }
  });
}

function getStreamName() {
  const pathMatch = location.pathname.match(/^\/broadcast\/([^/]+)/);
  const queryValue = new URLSearchParams(location.search).get("stream");
  return sanitizeStreamName(pathMatch?.[1] || queryValue || "desktop");
}

function sanitizeStreamName(value) {
  return decodeURIComponent(value).replace(/[^\w-]/g, "").slice(0, 64) || "desktop";
}
