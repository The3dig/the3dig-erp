/* =========================================================
   The3dig ERP — feedback visual e sonoro
   Toasts + sons gerados via Web Audio API (sem arquivos)
   ========================================================= */
(function () {
  'use strict';

  const { utils } = window.ERP;

  /* ---------------------------------------------------------
     Toasts
     --------------------------------------------------------- */

  const TOAST_ICONS = {
    success: 'i-check',
    warning: 'i-alert',
    danger: 'i-alert',
    info: 'i-bell'
  };

  function showToast(title, message, type, duration) {
    const stack = document.getElementById('toastStack');
    if (!stack) return;

    const tone = TOAST_ICONS[type] ? type : 'info';
    const toast = document.createElement('div');
    toast.className = `toast toast-${tone}`;
    toast.setAttribute('role', tone === 'danger' ? 'alert' : 'status');
    toast.innerHTML = `
      <span class="toast-icon"><svg class="icon"><use href="#${TOAST_ICONS[tone]}"/></svg></span>
      <div class="toast-body">
        <strong>${utils.escapeHtml(title)}</strong>
        ${message ? `<p>${utils.escapeHtml(message)}</p>` : ''}
      </div>
      <button type="button" class="toast-close" aria-label="Fechar aviso">
        <svg class="icon"><use href="#i-x"/></svg>
      </button>
    `;

    stack.appendChild(toast);

    while (stack.children.length > 4) {
      stack.firstElementChild.remove();
    }

    let dismissed = false;
    let timer = null;

    function dismiss() {
      if (dismissed) return;
      dismissed = true;
      window.clearTimeout(timer);
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 220);
    }

    toast.querySelector('.toast-close').addEventListener('click', dismiss);
    timer = window.setTimeout(dismiss, duration || (tone === 'danger' ? 6200 : 4600));
  }

  const Toast = {
    show: showToast,
    success(title, message, duration) {
      showToast(title, message, 'success', duration);
    },
    warning(title, message, duration) {
      showToast(title, message, 'warning', duration);
    },
    danger(title, message, duration) {
      showToast(title, message, 'danger', duration);
    },
    info(title, message, duration) {
      showToast(title, message, 'info', duration);
    }
  };

  /* ---------------------------------------------------------
     Sons
     --------------------------------------------------------- */

  let audioContext = null;
  let soundEnabled = true;

  function getContext() {
    if (audioContext) {
      if (audioContext.state === 'suspended') {
        audioContext.resume().catch(() => {});
      }
      return audioContext;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      audioContext = new AudioContextClass();
      return audioContext;
    } catch (error) {
      return null;
    }
  }

  function tone(frequency, startOffset, duration, options) {
    const context = getContext();
    if (!context) return;

    const opts = options || {};
    const startAt = context.currentTime + startOffset;

    const oscillator = context.createOscillator();
    const gain = context.createGain();

    oscillator.type = opts.type || 'sine';
    oscillator.frequency.setValueAtTime(frequency, startAt);

    if (opts.endFrequency) {
      oscillator.frequency.exponentialRampToValueAtTime(opts.endFrequency, startAt + duration);
    }

    const volume = opts.volume == null ? 0.12 : opts.volume;
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);

    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(startAt);
    oscillator.stop(startAt + duration + 0.03);
  }

  function saleChime() {
    if (!soundEnabled) return;
    tone(659.25, 0, 0.12, { type: 'triangle', volume: 0.11 });
    tone(987.77, 0.1, 0.18, { type: 'triangle', volume: 0.1 });
  }

  function stockAlarm() {
    if (!soundEnabled) return;
    const pulses = [
      { at: 0, high: 932.33, low: 698.46 },
      { at: 0.34, high: 932.33, low: 698.46 }
    ];
    pulses.forEach((pulse) => {
      tone(pulse.high, pulse.at, 0.13, { type: 'triangle', volume: 0.1 });
      tone(pulse.low, pulse.at + 0.14, 0.17, { type: 'triangle', volume: 0.1 });
    });
  }

  const Sound = {
    sale: saleChime,
    alarm: stockAlarm,

    get enabled() {
      return soundEnabled;
    },

    setEnabled(value) {
      soundEnabled = Boolean(value);
    },

    toggle() {
      Sound.setEnabled(!soundEnabled);
      return soundEnabled;
    }
  };

  window.ERP.Toast = Toast;
  window.ERP.Sound = Sound;
})();
