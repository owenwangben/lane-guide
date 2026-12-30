// 車輛行駛聲：用 WebAudio 即時合成，沒有音檔。引擎低鳴（鋸齒波）加上輪胎滾動聲（濾過的雜訊），隨車速變化
// 必須在使用者按下按鈕時建立，手機瀏覽器才允許發聲。瀏覽器不支援時什麼都不做
export function makeDriveSound() {
  const Audio = window.AudioContext ?? window.webkitAudioContext; if (!Audio) return { set() {} };
  const x = new Audio(), out = x.createGain(), node = (type, props, to) => { const n = x['create' + type](); for (const [k, v] of Object.entries(props)) n[k] instanceof AudioParam ? n[k].value = v : n[k] = v; n.connect(to); return n; };
  out.gain.value = 0; out.connect(x.destination);
  const noise = x.createBuffer(1, x.sampleRate * 3, x.sampleRate), d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const road = node('Gain', { gain: 0 }, out), roadTone = node('BiquadFilter', { type: 'lowpass', frequency: 300, Q: .3 }, node('BiquadFilter', { type: 'highpass', frequency: 90 }, road));
  const engine = node('Gain', { gain: .16 }, out), engineTone = node('BiquadFilter', { type: 'lowpass', frequency: 260, Q: .8 }, engine);
  const cylinders = [[1, 0], [1, 9], [2, -6]].map(([k, detune]) => [k, node('Oscillator', { type: 'sawtooth', detune }, engineTone)]);
  node('BufferSource', { buffer: noise, loop: true }, roadTone).start(); for (const [, o] of cylinders) o.start();
  let rest;
  return {
    // speed：公尺/秒；on：現在要不要出聲（語音說話時傳 false，會很快淡出）
    set(speed, on) {
      const t = x.currentTime, to = (p, v, k = .25) => p.setTargetAtTime(v, t, k); clearTimeout(rest);
      if (on) { if (x.state !== 'running') x.resume(); } else rest = setTimeout(() => x.suspend(), 1500);
      to(out.gain, on ? .5 : 0, on ? .4 : .05); to(road.gain, .03 + speed * .034); to(roadTone.frequency, 260 + speed * 62); to(engineTone.frequency, 240 + speed * 26);
      for (const [k, o] of cylinders) to(o.frequency, (30 + speed * 3.4) * k);
    },
  };
}
