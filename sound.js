// 車輛行駛聲：真實錄音（drive.mp3）頭尾交疊成無縫循環，音量和音高隨車速稍微變化
// 錄音：BigSoundBank #3099「Car interior, 50 km/h」，Joseph Sardin，CC0。取 100.5–123.5 秒
// 必須在使用者按下按鈕時建立，手機瀏覽器才允許發聲。瀏覽器不支援或載入失敗時就沒有聲音，不影響其他功能
const FADE = 2, TRIM = .1;                                  // 交疊秒數；MP3 頭尾有一小段編碼空白要去掉
export function makeDriveSound() {
  const Audio = window.AudioContext ?? window.webkitAudioContext; if (!Audio) return { set() {} };
  const x = new Audio(), out = x.createGain(); out.gain.value = 0; out.connect(x.destination); let tape, rest;
  fetch(new URL('./drive.mp3', import.meta.url)).then(r => { if (!r.ok) throw Error('drive.mp3 ' + r.status); return r.arrayBuffer(); }).then(b => x.decodeAudioData(b)).then(raw => {
    const sr = raw.sampleRate, skip = Math.round(TRIM * sr), f = FADE * sr, n = raw.length - skip * 2 - f, loop = x.createBuffer(raw.numberOfChannels, n, sr);
    for (let c = 0; c < raw.numberOfChannels; c++) {
      const s = raw.getChannelData(c).subarray(skip), d = loop.getChannelData(c); d.set(s.subarray(0, n));
      for (let i = 0; i < f; i++) d[i] = s[i] * Math.sqrt(i / f) + s[n + i] * Math.sqrt(1 - i / f);
    }
    tape = x.createBufferSource(); tape.buffer = loop; tape.loop = true; tape.connect(out); tape.start();
  }).catch(e => console.warn('行駛聲載入失敗', e));
  return {
    // speed：公尺/秒；on：現在要不要出聲（語音說話時傳 false，會很快淡出）
    set(speed, on) {
      const t = x.currentTime, k = Math.min(1, speed / 10); clearTimeout(rest);
      if (on) { if (x.state !== 'running') x.resume(); } else rest = setTimeout(() => x.suspend(), 1500);
      out.gain.setTargetAtTime(on ? .35 + .85 * k : 0, t, on ? .4 : .05); tape?.playbackRate.setTargetAtTime(.86 + .14 * k, t, .5);
    },
  };
}
