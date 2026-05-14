const player = document.querySelector("#player");
const fallbackPlayer = document.querySelector("#fallbackPlayer");
const emptyPlayer = document.querySelector("#emptyPlayer");
const reconnectButton = document.querySelector("#reconnectButton");
const connectionStatus = document.querySelector("#connectionStatus");
const liveStatus = document.querySelector("#liveStatus");
const viewerCount = document.querySelector("#viewerCount");
const codecStatus = document.querySelector("#codecStatus");

const streamName = getStreamName();
const whepUrl = `/srs/whep?app=live&stream=${encodeURIComponent(streamName)}`;

let peer;
let resourceUrl = "";

connectionStatus.textContent = "SRS WHEP";
viewerCount.textContent = "-";
codecStatus.textContent = "WebRTC";
player.muted = true;
fallbackPlayer.hidden = true;

reconnectButton.addEventListener("click", play);
play();

async function play() {
  cleanupPlayback();
  connectionStatus.textContent = "连接中";
  liveStatus.textContent = "协商中";

  try {
    peer = new RTCPeerConnection({ iceServers: [] });
    peer.addTransceiver("video", { direction: "recvonly" });

    peer.addEventListener("track", (event) => {
      const [stream] = event.streams;
      if (!stream) return;
      player.srcObject = stream;
      player.hidden = false;
      emptyPlayer.hidden = true;
      liveStatus.textContent = "直播中";
      player.play().catch(() => {
        liveStatus.textContent = "点击播放";
      });
    });

    peer.addEventListener("connectionstatechange", () => {
      if (peer.connectionState === "connected") {
        connectionStatus.textContent = "已连接";
        liveStatus.textContent = "直播中";
      }
      if (["failed", "disconnected"].includes(peer.connectionState)) {
        connectionStatus.textContent = "连接异常";
        liveStatus.textContent = `WebRTC ${peer.connectionState}`;
      }
    });

    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await waitForIceGatheringComplete(peer);

    const response = await fetch(whepUrl, {
      method: "POST",
      headers: { "content-type": "application/sdp" },
      body: peer.localDescription.sdp
    });

    if (!response.ok) {
      throw new Error(`SRS WHEP 返回 ${response.status}`);
    }

    resourceUrl = response.headers.get("location") || "";
    const answer = await response.text();
    await peer.setRemoteDescription({ type: "answer", sdp: answer });
    connectionStatus.textContent = "已连接";
    liveStatus.textContent = "等待媒体流";
  } catch (error) {
    connectionStatus.textContent = "连接失败";
    liveStatus.textContent = error?.message || "播放失败";
    emptyPlayer.hidden = false;
  }
}

function cleanupPlayback() {
  if (resourceUrl) {
    fetch(resourceUrl, { method: "DELETE" }).catch(() => {});
    resourceUrl = "";
  }

  if (peer) {
    peer.close();
    peer = null;
  }

  player.srcObject = null;
  player.hidden = false;
  fallbackPlayer.hidden = true;
  emptyPlayer.hidden = false;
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
  const pathMatch = location.pathname.match(/^\/watch\/([^/]+)/);
  const queryValue = new URLSearchParams(location.search).get("stream");
  return sanitizeStreamName(pathMatch?.[1] || queryValue || "desktop");
}

function sanitizeStreamName(value) {
  return decodeURIComponent(value).replace(/[^\w-]/g, "").slice(0, 64) || "desktop";
}
