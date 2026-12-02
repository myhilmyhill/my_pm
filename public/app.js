import {
  AwtEvent,
  LocalRankingStore,
  PMT4_STAGE_TITLES,
  PlaySessionGuard,
  SoundManager,
  createRuntime,
  domKeyToJavaKey,
} from './runtime/awt.js';
import { loadJarApplet } from './runtime/jar-jvm.js';

const GAME_CATALOG = {
  pm2: {
    id: 'pm2',
    title: 'プチミリー２',
    jarUrl: './jars/mini2.jar',
    desc: 'マウスを使って全7つのガンシューティング風ミニゲームをクリアする2000年公開のJavaアプレット作品（原作：LaTache）。無改変の mini2.jar をブラウザ上で直接実行します。',
    pills: ['mini2.jar 無改変', '2000/10/24', '320×320', 'マウス操作'],
    forceLowerAlpha: false,
    controls: [
      '<strong>マウス移動</strong>：照準・カーソル移動',
      '<strong>左 / 右クリック</strong>：射撃・決定（右クリックメニュー無効）',
      '<strong>矢印キー / Z / X / Space</strong>：一部メニュー・操作に対応',
    ],
  },
  pm3: {
    id: 'pm3',
    title: 'プチミリー３',
    jarUrl: './jars/final2.jar',
    desc: '全8種のゲームに挑戦するプチミリーシリーズ第3作（原作：LaTache / Magin）。無改変の final2.jar をブラウザ上で直接実行します。',
    pills: ['final2.jar 無改変', '2000/05/05', '320×320', 'マウス操作'],
    forceLowerAlpha: false,
    controls: [
      '<strong>マウス移動</strong>：照準・カーソル移動',
      '<strong>左 / 右クリック</strong>：射撃・決定（右クリックメニュー無効）',
      '<strong>矢印キー / Z / X / Space</strong>：補助キー操作',
    ],
  },
  pmt4: {
    id: 'pmt4',
    title: 'Petit MIRRY type 4',
    jarUrl: './jars/petit4.jar',
    desc: 'ターゲットに表示されたアルファベットをキーボードで撃ち抜くタイピングアクション（全10ステージ、原作：LaTache / Magin）。無改変の petit4.jar をブラウザ上で直接実行します。',
    pills: ['petit4.jar 無改変', '2000/09/12 Ver2.0', '320×320', 'キーボード操作'],
    forceLowerAlpha: true,
    controls: [
      '<strong>A〜Z キー</strong>：同じ文字のターゲットを撃つ（日本語IMEオン時でも物理キーから自動入力対応）',
      '<strong>矢印キー / Enter / Space</strong>：メニュー選択・決定',
      '<strong>クリック</strong>：キャンバスにキーボードフォーカスを合わせる',
    ],
  },
};

const canvas = document.getElementById('game-canvas');
const screenBezel = canvas.closest('.screen-bezel');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingText = document.getElementById('loading-text');
const loadingBar = document.getElementById('loading-bar');
const statusGameName = document.getElementById('status-game-name');
const statusHint = document.getElementById('status-hint');

const infoTitle = document.getElementById('info-title');
const infoDesc = document.getElementById('info-desc');
const infoPills = document.getElementById('info-pills');
const infoControls = document.getElementById('info-controls');

const muteBtn = document.getElementById('mute-btn');
const volumeSlider = document.getElementById('volume-slider');
const restartBtn = document.getElementById('restart-btn');
const rankingBtn = document.getElementById('ranking-btn');
const rankingModeBadge = document.getElementById('ranking-mode-badge');
const modalModeBadge = document.getElementById('modal-mode-badge');
const scaleControls = document.getElementById('scale-controls');
const tabButtons = Array.from(document.querySelectorAll('.tab-btn'));

const rankingModal = document.getElementById('ranking-modal');
const rankingSubtabs = document.getElementById('ranking-subtabs');
const rankingBody = document.getElementById('ranking-body');
const rankingClose = document.getElementById('ranking-close');
const rankingOk = document.getElementById('ranking-ok');
const rankingReset = document.getElementById('ranking-reset');
const rankingRefresh = document.getElementById('ranking-refresh');
const toastEl = document.getElementById('toast');

const soundManager = new SoundManager();
const jarCache = new Map();

let currentGameId = 'pm2';
let currentRt = null;
let currentApplet = null;
let isPointerDown = false;
let activeButtons = 0;
let suppressWindowContextMenu = false;
let clearContextMenuTimer = null;
let launchToken = 0;
let toastTimer = null;

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 3200);
}

function updateBackendBadges() {
  const isServer = LocalRankingStore.serverAvailable;
  const text = isServer ? '● サーバー保存' : '● ローカル保存';
  const cls = isServer ? 'mode-badge server' : 'mode-badge local';
  rankingModeBadge.textContent = text;
  rankingModeBadge.className = cls;
  modalModeBadge.textContent = text;
  modalModeBadge.className = cls;
  rankingReset.classList.toggle('hidden', !LocalRankingStore.resetAllowed);
}

function updateInfoPanel(meta) {
  infoTitle.textContent = meta.title;
  infoDesc.textContent = meta.desc;
  statusGameName.textContent = meta.title;
  infoPills.innerHTML = meta.pills.map((p) => `<span class="pill">${p}</span>`).join('');
  infoControls.innerHTML = meta.controls.map((c) => `<li>${c}</li>`).join('');
}

function syncAppletRankings(gameId, applet) {
  if (!applet) return;
  const snap = LocalRankingStore.getAllSnapshot();
  if (gameId === 'pm2' && applet.f_rank) {
    const r = applet.f_rank;
    const list = snap.pm2 || [];
    const n = Math.min(list.length, r.f_name ? r.f_name.length : 0);
    for (let i = 0; i < n; i++) {
      r.f_name[i] = list[i].name;
      r.f_score[i] = list[i].score | 0;
      r.f_stage[i] = list[i].stage | 0;
    }
  } else if (gameId === 'pm3' && applet.f_rank) {
    const r = applet.f_rank;
    const m1 = snap.pm3_mod1 || [];
    const m2 = snap.pm3_mod2 || [];
    if (r.f_name && r.f_name[0]) {
      const n1 = Math.min(m1.length, r.f_name[0].length);
      for (let i = 0; i < n1; i++) {
        r.f_name[0][i] = m1[i].name;
        r.f_score[0][i] = m1[i].score | 0;
        r.f_stage[0][i] = m1[i].stage | 0;
      }
    }
    if (r.f_name && r.f_name[1]) {
      const n2 = Math.min(m2.length, r.f_name[1].length);
      for (let i = 0; i < n2; i++) {
        r.f_name[1][i] = m2[i].name;
        r.f_score[1][i] = m2[i].score | 0;
        r.f_stage[1][i] = m2[i].stage | 0;
      }
    }
  } else if (gameId === 'pmt4' && applet.f_ranking) {
    const r = applet.f_ranking;
    const list = snap.pmt4_total || [];
    const n = Math.min(list.length, r.f_name ? r.f_name.length : 0);
    for (let i = 0; i < n; i++) {
      r.f_name[i] = list[i].name;
      r.f_score[i] = list[i].score | 0;
      r.f_stage[i] = list[i].stage | 0;
    }
  }
}

function setupOptionalTurnstile(siteKey) {
  if (!siteKey) return;
  let scriptPromise = null;
  let container = null;

  function loadTurnstileScript() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    if (!scriptPromise) {
      scriptPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true;
        s.defer = true;
        s.onload = () => resolve(window.turnstile);
        s.onerror = () => reject(new Error('Failed to load Turnstile'));
        document.head.appendChild(s);
      });
    }
    return scriptPromise;
  }

  PlaySessionGuard.setTurnstileProvider(async () => {
    const ts = await loadTurnstileScript();
    if (!container) {
      container = document.createElement('div');
      container.style.position = 'fixed';
      container.style.left = '-9999px';
      container.style.bottom = '0';
      document.body.appendChild(container);
    }
    return new Promise((resolve, reject) => {
      const host = document.createElement('div');
      container.appendChild(host);
      let widgetId = null;
      const cleanup = () => {
        if (widgetId !== null && ts.remove) {
          try { ts.remove(widgetId); } catch {}
        }
        host.remove();
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error('Turnstile timeout'));
      }, 15000);
      widgetId = ts.render(host, {
        sitekey: siteKey,
        size: 'invisible',
        callback: (token) => {
          clearTimeout(timer);
          cleanup();
          resolve(token);
        },
        'error-callback': () => {
          clearTimeout(timer);
          cleanup();
          reject(new Error('Turnstile verification error'));
        },
      });
    });
  });
}

function attachGameplayTelemetry(gameId, applet) {
  if (!applet) return;
  if ((gameId === 'pm2' || gameId === 'pm3') && applet.f_data) {
    const d = applet.f_data;
    const readCurrentStage = () => (gameId === 'pm3' ? (d.f_end_stage | 0) : (d.f_now_clear | 0));
    const reportLive = (force = false) => {
      const total = Math.max(0, (d.f_score | 0) + Math.max(0, d.f_score_s | 0));
      PlaySessionGuard.reportProgress(total, Math.max(0, readCurrentStage()), force);
    };

    if (typeof d.m_AllResetGame__V === 'function') {
      const origReset = d.m_AllResetGame__V.bind(d);
      d.m_AllResetGame__V = () => {
        origReset();
        PlaySessionGuard.resetRun(gameId);
      };
    }
    for (const mName of ['m_AddScoreS__I_V', 'm_SetScoreS__I_V']) {
      if (typeof d[mName] === 'function') {
        const orig = d[mName].bind(d);
        d[mName] = (v) => {
          orig(v);
          reportLive(false);
        };
      }
    }
    for (const mName of ['m_AddScore__I_V', 'm_SetScore__I_V']) {
      if (typeof d[mName] === 'function') {
        const orig = d[mName].bind(d);
        d[mName] = (v) => {
          orig(v);
          reportLive(true);
        };
      }
    }
  } else if (gameId === 'pmt4') {
    const reportLive = (force = false) => {
      const total = Math.max(0, (applet.f_score | 0) + Math.max(0, applet.f_d_score | 0));
      PlaySessionGuard.reportProgress(total, Math.max(0, applet.f_stage | 0), force);
    };
    if (typeof applet.m_ResetAll__V === 'function') {
      const origReset = applet.m_ResetAll__V.bind(applet);
      applet.m_ResetAll__V = () => {
        origReset();
        PlaySessionGuard.resetRun('pmt4');
      };
    }
    if (typeof applet.m_AddScore__I_V === 'function') {
      const origAdd = applet.m_AddScore__I_V.bind(applet);
      applet.m_AddScore__I_V = (v) => {
        origAdd(v);
        reportLive(false);
      };
    }
    if (typeof applet.m_StageResult__V === 'function') {
      const origRes = applet.m_StageResult__V.bind(applet);
      applet.m_StageResult__V = () => {
        origRes();
        reportLive(true);
      };
    }
  }
}

function attachRankingBridge(gameId, applet) {
  syncAppletRankings(gameId, applet);
  attachGameplayTelemetry(gameId, applet);
  if (gameId === 'pm2' && applet.f_rank && typeof applet.f_rank.m_SetRank__Ljava_lang_String_II_V === 'function') {
    const r = applet.f_rank;
    const orig = r.m_SetRank__Ljava_lang_String_II_V.bind(r);
    r.m_SetRank__Ljava_lang_String_II_V = (name, score, stage) => {
      orig(name, score, stage);
      LocalRankingStore.submitTotalAsync('pm2', name, score, stage).then((rank) => {
        syncAppletRankings('pm2', applet);
        if (rank === null) {
          showToast(`ランキング登録エラー: ${LocalRankingStore.lastError || '検証に失敗しました'}`);
          return;
        }
        const dest = LocalRankingStore.serverAvailable ? 'サーバー' : 'ローカル';
        if (typeof rank === 'number' && rank >= 0 && rank < 40) {
          showToast(`${dest}ランキングに保存しました（${rank + 1}位）`);
        } else if (rank === -1) {
          showToast('前回の自己ベストの方が高いため記録を維持しました');
        }
      });
    };
  } else if (gameId === 'pm3' && applet.f_rank && typeof applet.f_rank.m_SetRank__Ljava_lang_String_II_V === 'function') {
    const r = applet.f_rank;
    const orig = r.m_SetRank__Ljava_lang_String_II_V.bind(r);
    r.m_SetRank__Ljava_lang_String_II_V = (name, score, stage) => {
      orig(name, score, stage);
      const board = r.f_view_flag === 1 ? 'pm3_mod2' : 'pm3_mod1';
      LocalRankingStore.submitTotalAsync(board, name, score, stage).then((rank) => {
        syncAppletRankings('pm3', applet);
        if (rank === null) {
          showToast(`ランキング登録エラー: ${LocalRankingStore.lastError || '検証に失敗しました'}`);
          return;
        }
        const dest = LocalRankingStore.serverAvailable ? 'サーバー' : 'ローカル';
        if (typeof rank === 'number' && rank >= 0 && rank < 50) {
          showToast(`${dest}ランキングに保存しました（${rank + 1}位）`);
        } else if (rank === -1) {
          showToast('前回の自己ベストの方が高いため記録を維持しました');
        }
      });
    };
  }
}

function stopCurrentGame() {
  isPointerDown = false;
  activeButtons = 0;
  if (currentApplet) {
    try { currentApplet.$stop(); } catch {}
    currentApplet = null;
  }
  if (currentRt) {
    currentRt.stopped = true;
    currentRt = null;
  }
  soundManager.stopAll();
}

async function launchGame(gameId) {
  const token = ++launchToken;
  const meta = GAME_CATALOG[gameId];
  if (!meta) return;

  currentGameId = gameId;
  tabButtons.forEach((btn) => {
    const active = btn.dataset.game === gameId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  updateInfoPanel(meta);
  stopCurrentGame();

  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  loadingOverlay.classList.remove('hidden');
  loadingText.textContent = `${meta.title} (${meta.jarUrl.split('/').pop()}) を読み込み中...`;
  loadingBar.style.width = '10%';

  try {
    let jarBundle = jarCache.get(gameId);
    if (!jarBundle) {
      jarBundle = await loadJarApplet(meta.jarUrl, (msg, pct) => {
        if (token !== launchToken) return;
        loadingText.textContent = msg;
        loadingBar.style.width = `${pct}%`;
      });
      jarCache.set(gameId, jarBundle);
    }
    if (token !== launchToken) return;

    const rt = createRuntime({
      gameId,
      canvas,
      soundManager,
      onRankingUpdated: (_key, rank) => {
        syncAppletRankings(gameId, currentApplet);
        if (rank === -2) {
          showToast(`ランキング登録エラー: ${LocalRankingStore.lastError || '検証に失敗しました'}`);
          return;
        }
        const dest = LocalRankingStore.serverAvailable ? 'サーバー' : 'ローカル';
        if (typeof rank === 'number' && rank >= 0 && rank < 100) {
          showToast(`${dest}ランキングに保存されました（${rank + 1}位）`);
        } else if (rank === -1) {
          showToast('前回の自己ベストの方が高いため記録を維持しました');
        } else {
          showToast(`${dest}ランキングを更新しました`);
        }
      },
    });
    currentRt = rt;

    loadingText.textContent = '画像・音声をメモリに準備中...';
    loadingBar.style.width = '90%';
    await Promise.all([
      rt.mountJarAssets(jarBundle),
      PlaySessionGuard.beginSession(gameId),
    ]);
    if (token !== launchToken) return;

    loadingBar.style.width = '100%';
    loadingOverlay.classList.add('hidden');

    const game = jarBundle.createGame(rt);
    const applet = game.createApplet();
    currentApplet = applet;
    applet.$init();
    attachRankingBridge(gameId, applet);
    applet.$start();
    canvas.focus({ preventScroll: true });

    const { classCount, loadMs } = jarBundle.stats;
    statusHint.textContent =
      gameId === 'pmt4'
        ? `無改変JAR (${classCount}クラス / ${loadMs}ms) — キーボードで操作`
        : `無改変JAR (${classCount}クラス / ${loadMs}ms) — マウスで操作`;
  } catch (err) {
    console.error(err);
    loadingText.textContent = `読み込みエラー: ${err.message}`;
  }
}

// --- Canvas Pointer & Keyboard Events ---
const ACTIVE_BUTTON_MASK = 1 | 2; // bit 0: left (button 0), bit 1: right (button 2)
const AWT_META_MASK = 4; // java.awt.Event.META_MASK (right mouse button)

function buttonBitFromEvent(e) {
  if (e.button === 0) return 1;
  if (e.button === 2) return 2;
  return 0;
}

function scheduleClearContextMenuSuppression() {
  clearTimeout(clearContextMenuTimer);
  clearContextMenuTimer = setTimeout(() => {
    suppressWindowContextMenu = false;
  }, 0);
}

function getCanvasCoords(e) {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * canvas.width);
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * canvas.height);
  return {
    x: Math.max(0, Math.min(canvas.width - 1, x)),
    y: Math.max(0, Math.min(canvas.height - 1, y)),
  };
}

(screenBezel || canvas).addEventListener('contextmenu', (e) => {
  e.preventDefault();
});

window.addEventListener('contextmenu', (e) => {
  if (suppressWindowContextMenu) {
    e.preventDefault();
    suppressWindowContextMenu = false;
  }
});

canvas.addEventListener('auxclick', (e) => {
  if (e.button === 2) e.preventDefault();
});

canvas.addEventListener('pointerdown', (e) => {
  const bit = buttonBitFromEvent(e);
  if (!bit) return;
  if (bit === 2) {
    e.preventDefault();
    clearTimeout(clearContextMenuTimer);
    suppressWindowContextMenu = true;
  }
  soundManager.unlock();
  canvas.focus({ preventScroll: true });
  if (!currentApplet) return;
  PlaySessionGuard.recordTrustedInput(e, 'action');
  activeButtons = (e.buttons & ACTIVE_BUTTON_MASK) || bit;
  isPointerDown = true;
  const { x, y } = getCanvasCoords(e);
  currentApplet.$handleEvent(new AwtEvent(501, x, y, 0, bit === 2 ? AWT_META_MASK : 0));
});

window.addEventListener('pointerup', (e) => {
  const bit = buttonBitFromEvent(e);
  if (bit === 2 && suppressWindowContextMenu) {
    scheduleClearContextMenuSuppression();
  }
  if (!isPointerDown) return;
  const remaining = e.buttons & ACTIVE_BUTTON_MASK;
  activeButtons = bit ? (remaining & ~bit) : remaining;
  if (activeButtons !== 0) return;
  isPointerDown = false;
  if (!currentApplet) return;
  const { x, y } = getCanvasCoords(e);
  currentApplet.$handleEvent(new AwtEvent(502, x, y, 0, bit === 2 ? AWT_META_MASK : 0));
});

window.addEventListener('pointercancel', (e) => {
  if (suppressWindowContextMenu) {
    scheduleClearContextMenuSuppression();
  }
  if (!isPointerDown) return;
  isPointerDown = false;
  activeButtons = 0;
  if (!currentApplet) return;
  const { x, y } = getCanvasCoords(e);
  currentApplet.$handleEvent(new AwtEvent(502, x, y, 0, 0));
});

window.addEventListener('blur', () => {
  suppressWindowContextMenu = false;
  if (!isPointerDown) return;
  isPointerDown = false;
  activeButtons = 0;
  if (currentApplet) {
    currentApplet.$handleEvent(new AwtEvent(502, 0, 0, 0, 0));
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (!currentApplet) return;
  const { x, y } = getCanvasCoords(e);
  if (isPointerDown && e.pointerType === 'mouse') {
    const nextButtons = e.buttons & ACTIVE_BUTTON_MASK;
    const pressed = nextButtons & ~activeButtons;
    const released = activeButtons & ~nextButtons;
    activeButtons = nextButtons;
    if (released & 2) {
      scheduleClearContextMenuSuppression();
    }
    if (pressed) {
      if (pressed & 2) {
        clearTimeout(clearContextMenuTimer);
        suppressWindowContextMenu = true;
      }
      PlaySessionGuard.recordTrustedInput(e, 'action');
      currentApplet.$handleEvent(new AwtEvent(501, x, y, 0, (pressed & 2) ? AWT_META_MASK : 0));
      return;
    }
    if (activeButtons === 0) {
      isPointerDown = false;
      currentApplet.$handleEvent(new AwtEvent(502, x, y, 0, (released & 2) ? AWT_META_MASK : 0));
      return;
    }
    PlaySessionGuard.recordTrustedInput(e, 'move');
    currentApplet.$handleEvent(new AwtEvent(506, x, y, 0, (activeButtons & 2) ? AWT_META_MASK : 0));
    return;
  }
  PlaySessionGuard.recordTrustedInput(e, 'move');
  currentApplet.$handleEvent(new AwtEvent(isPointerDown ? 506 : 503, x, y, 0, 0));
});

window.addEventListener('keydown', (e) => {
  if (!rankingModal.classList.contains('hidden')) {
    if (e.key === 'Escape') closeRankingModal();
    return;
  }
  if (!currentApplet || e.ctrlKey || e.metaKey || e.altKey) return;

  soundManager.unlock();
  const meta = GAME_CATALOG[currentGameId];
  const javaKey = domKeyToJavaKey(e, meta.forceLowerAlpha);
  if (javaKey) {
    PlaySessionGuard.recordTrustedInput(e, 'action');
    if (
      document.activeElement === canvas ||
      currentGameId === 'pmt4' ||
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)
    ) {
      e.preventDefault();
    }
    currentApplet.$keyDown(new AwtEvent(401, 0, 0, javaKey), javaKey);
  }
});

window.addEventListener('keyup', (e) => {
  if (!currentApplet || !rankingModal.classList.contains('hidden')) return;
  const meta = GAME_CATALOG[currentGameId];
  const javaKey = domKeyToJavaKey(e, meta.forceLowerAlpha);
  if (javaKey) {
    currentApplet.$keyUp(new AwtEvent(402, 0, 0, javaKey), javaKey);
  }
});

// --- UI Controls ---
tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    soundManager.unlock();
    if (btn.dataset.game !== currentGameId) launchGame(btn.dataset.game);
  });
});

scaleControls.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-scale]');
  if (!btn) return;
  const px = Math.round(320 * parseFloat(btn.dataset.scale));
  canvas.style.width = `${px}px`;
  canvas.style.height = `${px}px`;
  scaleControls.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
});

muteBtn.addEventListener('click', () => {
  soundManager.unlock();
  soundManager.setMuted(!soundManager.muted);
  muteBtn.textContent = soundManager.muted ? '🔇' : '🔊';
});

volumeSlider.addEventListener('input', () => {
  const v = Number(volumeSlider.value) / 100;
  soundManager.setVolume(v);
  if (v > 0 && soundManager.muted) {
    soundManager.setMuted(false);
    muteBtn.textContent = '🔊';
  }
});

restartBtn.addEventListener('click', () => {
  soundManager.unlock();
  launchGame(currentGameId);
});

// --- Ranking Modal ---
let activeRankingView = 'pmt4_total';
const RANKING_VIEWS = [
  { id: 'pmt4_total', label: 'プチミリー４ 総合' },
  { id: 'pmt4_stg', label: 'プチミリー４ ステージ別' },
  { id: 'pm3_mod1', label: 'プチミリー３ Mode1' },
  { id: 'pm3_mod2', label: 'プチミリー３ Mode2' },
  { id: 'pm2', label: 'プチミリー２' },
];

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderRankingTable(caption, rows, showStage = true) {
  const body = rows.slice(0, 30).map((r, idx) => `
    <tr>
      <td class="num">${idx + 1}</td>
      <td>${escapeHtml(r.name)}</td>
      <td class="num">${Number(r.score).toLocaleString()}</td>
      ${showStage ? `<td class="num">${escapeHtml(r.stage)}</td>` : ''}
    </tr>
  `).join('');
  return `
    <table class="rank-table">
      <caption>${escapeHtml(caption)}</caption>
      <thead>
        <tr>
          <th class="num" style="width:56px">順位</th>
          <th>名前</th>
          <th class="num">スコア</th>
          ${showStage ? '<th class="num" style="width:88px">ステージ</th>' : ''}
        </tr>
      </thead>
      <tbody>${body}</tbody>
    </table>
  `;
}

function renderRankingModal() {
  rankingSubtabs.innerHTML = RANKING_VIEWS.map((v) => `
    <button class="modal-tab ${v.id === activeRankingView ? 'active' : ''}" data-view="${v.id}">${v.label}</button>
  `).join('');

  if (activeRankingView === 'pmt4_total') {
    const list = LocalRankingStore.getList('pmt4_total', () => LocalRankingStore.defaultPmt4Total());
    rankingBody.innerHTML = renderRankingTable('Petit MIRRY type 4 スコアランキング（上位30件）', list, true);
  } else if (activeRankingView === 'pmt4_stg') {
    const stages = LocalRankingStore.getList('pmt4_stg', () => LocalRankingStore.defaultPmt4Stages());
    rankingBody.innerHTML = stages
      .map((list, i) => renderRankingTable(`Stage ${i + 1}: ${PMT4_STAGE_TITLES[i]}`, list, false))
      .join('');
  } else if (activeRankingView === 'pm3_mod1') {
    const list = LocalRankingStore.getList('pm3_mod1', () => LocalRankingStore.defaultPm3Mode());
    rankingBody.innerHTML = renderRankingTable('プチミリー３ ランキング (Mode 1)', list, true);
  } else if (activeRankingView === 'pm3_mod2') {
    const list = LocalRankingStore.getList('pm3_mod2', () => LocalRankingStore.defaultPm3Mode());
    rankingBody.innerHTML = renderRankingTable('プチミリー３ ランキング (Mode 2)', list, true);
  } else if (activeRankingView === 'pm2') {
    const list = LocalRankingStore.getList('pm2', () => LocalRankingStore.defaultPm2());
    rankingBody.innerHTML = renderRankingTable('プチミリー２ ランキング', list, true);
  }
}

async function openRankingModal() {
  activeRankingView = currentGameId === 'pmt4' ? 'pmt4_total' : currentGameId === 'pm3' ? 'pm3_mod1' : 'pm2';
  rankingModal.classList.remove('hidden');
  rankingBody.innerHTML = '<p style="color:var(--text-muted);font-size:13px;">最新のランキングを読み込み中...</p>';
  try {
    await LocalRankingStore.refreshFromServer();
    syncAppletRankings(currentGameId, currentApplet);
  } catch (e) {
    console.warn('Failed to refresh rankings:', e);
  }
  updateBackendBadges();
  renderRankingModal();
}

function closeRankingModal() {
  rankingModal.classList.add('hidden');
  canvas.focus({ preventScroll: true });
}

rankingBtn.addEventListener('click', openRankingModal);
rankingClose.addEventListener('click', closeRankingModal);
rankingOk.addEventListener('click', closeRankingModal);
rankingModal.querySelector('.modal-backdrop').addEventListener('click', closeRankingModal);

rankingSubtabs.addEventListener('click', (e) => {
  const btn = e.target.closest('.modal-tab');
  if (!btn) return;
  activeRankingView = btn.dataset.view;
  renderRankingModal();
});

rankingRefresh.addEventListener('click', async () => {
  try {
    await LocalRankingStore.refreshFromServer();
    syncAppletRankings(currentGameId, currentApplet);
    renderRankingModal();
    showToast('最新のランキングを取得しました');
  } catch {
    showToast('サーバーからの取得に失敗しました');
  }
});

rankingReset.addEventListener('click', async () => {
  const dest = LocalRankingStore.serverAvailable ? 'サーバー上' : 'ローカル';
  if (confirm(`${dest}に保存されているすべてのランキングを初期状態に戻しますか？`)) {
    try {
      await LocalRankingStore.resetAll();
      syncAppletRankings(currentGameId, currentApplet);
      renderRankingModal();
      showToast('ランキングを初期化しました');
    } catch (e) {
      showToast(`初期化できませんでした: ${e.message}`);
    }
  }
});

(async () => {
  const backend = await LocalRankingStore.initBackend();
  if (backend.turnstileSiteKey) {
    setupOptionalTurnstile(backend.turnstileSiteKey);
  }
  updateBackendBadges();
  const urlGame = new URLSearchParams(location.search).get('game');
  launchGame(GAME_CATALOG[urlGame] ? urlGame : 'pm2');
})();
