(() => {
  "use strict";

  const SAMPLE_RATE = 44100;
  const STEP_DURATION_SEC = 0.5;
  const TOTAL_STEPS = 12;
  const LOOP_DURATION_MS = 60 * 1000; // 1分間ループ

  // DOM要素
  const frequencyInput = document.getElementById("frequency");
  const chipButtons = document.querySelectorAll(".chip-btn");
  const toggleButtons = Array.from(document.querySelectorAll(".toggle-btn"));
  const btnAllOn = document.getElementById("btn-all-on");
  const btnAllOff = document.getElementById("btn-all-off");
  const btnRandom = document.getElementById("btn-random");
  const mp3FileInput = document.getElementById("mp3file");
  const clearFileBtn = document.getElementById("clear-file-btn");
  const fileInfo = document.getElementById("file-info");
  const mixRatioInput = document.getElementById("mix-ratio");
  const mixRatioValue = document.getElementById("mix-ratio-value");
  const bgRatioValue = document.getElementById("bg-ratio-value");
  const generateBtn = document.getElementById("generate-btn");
  const statusMsg = document.getElementById("status-msg");
  const audioPlayer = document.getElementById("audio-player");
  const modeInfiniteBtn = document.getElementById("mode-infinite-btn");
  const mode1MinBtn = document.getElementById("mode-1min-btn");
  const timerLabel = document.getElementById("timer-label");
  const timerValue = document.getElementById("timer-value");
  const progressTrack = document.getElementById("progress-track");
  const timerProgress = document.getElementById("timer-progress");
  const loopPlayBtn = document.getElementById("loop-play-btn");
  const loopStopBtn = document.getElementById("loop-stop-btn");
  const downloadBtn = document.getElementById("download-btn");

  // 状態管理
  let currentBlobUrl = null;
  let audioCtx = null;

  // ループ再生状態 ("infinite" | "1min")
  const loopState = {
    mode: "infinite",
    active: false,
    paused: false,
    elapsedMs: 0,
    remainingMs: LOOP_DURATION_MS,
    lastTickTime: 0,
    intervalId: null,
  };

  function getAudioContext() {
    if (!audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function setStatus(message, type = "") {
    statusMsg.textContent = message;
    statusMsg.className = "status-msg" + (type ? ` ${type}` : "");
  }

  function setButtonState(btn, isOn) {
    btn.classList.toggle("active", isOn);
    btn.setAttribute("aria-pressed", String(isOn));
  }

  function getPatternBits() {
    // ステップ1〜3はストップビット（常に0）、4〜12はトグル状態
    const bits = [0, 0, 0];
    for (const btn of toggleButtons) {
      bits.push(btn.classList.contains("active") ? 1 : 0);
    }
    return bits;
  }

  // 周波数プリセット
  chipButtons.forEach((chip) => {
    chip.addEventListener("click", () => {
      frequencyInput.value = chip.dataset.freq;
    });
  });

  // パターンボタン操作
  toggleButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = !btn.classList.contains("active");
      setButtonState(btn, next);
    });
  });

  btnAllOn.addEventListener("click", () => {
    toggleButtons.forEach((btn) => setButtonState(btn, true));
  });

  btnAllOff.addEventListener("click", () => {
    toggleButtons.forEach((btn) => setButtonState(btn, false));
  });

  btnRandom.addEventListener("click", () => {
    let anyOn = false;
    toggleButtons.forEach((btn) => {
      const on = Math.random() < 0.5;
      if (on) anyOn = true;
      setButtonState(btn, on);
    });
    // 全てOFFになった場合はランダムに1つONにする
    if (!anyOn && toggleButtons.length > 0) {
      const idx = Math.floor(Math.random() * toggleButtons.length);
      setButtonState(toggleButtons[idx], true);
    }
  });

  // ファイル選択表示
  mp3FileInput.addEventListener("change", () => {
    const file = mp3FileInput.files && mp3FileInput.files[0];
    if (file) {
      fileInfo.textContent = `選択中: ${file.name}`;
      clearFileBtn.classList.remove("hidden");
    } else {
      fileInfo.textContent =
        "背景音を選択しない場合は、6秒間の基本パターンのみ生成します。";
      clearFileBtn.classList.add("hidden");
    }
  });

  clearFileBtn.addEventListener("click", () => {
    mp3FileInput.value = "";
    fileInfo.textContent =
      "背景音を選択しない場合は、6秒間の基本パターンのみ生成します。";
    clearFileBtn.classList.add("hidden");
  });

  // スライダー更新
  mixRatioInput.addEventListener("input", () => {
    const val = Number(mixRatioInput.value);
    mixRatioValue.textContent = String(val);
    bgRatioValue.textContent = String(100 - val);
  });

  // 基本パターン波形（Float32Array、6秒分）を生成
  // 倍音（歪み・クリックノイズ）を抑えるため、ヘッドルームを確保した振幅と
  // ON/OFF境界へのコサインフェードを適用した純音（単一正弦波）を生成する
  const PURE_TONE_AMPLITUDE = 0.4; // 約 -8 dBFS（DAC・スピーカー歪み防止）
  const FADE_DURATION_SEC = 0.005; // 5ms コサインフェード（クリック・高調波防止）

  function generateBasePattern(frequency, bits, sampleRate) {
    const samplesPerStep = Math.floor(sampleRate * STEP_DURATION_SEC);
    const totalSamples = samplesPerStep * TOTAL_STEPS;
    const output = new Float32Array(totalSamples);
    const twoPiF = 2 * Math.PI * frequency;
    const fadeSamples = Math.min(
      Math.floor(sampleRate * FADE_DURATION_SEC),
      Math.floor(samplesPerStep / 4)
    );

    for (let step = 0; step < TOTAL_STEPS; step++) {
      if (bits[step] === 1) {
        const start = step * samplesPerStep;
        const prevBit = step > 0 ? bits[step - 1] : 0;
        const nextBit = step < TOTAL_STEPS - 1 ? bits[step + 1] : 0;
        const needFadeIn = prevBit === 0;
        const needFadeOut = nextBit === 0;

        for (let i = 0; i < samplesPerStep; i++) {
          let env = 1.0;
          if (needFadeIn && i < fadeSamples) {
            env *= 0.5 * (1 - Math.cos((Math.PI * i) / fadeSamples));
          }
          if (needFadeOut && i >= samplesPerStep - fadeSamples) {
            const rem = samplesPerStep - 1 - i;
            env *= 0.5 * (1 - Math.cos((Math.PI * rem) / fadeSamples));
          }
          const t = (start + i) / sampleRate;
          output[start + i] = Math.sin(twoPiF * t) * PURE_TONE_AMPLITUDE * env;
        }
      }
    }
    return output;
  }

  // AudioBuffer をモノラル Float32Array に変換
  function audioBufferToMono(audioBuffer) {
    const numChannels = audioBuffer.numberOfChannels;
    const length = audioBuffer.length;
    if (numChannels === 1) {
      return new Float32Array(audioBuffer.getChannelData(0));
    }
    const mono = new Float32Array(length);
    for (let ch = 0; ch < numChannels; ch++) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += data[i] / numChannels;
      }
    }
    return mono;
  }

  // Float32Array（モノラル）を16bit PCM WAV Blobへエンコード
  function encodeWav(samples, sampleRate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);

    function writeString(offset, str) {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    }

    writeString(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // byte rate
    view.setUint16(32, 2, true); // block align
    view.setUint16(34, 16, true); // bits per sample
    writeString(36, "data");
    view.setUint32(40, samples.length * 2, true);

    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      const int16 = Math.round(clamped * 0x7fff);
      view.setInt16(offset, int16, true);
      offset += 2;
    }

    return new Blob([buffer], { type: "audio/wav" });
  }

  // タイマー表示更新
  function formatTime(ms, ceil = false) {
    const clamped = Math.max(0, ms);
    const totalSec = ceil ? Math.ceil(clamped / 1000) : Math.floor(clamped / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }

  function updateLoopUI() {
    const isInfinite = loopState.mode === "infinite";
    modeInfiniteBtn.classList.toggle("active", isInfinite);
    modeInfiniteBtn.setAttribute("aria-selected", String(isInfinite));
    mode1MinBtn.classList.toggle("active", !isInfinite);
    mode1MinBtn.setAttribute("aria-selected", String(!isInfinite));

    if (isInfinite) {
      timerLabel.textContent = "ループ再生 経過時間";
      timerValue.textContent = formatTime(loopState.elapsedMs, false);
      progressTrack.classList.add("hidden");
    } else {
      timerLabel.textContent = "1分間ループ 残り時間";
      timerValue.textContent = formatTime(loopState.remainingMs, true);
      progressTrack.classList.remove("hidden");
      const elapsedRatio =
        ((LOOP_DURATION_MS - loopState.remainingMs) / LOOP_DURATION_MS) * 100;
      timerProgress.style.width = `${Math.max(0, Math.min(100, elapsedRatio))}%`;
    }

    if (loopState.active && !loopState.paused) {
      loopPlayBtn.textContent = "一時停止";
      loopPlayBtn.classList.add("running");
    } else if (loopState.active && loopState.paused) {
      loopPlayBtn.textContent = isInfinite ? "ループ再開" : "1分間ループ再開";
      loopPlayBtn.classList.remove("running");
    } else {
      loopPlayBtn.textContent = isInfinite ? "ループ再生" : "1分間ループ再生";
      loopPlayBtn.classList.remove("running");
    }
  }

  function clearLoopInterval() {
    if (loopState.intervalId !== null) {
      clearInterval(loopState.intervalId);
      loopState.intervalId = null;
    }
  }

  function stopLoop(resetAudio = true) {
    clearLoopInterval();
    loopState.active = false;
    loopState.paused = false;
    loopState.elapsedMs = 0;
    loopState.remainingMs = LOOP_DURATION_MS;
    if (resetAudio) {
      audioPlayer.pause();
      audioPlayer.currentTime = 0;
    }
    updateLoopUI();
  }

  function setLoopMode(mode) {
    if (loopState.mode === mode) return;
    stopLoop(true);
    loopState.mode = mode;
    updateLoopUI();
  }

  modeInfiniteBtn.addEventListener("click", () => setLoopMode("infinite"));
  mode1MinBtn.addEventListener("click", () => setLoopMode("1min"));

  function startLoopInterval() {
    clearLoopInterval();
    loopState.lastTickTime = Date.now();
    loopState.intervalId = setInterval(() => {
      const now = Date.now();
      const delta = now - loopState.lastTickTime;
      loopState.lastTickTime = now;

      if (!audioPlayer.paused) {
        if (loopState.mode === "infinite") {
          loopState.elapsedMs += delta;
        } else {
          loopState.remainingMs -= delta;
          if (loopState.remainingMs <= 0) {
            loopState.remainingMs = 0;
            updateLoopUI();
            clearLoopInterval();
            loopState.active = false;
            loopState.paused = false;
            audioPlayer.pause();
            audioPlayer.currentTime = 0;
            updateLoopUI();
            setStatus("1分間ループ再生が完了しました。", "success");
            return;
          }
        }
      }

      updateLoopUI();
    }, 100);
  }

  function toggleLoopPlay() {
    if (!currentBlobUrl) return;

    // 動作中なら一時停止
    if (loopState.active && !loopState.paused) {
      clearLoopInterval();
      loopState.paused = true;
      audioPlayer.pause();
      updateLoopUI();
      setStatus("ループ再生を一時停止しました。");
      return;
    }

    if (!loopState.active) {
      loopState.elapsedMs = 0;
      loopState.remainingMs = LOOP_DURATION_MS;
      audioPlayer.currentTime = 0;
    }

    loopState.active = true;
    loopState.paused = false;
    audioPlayer.loop = true;

    audioPlayer
      .play()
      .then(() => {
        if (loopState.mode === "infinite") {
          setStatus("停止ボタンを押すまでループ再生します。", "success");
        } else {
          setStatus("1分間ループ再生中です（60秒後に自動停止します）。", "success");
        }
      })
      .catch(() => {
        setStatus("再生を開始できませんでした。プレーヤーの再生ボタンを押してください。", "error");
      });

    startLoopInterval();
    updateLoopUI();
  }

  loopPlayBtn.addEventListener("click", toggleLoopPlay);

  loopStopBtn.addEventListener("click", () => {
    stopLoop(true);
    setStatus("再生を停止・リセットしました。");
  });

  // プレーヤー側で手動一時停止・再開された場合もタイマーを同期
  audioPlayer.addEventListener("pause", () => {
    if (loopState.active && !loopState.paused) {
      clearLoopInterval();
      loopState.paused = true;
      updateLoopUI();
    }
  });

  audioPlayer.addEventListener("play", () => {
    if (!currentBlobUrl) return;
    if (!loopState.active) {
      loopState.active = true;
      loopState.paused = false;
      loopState.elapsedMs = 0;
      loopState.remainingMs = LOOP_DURATION_MS;
      audioPlayer.loop = true;
      startLoopInterval();
      updateLoopUI();
    } else if (loopState.paused) {
      loopState.paused = false;
      startLoopInterval();
      updateLoopUI();
    }
  });

  // 生成処理
  generateBtn.addEventListener("click", async () => {
    const freq = Number(frequencyInput.value);
    if (!Number.isFinite(freq) || freq < 1 || freq > 20000) {
      setStatus("周波数は 1〜20000 Hz の範囲で入力してください。", "error");
      frequencyInput.focus();
      return;
    }

    const bits = getPatternBits();
    const hasOnBit = bits.slice(3).some((b) => b === 1);
    if (!hasOnBit) {
      setStatus("パターン 4〜12 のいずれかを1つ以上ONにしてください。", "error");
      return;
    }

    generateBtn.disabled = true;
    stopLoop(true);
    setStatus("音声を生成しています...");

    try {
      const file = mp3FileInput.files && mp3FileInput.files[0];
      let finalSamples;
      let outputSampleRate = SAMPLE_RATE;

      if (file) {
        const ctx = getAudioContext();
        const arrayBuffer = await file.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
        outputSampleRate = decoded.sampleRate;

        const bgMono = audioBufferToMono(decoded);
        const basePattern = generateBasePattern(freq, bits, outputSampleRate);
        const mixRatio = Number(mixRatioInput.value) / 100;
        const bgRatio = 1 - mixRatio;

        finalSamples = new Float32Array(bgMono.length);
        for (let i = 0; i < bgMono.length; i++) {
          const p = basePattern[i % basePattern.length];
          finalSamples[i] = p * mixRatio + bgMono[i] * bgRatio;
        }
      } else {
        finalSamples = generateBasePattern(freq, bits, outputSampleRate);
      }

      const wavBlob = encodeWav(finalSamples, outputSampleRate);

      if (currentBlobUrl) {
        URL.revokeObjectURL(currentBlobUrl);
      }
      currentBlobUrl = URL.createObjectURL(wavBlob);

      audioPlayer.src = currentBlobUrl;
      audioPlayer.loop = true;

      // ダウンロードリンク更新
      const patternStr = bits.slice(3).join("");
      downloadBtn.href = currentBlobUrl;
      downloadBtn.download = `damyan_${Math.round(freq)}Hz_${patternStr}.wav`;
      downloadBtn.classList.remove("disabled");
      downloadBtn.removeAttribute("aria-disabled");

      loopPlayBtn.disabled = false;
      loopStopBtn.disabled = false;

      // 自動再生（モバイル等でブロックされた場合は案内表示）
      try {
        await audioPlayer.play();
        const durationSec = (finalSamples.length / outputSampleRate).toFixed(1);
        const modeText =
          loopState.mode === "infinite"
            ? "停止するまでループ再生します。"
            : "1分間ループ再生中です。";
        setStatus(
          `生成しました（${Math.round(freq)}Hz / ${durationSec}秒）。${modeText}`,
          "success"
        );
      } catch {
        setStatus(
          "生成しました。「ループ再生」またはプレーヤーの再生ボタンを押してください。",
          "success"
        );
      }
    } catch (err) {
      console.error(err);
      setStatus(
        "音声の生成に失敗しました。MP3ファイルが破損しているか非対応の形式の可能性があります。",
        "error"
      );
    } finally {
      generateBtn.disabled = false;
    }
  });

  // 初期表示
  updateLoopUI();
})();
